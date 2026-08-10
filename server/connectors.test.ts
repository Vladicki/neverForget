import { expect, test } from "bun:test";
import { CONNECTORS, getConnector } from "./src/connectors/registry.ts";
import { parseAppleNotesInput } from "./src/connectors/apple.ts";
import { parseGoogleKeepInput } from "./src/connectors/gkeep.ts";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseInstagramInput } from "./src/connectors/instagram.ts";
import { obsidian } from "./src/connectors/obsidian.ts";
import { parsePinterestInput } from "./src/connectors/pinterest.ts";
import { parseTelegramInput } from "./src/connectors/telegram.ts";
import { parseTikTokInput } from "./src/connectors/tiktok.ts";

const expected = ["apple", "gkeep", "instagram", "notes", "notion", "obsidian", "pinterest", "telegram", "tiktok", "youtube"];

test("registry exposes every connector from the phase 002 catalog", () => {
  expect(Object.keys(CONNECTORS).sort()).toEqual(expected);
  for (const id of expected) expect(getConnector(id)?.id).toBe(id);
});

test("Google Keep parser normalizes Takeout-style notes", async () => {
  const items = await collect(parseGoogleKeepInput({
    notes: [
      { title: "First", textContent: "body text" },
      { title: "Groceries", listContent: [{ text: "milk" }, { text: "bread" }] },
    ],
  }));

  expect(items.map((i) => ({ kind: i.kind, connector: i.connector, title: i.title, text: i.text }))).toEqual([
    { kind: "text", connector: "gkeep", title: "First", text: "body text" },
    { kind: "text", connector: "gkeep", title: "Groceries", text: "- milk\n- bread" },
  ]);
});

test("Apple Notes parser splits exported notes on separators", async () => {
  const items = await collect(parseAppleNotesInput({ text: "# Note One\nalpha\n\n---\n\n# Note Two\nbeta" }));

  expect(items.map((i) => [i.connector, i.title, i.text])).toEqual([
    ["apple", "Note One", "# Note One\nalpha"],
    ["apple", "Note Two", "# Note Two\nbeta"],
  ]);
});

test("Instagram parser extracts saved links from export JSON", async () => {
  const items = await collect(parseInstagramInput({
    saved_saved_media: [
      { title: "Saved reel", string_map_data: { Link: { href: "https://instagram.com/reel/abc" } } },
    ],
  }));

  expect(items).toEqual([
    expect.objectContaining({ kind: "link", connector: "instagram", title: "Saved reel", source_url: "https://instagram.com/reel/abc" }),
  ]);
});

test("Instagram parser extracts nested saved_posts export shape", async () => {
  const items = await collect(parseInstagramInput({
    saved_posts: [
      { string_map_data: { "Saved on": { timestamp: 1760000000 }, Link: { value: "https://www.instagram.com/p/post1/" } } },
    ],
  }));

  expect(items).toEqual([
    expect.objectContaining({ kind: "link", connector: "instagram", title: "Instagram saved post", source_url: "https://www.instagram.com/p/post1/" }),
  ]);
});

test("TikTok parser extracts favorite links from export JSON", async () => {
  const items = await collect(parseTikTokInput({
    Activity: { FavoriteVideos: { FavoriteVideoList: [{ Link: "https://www.tiktok.com/@u/video/1", Date: "2026-01-01" }] } },
  }));

  expect(items).toEqual([
    expect.objectContaining({ kind: "link", connector: "tiktok", title: "TikTok saved video", source_url: "https://www.tiktok.com/@u/video/1" }),
  ]);
});

test("TikTok parser extracts saved feed from common VideoList shape", async () => {
  const items = await collect(parseTikTokInput({
    Activity: { "Favorite Videos": { VideoList: [{ Link: "https://www.tiktok.com/@u/video/2" }] } },
  }));

  expect(items).toEqual([
    expect.objectContaining({ kind: "link", connector: "tiktok", title: "TikTok saved video", source_url: "https://www.tiktok.com/@u/video/2" }),
  ]);
});

test("Pinterest parser extracts pins from API/export shape", async () => {
  const items = await collect(parsePinterestInput({
    pins: [{ title: "Cabin", description: "Sauna mood", link: "https://example.com/sauna", id: "pin1" }],
  }));

  expect(items).toEqual([
    expect.objectContaining({ kind: "link", connector: "pinterest", title: "Cabin", source_url: "https://example.com/sauna" }),
  ]);
});

test("Telegram parser normalizes Saved Messages export", async () => {
  const items = await collect(parseTelegramInput({
    chats: { list: [{ name: "Saved Messages", messages: [{ text: "remember raft paper", date: "2026-01-01T00:00:00" }] }] },
  }));

  expect(items).toEqual([
    expect.objectContaining({ kind: "text", connector: "telegram", title: "remember raft paper", text: "remember raft paper" }),
  ]);
});

test("Obsidian connector ingests one local markdown file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nf-md-"));
  const file = join(dir, "VIM 101.md");
  await writeFile(file, "# VIM 101\n\nOperators and motions", "utf8");
  try {
    const events = await collect(obsidian.sync({ path: file }));
    expect(events).toContainEqual(expect.objectContaining({ type: "status", message: `scanning markdown file ${file}` }));
    expect(events).toContainEqual(expect.objectContaining({
      type: "item",
      item: expect.objectContaining({
        kind: "markdown",
        connector: "obsidian",
        title: "VIM 101",
        source_url: "file://VIM%20101.md",
        markdown: "# VIM 101\n\nOperators and motions",
      }),
    }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Obsidian connector recursively ingests local markdown folders", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nf-md-"));
  await mkdir(join(dir, "code"));
  await writeFile(join(dir, "root.md"), "# Root\n\nalpha", "utf8");
  await writeFile(join(dir, "code", "vim.md"), "# Vim\n\nbeta", "utf8");
  await writeFile(join(dir, "code", "skip.txt"), "nope", "utf8");
  try {
    const events = await collect(obsidian.sync({ path: dir }));
    const items = events.filter((ev): ev is Extract<typeof ev, { type: "item" }> => ev.type === "item").map((ev) => ev.item);
    expect(items.map((item) => item.title).sort()).toEqual(["Root", "Vim"]);
    expect(items.map((item) => item.source_url).sort()).toEqual(["file://code/vim.md", "file://root.md"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}
