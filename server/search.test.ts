import { test, expect } from "bun:test";
import { search } from "./src/search/hybrid.ts";
import { getItem } from "./src/items/get.ts";
import { q } from "./src/db/pool.ts";

// These tests assume `bun run seed` has populated the dev stack.

test("single-hop search finds the raft leader-election chunk", async () => {
  const res = await search("how does raft leader election avoid split brain", { limit: 5 });
  expect(res.length).toBeGreaterThan(0);
  const titles = res.map((r) => r.title);
  expect(titles.some((t) => t.includes("Raft"))).toBe(true);
  // provenance completeness
  for (const r of res) {
    expect(r.chunk_id).toBeTruthy();
    expect(r.item_id).toBeTruthy();
    expect(typeof r.text).toBe("string");
  }
});

test("CR-01: sensitive item never appears in search results", async () => {
  const res = await search("bank account routing number vault password hunter2", { limit: 20 });
  for (const r of res) {
    expect(r.text).not.toContain("hunter2");
    expect(r.title).not.toBe("private bank note");
  }
});

test("CR-01: get_item returns 404 (null) for a sensitive item", async () => {
  const rows = await q<{ id: string }>(`SELECT id FROM items WHERE sensitive = true LIMIT 1`);
  expect(rows.length).toBe(1);
  const item = await getItem(rows[0].id);
  expect(item).toBeNull();
});

test("filters: connector=obsidian only returns obsidian chunks", async () => {
  const res = await search("replication leader follower", { connector: "obsidian", limit: 10 });
  for (const r of res) expect(r.connector).toBe("obsidian");
});

test("get_item returns windowed chunks for a video", async () => {
  const rows = await q<{ id: string }>(`SELECT id FROM items WHERE title LIKE 'Raft%' LIMIT 1`);
  const item = await getItem(rows[0].id);
  expect(item).not.toBeNull();
  expect(item!.chunks.length).toBeGreaterThan(0);
  expect(item!.chunks[0].t_start).not.toBeNull();
});
