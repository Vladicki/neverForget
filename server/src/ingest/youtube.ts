import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TranscriptCue, RawChunk } from "./chunk.ts";
import type { IngestItem } from "./ingest.ts";
import { fetchMusic, type Song } from "./music.ts";

// Pulls a YouTube video's full record via yt-dlp: metadata, description, and a
// timestamped transcript (auto-captions in the video's original language,
// falling back to English). No page-scraping, no jina — real structured data.
export type YouTubeRecord = {
  videoId: string;
  title: string;
  channel: string | null;
  uploadDate: string | null; // YYYYMMDD
  durationSec: number | null;
  viewCount: number | null;
  language: string | null;
  description: string;
  tags: string[];
  chapters: { start: number; title: string }[];
  transcript: TranscriptCue[];
  isMusic: boolean;
  songs: Song[];
  musicSpans: { start: number; end: number }[];
  sourceUrl: string;
};

type Meta = {
  id: string;
  title: string;
  channel?: string;
  uploader?: string;
  upload_date?: string;
  duration?: number;
  view_count?: number;
  language?: string;
  description?: string;
  categories?: string[];
  tags?: string[];
  chapters?: { start_time?: number; title?: string }[];
  automatic_captions?: Record<string, { ext?: string }[]>;
  subtitles?: Record<string, { ext?: string }[]>;
};

function run(cmd: string[], cwd?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
    Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]).then(
      ([stdout, stderr, code]) => resolve({ code, stdout, stderr }),
    );
  });
}

// Choose the caption language: video's own language, else en, else first offered.
function pickLang(meta: Meta): string | null {
  const auto = meta.automatic_captions ?? {};
  const langs = Object.keys(auto).filter((l) => (auto[l] ?? []).some((f) => f.ext === "json3"));
  if (langs.length === 0) return null;
  const base = (meta.language ?? "").split("-")[0];
  if (base && langs.includes(base)) return base;
  if (langs.includes("en")) return "en";
  return langs[0];
}

// Parse yt-dlp json3 caption file into merged, de-noised speech cues plus the
// time spans that were music/sound tags ([музыка]/[music]/[applause]).
function parseJson3(raw: string): { cues: TranscriptCue[]; musicSpans: { start: number; end: number }[] } {
  const doc = JSON.parse(raw) as { events?: { tStartMs?: number; dDurationMs?: number; segs?: { utf8?: string }[] }[] };
  const cues: TranscriptCue[] = [];
  const musicSpans: { start: number; end: number }[] = [];
  for (const e of doc.events ?? []) {
    if (!e.segs) continue;
    const text = e.segs
      .map((s) => s.utf8 ?? "")
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    const start = (e.tStartMs ?? 0) / 1000;
    const end = start + (e.dDurationMs ?? 0) / 1000;
    if (/^\[.*\]$/.test(text)) {
      musicSpans.push({ start, end });
      continue;
    }
    cues.push({ start, end, text });
  }
  return { cues, musicSpans };
}

