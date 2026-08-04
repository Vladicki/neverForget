import { expect, test } from "bun:test";
import {
  activeTranscriptIndex,
  cardModeChoices,
  hasShortcutClash,
  looksMarkdown,
  markdownEditText,
  nativeVideoUrl,
  providerSourceLabel,
  normalizeWorkspaceKind,
  renderMarkdown,
  renderStructuredContext,
  resizeCardBox,
  realTranscriptChunks,
  videoContextChunks,
  shouldWorkspaceWheelZoom,
  videoPlaybackUrl,
  videoStartSeconds,
  visualAssetUrl,
  wheelZoomFactor,
  workspaceCardContentKey,
  workspaceClipboardType,
  workspaceIdeaKind,
  youtubeEmbedUrl,
  workspaceMarkdownText,
} from "./workspace-utils";

test("detects markdown and code features in pasted text", () => {
  expect(looksMarkdown("# Plan\n- item\n```ts\nconst x = 1\n```")) .toBe(true);
  expect(looksMarkdown("plain remembered sentence")) .toBe(false);
});

test("renders minimal markdown safely", () => {
  expect(renderMarkdown("# Title\n- `code`\n> quote")).toContain("<h4>Title</h4>");
  expect(renderMarkdown("<script>alert(1)</script>")).not.toContain("<script>");
});

test("rejects shortcut key clashes", () => {
  expect(hasShortcutClash({ select: "v", hand: "h" }, "select", "h")).toBe("hand");
  expect(hasShortcutClash({ select: "v", hand: "h" }, "select", "s")).toBeNull();
});

test("normalizes markdown-like source ideas to markdown workspace cards", () => {
  expect(normalizeWorkspaceKind("md")).toBe("markdown");
  expect(normalizeWorkspaceKind("text/markdown")).toBe("markdown");
  expect(workspaceIdeaKind({ kind: "text", title: "notes", source_url: "file:///vault/notes.md", preview: "plain" })).toBe("markdown");
  expect(workspaceIdeaKind({ kind: "document", title: "Plan", source_url: null, preview: "# Plan\n- step" })).toBe("markdown");
  expect(workspaceIdeaKind({ kind: "text", title: "plain", source_url: null, preview: "plain" })).toBe("text");
});

test("maps item kinds to reference insert modes", () => {
  expect(cardModeChoices("video").map((m) => m.mode)).toEqual(["full", "clip", "frame"]);
  expect(cardModeChoices("link").map((m) => m.mode)).toEqual(["site", "compact"]);
  expect(cardModeChoices("markdown").map((m) => m.mode)).toEqual(["markdown"]);
});

test("detects workspace clipboard payloads", () => {
  expect(workspaceClipboardType(JSON.stringify({ type: "never-forget/workspace-card", card: { id: "c1" } }))).toBe("card");
  expect(workspaceClipboardType(JSON.stringify({ type: "never-forget/workspace-shape", shape: { id: "s1" } }))).toBe("shape");
  expect(workspaceClipboardType("# plain markdown")).toBeNull();
});

test("chooses editable markdown source without mutating item previews", () => {
  expect(markdownEditText({ title: "T", preview: "# Source", metadata: { text: "# Edited" } })).toBe("# Edited");
  expect(markdownEditText({ title: "T", preview: "# Source", metadata: {} })).toBe("# Source");
  expect(markdownEditText({ title: "Fallback", preview: null, metadata: {} })).toBe("Fallback");
});

test("chooses S3 visual assets before provider placeholders", () => {
  const assets = [
    { id: "a1", kind: "screenshot", url: "/v1/assets/a1", content_type: "image/png", width: 640, height: 360 },
    { id: "a2", kind: "thumbnail", url: "/v1/assets/a2", content_type: "image/jpeg", width: 320, height: 180 },
  ];
  expect(visualAssetUrl(assets, ["thumbnail", "screenshot"])).toBe("/v1/assets/a2");
  expect(visualAssetUrl([], ["thumbnail"])).toBeNull();
});

