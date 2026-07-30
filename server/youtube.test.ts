import { test, expect } from "bun:test";
import { youtubeToItem, type YouTubeRecord } from "./src/ingest/youtube.ts";

const rec: YouTubeRecord = {
  videoId: "abc123",
  title: "Test Talk",
  channel: "Some Channel",
  uploadDate: "20260713",
  durationSec: 3799,
  viewCount: 85069,
  language: "ru",
  description: "A talk about consensus and Raft.",
  tags: ["distributed", "raft"],
  chapters: [{ start: 0, title: "Intro" }, { start: 120, title: "Elections" }],
  transcript: [
    { start: 3.9, end: 6, text: "Hello everyone" },
    { start: 6, end: 9, text: "today we discuss raft" },
  ],
  isMusic: false,
  songs: [],
  musicSpans: [],
  sourceUrl: "https://www.youtube.com/watch?v=abc123",
};

test("youtubeToItem embeds metadata, description, chapters as lead chunks + transcript", () => {
  const item = youtubeToItem(rec);
  expect(item.kind).toBe("video");
  expect(item.source_url).toBe(rec.sourceUrl);

  const lead = item.leadChunks!;
  const meta = lead.find((c) => c.anchor === "metadata")!;
  expect(meta.text).toContain("Channel: Some Channel");
  expect(meta.text).toContain("Views: 85,069");
  expect(meta.text).toContain("Duration: 1:03:19");
  expect(meta.text).toContain("Uploaded: 2026-07-13");

  expect(lead.find((c) => c.anchor === "description")!.text).toContain("consensus and Raft");
  expect(lead.find((c) => c.anchor === "chapters")!.text).toContain("2:00 Elections");

  // structured metadata preserved for filtering/display
  expect(item.metadata!.video_id).toBe("abc123");
  expect(item.metadata!.language).toBe("ru");
  expect(item.metadata!.transcript_cues).toBe(2);

  // transcript cues carried through with timestamps
  expect(item.transcript!.length).toBe(2);
  expect(item.transcript!.length).toBe(2);
  expect(item.transcript![0].start).toBe(3.9);
});

test("youtubeToItem keeps lead chunks out of timestamped transcript data", () => {
  const item = youtubeToItem({
    ...rec,
    isMusic: true,
    transcript: [],
    musicSpans: [{ start: 13, end: 130 }],
    songs: [{ title: "Intro", artist: "Cream Soda", album: "Hysteria", url: "https://y/1", lyrics: null }],
  });

  expect(item.leadChunks!.filter((chunk) => chunk.anchor != null).every((chunk) => chunk.t_start == null && chunk.t_end == null)).toBe(true);
});

test("music videos embed tracklist + per-song lyrics and suppress sung transcript", () => {
  const music: YouTubeRecord = {
    ...rec,
    isMusic: true,
    transcript: [], // suppressed for music
    musicSpans: [{ start: 13, end: 130 }],
    songs: [
      { title: "Intro", artist: "Cream Soda", album: "Hysteria", url: "https://y/1", lyrics: null },
      { title: "Moscow", artist: "Cream Soda", album: "Hysteria", url: "https://y/2", lyrics: "Moscow calling tonight" },
    ],
  };
  const item = youtubeToItem(music);
  const lead = item.leadChunks!;

  // tracklist chunk lists all songs
  const tl = lead.find((c) => c.anchor === "music")!;
  expect(tl.text).toContain("Music in this video (2 songs)");
  expect(tl.text).toContain("Moscow — Cream Soda");

  // song WITH lyrics gets its own chunk; song WITHOUT lyrics does not
  expect(lead.some((c) => c.anchor?.startsWith("song:") && c.text.includes("Moscow calling tonight"))).toBe(true);
  expect(lead.some((c) => c.anchor?.startsWith("song:") && c.text.includes("Intro"))).toBe(false);

  // labeled music-segment chunk instead of garbled sung captions
  expect(lead.find((c) => c.anchor === "music-segments")!.text).toContain("0:13–2:10");
  expect(item.transcript!.length).toBe(0);

  // structured music metadata
  expect(item.metadata!.is_music).toBe(true);
  const songs = item.metadata!.songs as { title: string; has_lyrics: boolean }[];
  expect(songs.find((s) => s.title === "Moscow")!.has_lyrics).toBe(true);
  expect(songs.find((s) => s.title === "Intro")!.has_lyrics).toBe(false);
});