// Merge adjacent/overlapping music spans (gap <= gapSec) into readable ranges.
function mergeSpans(spans: { start: number; end: number }[], gapSec = 20): { start: number; end: number }[] {
  if (!spans.length) return [];
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out = [{ ...sorted[0] }];
  for (const s of sorted.slice(1)) {
    const last = out[out.length - 1];
    if (s.start - last.end <= gapSec) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

export async function fetchYouTube(url: string): Promise<YouTubeRecord> {
  const meta = await fetchMeta(url);
  const lang = pickLang(meta);
  const cap = lang ? await fetchCaptions(url, lang) : { cues: [], musicSpans: [] };

  // The authoritative music signal is YouTube's "Music in this video" section.
  // Fetch it for every video (cheap jina call); presence => music video.
  const songs = await fetchMusic(`https://www.youtube.com/watch?v=${meta.id}`);
  const categoryMusic = (meta.categories ?? []).some((c) => /music/i.test(c));
  const isMusic = songs.length > 0 || categoryMusic;

  // For music videos the sung auto-captions are garbled noise — suppress them and
  // rely on real lyrics (lrclib) + labeled music-segment spans instead.
  const transcript = isMusic ? [] : cap.cues;
  const musicSpans = isMusic ? mergeSpans(cap.musicSpans) : [];

  return {
    videoId: meta.id,
    title: meta.title,
    channel: meta.channel ?? meta.uploader ?? null,
    uploadDate: meta.upload_date ?? null,
    durationSec: meta.duration ?? null,
    viewCount: meta.view_count ?? null,
    language: meta.language ?? lang ?? null,
    description: meta.description ?? "",
    tags: meta.tags ?? [],
    chapters: (meta.chapters ?? [])
      .filter((c) => typeof c.start_time === "number")
      .map((c) => ({ start: c.start_time!, title: c.title ?? "" })),
    transcript,
    isMusic,
    songs,
    musicSpans,
    sourceUrl: `https://www.youtube.com/watch?v=${meta.id}`,
  };
}

async function fetchMeta(url: string): Promise<Meta> {
  const r = await run(["yt-dlp", "-j", "--skip-download", "--no-warnings", url]);
  if (r.code !== 0 || !r.stdout.trim()) throw new Error(`yt-dlp metadata failed: ${r.stderr.slice(0, 200)}`);
  return JSON.parse(r.stdout);
}

// Build an IngestItem embedding EVERYTHING: metadata + description as lead
// chunks, then the timestamped transcript. Structured fields also land in the
// item's metadata JSON column for filtering/display.
export function youtubeToItem(rec: YouTubeRecord, connector = "youtube"): IngestItem {
  const lead: RawChunk[] = [];

  const metaLines = [
    `Video: ${rec.title}`,
    rec.channel ? `Channel: ${rec.channel}` : null,
    rec.uploadDate ? `Uploaded: ${fmtDate(rec.uploadDate)}` : null,
    rec.durationSec ? `Duration: ${fmtDur(rec.durationSec)}` : null,
    rec.viewCount != null ? `Views: ${rec.viewCount.toLocaleString("en-US")}` : null,
    rec.tags.length ? `Tags: ${rec.tags.slice(0, 20).join(", ")}` : null,
  ].filter(Boolean);
  lead.push({ text: metaLines.join("\n"), anchor: "metadata" });

  if (rec.description.trim()) {
    lead.push({ text: `Description:\n${rec.description.trim()}`, anchor: "description" });
  }

  if (rec.chapters.length) {
    const chap = rec.chapters.map((c) => `${fmtDur(c.start)} ${c.title}`).join("\n");
    lead.push({ text: `Chapters:\n${chap}`, anchor: "chapters" });
  }

  // Music idea: a tracklist chunk + one chunk per song (with lyrics when found).
  if (rec.songs.length) {
    const list = rec.songs
      .map((s, i) => `${i + 1}. ${s.title} — ${s.artist}${s.album ? ` (${s.album})` : ""}`)
      .join("\n");
    lead.push({ text: `Music in this video (${rec.songs.length} songs):\n${list}`, anchor: "music" });
    for (const s of rec.songs) {
      if (!s.lyrics) continue;
      const head = `Song: ${s.title} — ${s.artist}${s.album ? ` (${s.album})` : ""}`;
      lead.push({ text: `${head}\nLyrics:\n${s.lyrics}`, anchor: `song:${slug(s.title)}` });
    }
  }

  // Labeled music segments (from suppressed [музыка] captions) instead of noise.
  if (rec.musicSpans.length) {
    const spans = rec.musicSpans.map((s) => `${fmtDur(s.start)}–${fmtDur(s.end)}`).join(", ");
    lead.push({ text: `Music segments (no speech): ${spans}`, anchor: "music-segments" });
  }

  return {
    kind: "video",
    connector,
    title: rec.title,
    source_url: rec.sourceUrl,
    leadChunks: lead,
    transcript: rec.transcript,
    metadata: {
      video_id: rec.videoId,
      thumbnail_url: `https://i.ytimg.com/vi/${rec.videoId}/hqdefault.jpg`,
      channel: rec.channel,
      upload_date: rec.uploadDate,
      duration_sec: rec.durationSec,
      view_count: rec.viewCount,
      language: rec.language,
      tags: rec.tags,
      chapters: rec.chapters,
      is_music: rec.isMusic,
      music_segments: rec.musicSpans.length,
      songs: rec.songs.map((s) => ({
        title: s.title,
        artist: s.artist,
        album: s.album,
        url: s.url,
        has_lyrics: !!s.lyrics,
      })),
      transcript_cues: rec.transcript.length,
    },
  };
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function fmtDate(yyyymmdd: string): string {
  if (!/^\d{8}$/.test(yyyymmdd)) return yyyymmdd;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function fmtDur(sec: number): string {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

async function fetchCaptions(
  url: string,
  lang: string,
): Promise<{ cues: TranscriptCue[]; musicSpans: { start: number; end: number }[] }> {
  const dir = await mkdtemp(join(tmpdir(), "nf-yt-"));
  try {
    const r = await run(
      [
        "yt-dlp",
        "--skip-download",
        "--write-auto-sub",
        "--sub-lang",
        lang,
        "--sub-format",
        "json3",
        "--no-warnings",
        "-o",
        "cap",
        url,
      ],
      dir,
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith(".json3"));
    if (files.length === 0) {
      console.warn(`no captions written for ${url} (${r.stderr.slice(0, 120)})`);
      return { cues: [], musicSpans: [] };
    }
    const raw = await readFile(join(dir, files[0]), "utf8");
    return parseJson3(raw);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