test("does not use playable video assets as visual poster images", () => {
  const assets = [
    { id: "a1", kind: "original", url: "/v1/assets/a1", content_type: "video/mp4", width: 1280, height: 720 },
  ];
  expect(visualAssetUrl(assets, ["thumbnail", "screenshot", "original"])).toBeNull();
});

test("uses provider URLs for video playback and YouTube embedding", () => {
  expect(videoPlaybackUrl("https://www.youtube.com/watch?v=abc123")).toBe("https://www.youtube.com/watch?v=abc123");
  expect(youtubeEmbedUrl("https://www.youtube.com/watch?v=abc123")).toBe("https://www.youtube.com/embed/abc123?enablejsapi=1");
  expect(youtubeEmbedUrl("https://youtu.be/abc123?t=10")).toBe("https://www.youtube.com/embed/abc123?enablejsapi=1");
  expect(videoPlaybackUrl(null)).toBeNull();
});

test("labels provider source links without open provider wording", () => {
  expect(providerSourceLabel("youtube")).toBe("youtube source ↗");
  expect(providerSourceLabel("YouTube")).toBe("youtube source ↗");
  expect(providerSourceLabel(null)).toBe("source ↗");
});

test("chooses native video assets before direct playable source URLs", () => {
  const assets = [
    { id: "a1", kind: "thumbnail", url: "/v1/assets/a1", content_type: "image/jpeg", width: 320, height: 180 },
    { id: "a2", kind: "original", url: "/v1/assets/a2", content_type: "video/mp4", width: 1280, height: 720 },
  ];
  expect(nativeVideoUrl(assets, "https://example.com/fallback.mp4")).toBe("/v1/assets/a2");
  expect(nativeVideoUrl([], "https://example.com/clip.webm?download=1")).toBe("https://example.com/clip.webm?download=1");
  expect(nativeVideoUrl([], "https://youtube.com/watch?v=abc123")).toBeNull();
});

test("workspace card content key ignores layout-only changes", () => {
  const card = {
    id: "c1",
    kind: "video",
    mode: "full",
    title: "Demo",
    item_id: "i1",
    metadata: { note: "same" },
    item: {
      connector: "youtube",
      source_url: "https://www.youtube.com/watch?v=abc123",
      preview: "preview",
      assets: [],
      transcript: [],
      chunks: [],
    },
  };
  expect(workspaceCardContentKey(card)).toBe(workspaceCardContentKey({ ...card, x: 100, y: 200, z_index: 9 }));
  expect(workspaceCardContentKey(card)).not.toBe(workspaceCardContentKey({ ...card, title: "Changed" }));
});

test("assembles full workspace markdown from ordered chunks before preview", () => {
  const chunks = [
    { chunk_id: "b", ord: 2, text: "## Later\nSecond section" },
    { chunk_id: "a", ord: 1, text: "# Start\nFirst section" },
  ];
  expect(workspaceMarkdownText({ chunks, preview: "# Preview", title: "Fallback", metadata: {} })).toBe("# Start\nFirst section\n\n## Later\nSecond section");
  expect(workspaceMarkdownText({ chunks: [], preview: "# Preview", title: "Fallback", metadata: {} })).toBe("# Preview");
  expect(workspaceMarkdownText({ chunks: [], preview: null, title: "Fallback", metadata: { text: "# Pasted" } })).toBe("# Pasted");
});

test("normalizes transcript timestamps for YouTube start params", () => {
  expect(videoStartSeconds("13.9")).toBe("13");
  expect(videoStartSeconds(131.2)).toBe("131");
  expect(videoStartSeconds("bad")).toBeNull();
});

test("workspace wheel zoom is 1.4x slower than before", () => {
  expect(wheelZoomFactor(-100)).toBeCloseTo(1.07);
  expect(wheelZoomFactor(100)).toBeCloseTo(1 / 1.07);
});

