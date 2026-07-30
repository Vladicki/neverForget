import { expect, mock, test } from "bun:test";

const calls: { sql: string; params: unknown[] }[] = [];

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("INSERT INTO collections")) {
      return [{ id: "c1", name: params[0], blurb: params[1], created_at: "2026-07-28T00:00:00.000Z" }];
    }
    // INSERT ... RETURNING item_id — pretend two rows were newly linked
    return [{ item_id: "i1" }, { item_id: "i2" }];
  },
}));

test("createCollection inserts and returns a zero-count summary", async () => {
  const { createCollection } = await import("./src/collections/repo.ts");
  const c = await createCollection("Distributed systems", "consensus notes");
  expect(c.id).toBe("c1");
  expect(c.name).toBe("Distributed systems");
  expect(c.count).toBe(0);
});

test("addItems skips empty lists without querying", async () => {
  const { addItems } = await import("./src/collections/repo.ts");
  const before = calls.length;
  const n = await addItems("c1", []);
  expect(n).toBe(0);
  expect(calls.length).toBe(before);
});

test("addItems returns count of newly linked items and dedupes via ON CONFLICT", async () => {
  const { addItems } = await import("./src/collections/repo.ts");
  const n = await addItems("c1", ["i1", "i2"]);
  expect(n).toBe(2);
  const last = calls[calls.length - 1];
  expect(last.sql).toContain("ON CONFLICT (collection_id, item_id) DO NOTHING");
  expect(last.params).toEqual(["c1", ["i1", "i2"], "manual"]);
});

test("assignByTag links items carrying a tag above the score floor", async () => {
  const { assignByTag } = await import("./src/collections/repo.ts");
  const n = await assignByTag("c1", "distributed-systems", 0.5);
  expect(n).toBe(2);
  const last = calls[calls.length - 1];
  expect(last.sql).toContain("FROM item_tags");
  expect(last.params).toEqual(["c1", "distributed-systems", 0.5]);
});
