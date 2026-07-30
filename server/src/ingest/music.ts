// Music enrichment for YouTube videos. YouTube's "Music in this video" section
// (song title + artist + album) is not exposed by yt-dlp, so we read it from the
// jina-rendered page. Lyrics come from lrclib.net (free, no key).
import { fetchAsMarkdown } from "./fetch.ts";

export type Song = {
  title: string;
  artist: string;
  album: string | null;
  url: string | null;
  lyrics: string | null;
};

// Parse the "## Music N songs" block jina emits. Each entry looks like:
// [![Image](thumb) # <Title> #### <Artist> <Album>](songUrl)
export function parseMusicSection(markdown: string): { title: string; artist: string; album: string | null; url: string | null }[] {
  const m = markdown.match(/##\s*Music\b[^\n]*\n([\s\S]*?)(?=\n##\s|\nTranscript\b|\Z)/);
  if (!m) return [];
  const block = m[1];
  const out: { title: string; artist: string; album: string | null; url: string | null }[] = [];
  // # <title> #### <artist/album ...>  captured inside a markdown link (...url)
  const re = /#\s*([^#\n]+?)\s*####\s*([^\]\n]+?)\s*\]\((https?:\/\/[^\s)]+)\)/g;
  let g: RegExpExecArray | null;
  while ((g = re.exec(block))) {
    const title = g[1].trim();
    const rest = g[2].trim();
    // rest is "Artist Album"; YouTube repeats artist then album — best-effort split.
    const { artist, album } = splitArtistAlbum(rest, title);
    out.push({ title, artist, album, url: g[3] });
  }
  return out;
}

function splitArtistAlbum(rest: string, _title: string): { artist: string; album: string | null } {
  // Heuristic: YouTube shows "Artist Album". If the same token repeats, first is
  // artist. Fall back to whole string as artist.
  const words = rest.split(/\s+/);
  if (words.length <= 2) return { artist: rest, album: null };
  // Assume 1–2 word artist for these cases (e.g. "Cream Soda Истерика").
  const artist = words.slice(0, 2).join(" ");
  const album = words.slice(2).join(" ") || null;
  return { artist, album };
}

async function fetchLyrics(artist: string, track: string): Promise<string | null> {
  try {
    const url = `https://lrclib.net/api/search?${new URLSearchParams({ artist_name: artist, track_name: track })}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const rows = (await res.json()) as { plainLyrics?: string; instrumental?: boolean }[];
    const hit = rows.find((r) => r.plainLyrics && !r.instrumental);
    return hit?.plainLyrics?.trim() ?? null;
  } catch {
    return null;
  }
}

// Fetch the song list for a video and enrich each with lyrics. Returns [] for
// non-music videos (no Music section on the page).
export async function fetchMusic(videoUrl: string): Promise<Song[]> {
  let page;
  try {
    page = await fetchAsMarkdown(videoUrl);
  } catch {
    return [];
  }
  if (page.blocked) return [];
  const entries = parseMusicSection(page.markdown);
  const songs: Song[] = [];
  for (const e of entries) {
    const lyrics = await fetchLyrics(e.artist, e.title);
    songs.push({ title: e.title, artist: e.artist, album: e.album, url: e.url, lyrics });
  }
  return songs;
}