test("resizes workspace cards from edges with zoom-aware deltas and minimum size", () => {
  expect(resizeCardBox({ w: 300, h: 200 }, "e", 70, 80, 2)).toEqual({ w: 335, h: 200 });
  expect(resizeCardBox({ w: 300, h: 200 }, "s", 70, 80, 2)).toEqual({ w: 300, h: 240 });
  expect(resizeCardBox({ w: 300, h: 200 }, "se", 70, 80, 2)).toEqual({ w: 335, h: 240 });
  expect(resizeCardBox({ w: 300, h: 200 }, "se", -999, -999, 1)).toEqual({ w: 160, h: 90 });
});

test("workspace wheel skips zoom while editing markdown or text", () => {
  const editable = { closest: () => ({}) } as unknown as Element;
  const normal = { closest: () => null } as unknown as Element;

  expect(shouldWorkspaceWheelZoom(editable, normal)).toBe(false);
  expect(shouldWorkspaceWheelZoom(normal, editable)).toBe(false);
  expect(shouldWorkspaceWheelZoom(normal, normal)).toBe(true);
});

test("renders structured context sections and grouped links safely", () => {
  const html = renderStructuredContext({
    profile: "product",
    confidence: 0.82,
    source: { publisher: "Granola", published_at: "2026-01-02", source_url: "https://granola.ai" },
    summary: "Granola summarizes meetings.",
    sections: [{ title: "What it does", body: "Turns notes into summaries.", links: [{ url: "https://granola.ai", label: "Official" }] }],
    links: [{ category: "official", url: "https://granola.ai", label: "Granola" }],
  });

  expect(html).toContain("Structured context");
  expect(html).toContain("Granola summarizes meetings.");
  expect(html).toContain("What it does");
  expect(html).toContain("href=\"https://granola.ai\"");
});

test("renderStructuredContext escapes unsafe content and skips bad urls", () => {
  const html = renderStructuredContext({
    profile: "general",
    confidence: 0.4,
    summary: "<script>alert(1)</script>",
    sections: [{ title: "Main", body: "<b>safe text</b>" }],
    links: [{ category: "official", url: "javascript:alert(1)", label: "Bad" }],
  });

  expect(html).not.toContain("<script>");
  expect(html).not.toContain("javascript:alert");
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
});

test("workspace wheel scrolls markdown card bodies instead of zooming canvas", () => {
  const markdownBody = {
    closest: (selector: string) => selector === '[data-canvas-scroll="true"]' ? {} : null,
  } as unknown as Element;
  const normal = { closest: () => null } as unknown as Element;

  expect(shouldWorkspaceWheelZoom(markdownBody, normal)).toBe(false);
});

test("finds active transcript cue from playback time", () => {
  const cues = [{ s: 0, e: 10 }, { s: 10, e: 20 }, { s: 25 }];
  expect(activeTranscriptIndex(cues, 4)).toBe(0);
  expect(activeTranscriptIndex(cues, 12)).toBe(1);
  expect(activeTranscriptIndex(cues, 30)).toBe(2);
  expect(activeTranscriptIndex([], 30)).toBe(-1);
});

test("splits video speech cues from saved YouTube context chunks", () => {
  const chunks = [
    { text: "Video: CREAM SODA", t_start: null, t_end: null, anchor: "metadata" },
    { text: "Description text", t_start: null, t_end: null, anchor: "description" },
    { text: "Music segments (no speech): 0:13–2:10", t_start: null, t_end: null, anchor: "music-segments" },
    { text: "actual spoken words", t_start: 42, t_end: 48, anchor: null },
  ];

  expect(realTranscriptChunks(chunks)).toEqual([{ text: "actual spoken words", t_start: 42, t_end: 48, anchor: null }]);
  expect(videoContextChunks(chunks).map((chunk) => chunk.anchor)).toEqual(["metadata", "description", "music-segments"]);
});
