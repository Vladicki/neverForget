import { beforeEach, expect, mock, test } from "bun:test";

let derived: { itemId: string; title: string }[] = [];
const calls: { sql: string; params: unknown[] }[] = [];

beforeEach(() => {
  derived = [];
  calls.splice(0);
});

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT id FROM items WHERE content_hash")) return [{ id: "existing-item" }];
    return [];
  },
}));

mock.module("./src/store/garage.ts", () => ({
  putBlob: async (key: string) => key,
}));

mock.module("./src/ingest/media-assets.ts", () => ({
  deriveMediaAssets: async (itemId: string, item: { title: string }) => {
    derived.push({ itemId, title: item.title });
  },
}));

test("ingestItem derives missing media assets for duplicate source items", async () => {
  const { ingestItem } = await import("./src/ingest/ingest.ts");
  const result = await ingestItem({ kind: "video", connector: "youtube", title: "Existing video", source_url: "https://youtube.com/watch?v=x", transcript: [] });

  expect(result).toEqual({ itemId: "existing-item", chunks: 0, skipped: true });
  expect(derived).toEqual([{ itemId: "existing-item", title: "Existing video" }]);
  expect(calls.some((call) => call.sql.includes("INSERT INTO items"))).toBe(false);
});
