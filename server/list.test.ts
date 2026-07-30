import { expect, mock, test } from "bun:test";

let seenSql = "";
let seenParams: unknown[] = [];

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string, params: unknown[]) => {
    seenSql = sql;
    seenParams = params;
    return [
      {
        id: "11111111-1111-1111-1111-111111111111",
        kind: "text",
        connector: "notes",
        title: "real idea",
        source_url: null,
        created_at: "2026-07-28T00:00:00.000Z",
        metadata: {},
        preview: "first chunk",
      },
    ];
  },
}));

test("listItems returns non-sensitive item summaries newest first with a capped limit", async () => {
  const { listItems } = await import("./src/items/list.ts");
  const items = await listItems(999);

  expect(items).toHaveLength(1);
  expect(items[0].id).toBe("11111111-1111-1111-1111-111111111111");
  expect(items[0].preview).toBe("first chunk");
  expect(seenParams).toEqual([200]);
  expect(seenSql).toContain("WHERE i.sensitive = false");
  expect(seenSql).toContain("ORDER BY i.created_at DESC");
  expect(seenSql).toContain("LEFT JOIN LATERAL");
});

test("listItems can return only unfiled items", async () => {
  const { listItems } = await import("./src/items/list.ts");
  await listItems(50, undefined, true);

  expect(seenParams).toEqual([50]);
  expect(seenSql).toContain("AND NOT EXISTS");
  expect(seenSql).toContain("FROM collection_items ci");
  expect(seenSql).toContain("WHERE ci.item_id = i.id");
});

test("collection filter takes precedence over unfiled", async () => {
  const { listItems } = await import("./src/items/list.ts");
  await listItems(50, "22222222-2222-2222-2222-222222222222", true);

  expect(seenParams).toEqual([50, "22222222-2222-2222-2222-222222222222"]);
  expect(seenSql).toContain("ci.collection_id = $2");
  expect(seenSql).not.toContain("AND NOT EXISTS");
});
