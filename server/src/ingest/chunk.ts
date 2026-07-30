// Chunkers per item kind. Each returns positioned chunks with optional
// timestamps (video/audio) or anchors (markdown/text blocks).
export type RawChunk = { text: string; t_start?: number; t_end?: number; anchor?: string };

export type TranscriptCue = { start: number; end: number; text: string };

// Video/audio: group transcript cues into ~window-second windows, keep timestamps.
export function chunkTranscript(cues: TranscriptCue[], windowSec = 30): RawChunk[] {
  const out: RawChunk[] = [];
  let buf: TranscriptCue[] = [];
  const flush = () => {
    if (buf.length === 0) return;
    out.push({
      text: buf.map((c) => c.text).join(" ").trim(),
      t_start: buf[0].start,
      t_end: buf[buf.length - 1].end,
    });
    buf = [];
  };
  for (const c of cues) {
    buf.push(c);
    if (buf[buf.length - 1].end - buf[0].start >= windowSec) flush();
  }
  flush();
  return out;
}

// Markdown: split on headings, anchor = slugified heading.
export function chunkMarkdown(md: string): RawChunk[] {
  const lines = md.split("\n");
  const out: RawChunk[] = [];
  let heading = "intro";
  let buf: string[] = [];
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text) out.push({ text, anchor: slug(heading) });
    buf = [];
  };
  for (const line of lines) {
    const m = line.match(/^#{1,6}\s+(.*)/);
    if (m) {
      flush();
      heading = m[1].trim();
      buf.push(line);
    } else {
      buf.push(line);
    }
  }
  flush();
  return out;
}

// Plain text: split by token-ish window (~word count), sentence-aware-ish.
export function chunkText(text: string, wordsPerChunk = 180): RawChunk[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: RawChunk[] = [];
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    const slice = words.slice(i, i + wordsPerChunk).join(" ");
    out.push({ text: slice, anchor: `p${Math.floor(i / wordsPerChunk)}` });
  }
  return out.length ? out : [{ text: text.trim(), anchor: "p0" }];
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "section";
}
