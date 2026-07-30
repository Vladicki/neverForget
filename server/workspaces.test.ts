import { expect, mock, test } from "bun:test";

const calls: { sql: string; params: unknown[] }[] = [];

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("INSERT INTO workspaces")) {
      return [{ id: "w1", name: params[0], created_at: "2026-07-28T00:00:00.000Z", updated_at: "2026-07-28T00:00:00.000Z", count: 0 }];
    }
    if (sql.includes("FROM workspaces w") && sql.includes("COUNT(wc.id)")) {
      return [{ id: "w1", name: "workspace 01", created_at: "2026-07-28T00:00:00.000Z", updated_at: "2026-07-28T00:00:00.000Z", count: "2" }];
    }
    if (sql.includes("FROM workspaces") && sql.includes("WHERE id = $1")) {
      return [{ id: params[0], name: "workspace 01", created_at: "2026-07-28T00:00:00.000Z", updated_at: "2026-07-28T00:00:00.000Z" }];
    }
    if (sql.includes("FROM workspace_cards wc") && sql.includes("ORDER BY wc.z_index")) {
      return [{
        id: "card1",
        workspace_id: params[0],
        item_id: "item1",
        kind: "video",
        mode: "full",
        title: "Raft explained",
        x: 10,
        y: 20,
        w: 260,
        h: 180,
        z_index: 1,
        metadata: { note: "clip" },
        created_at: "2026-07-28T00:00:00.000Z",
        updated_at: "2026-07-28T00:00:00.000Z",
        item: {
          connector: "youtube",
          source_url: "https://youtube.com/watch?v=x",
          preview: "leader election",
          assets: [{ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 }],
          transcript: [{ s: 131, e: 138, t: "leader election" }],
          chunks: [
            { chunk_id: "chunk1", ord: 1, text: "# Full markdown", t_start: null, t_end: null, anchor: "full-markdown" },
            { chunk_id: "chunk2", ord: 2, text: "## Later", t_start: null, t_end: null, anchor: "later" },
          ],
        },
      }];
    }
    if (sql.includes("FROM items i") && sql.includes("i.sensitive = false")) {
      if (params[0] === "sensitive1") return [];
      return [{
        id: params[0],
        kind: "video",
        title: "Raft explained",
        connector: "youtube",
        source_url: "https://youtube.com/watch?v=x",
        preview: "leader election",
        assets: [{ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 }],
        transcript: [{ s: 131, e: 138, t: "leader election" }],
        chunks: [
          { chunk_id: "chunk1", ord: 1, text: "# Full markdown", t_start: null, t_end: null, anchor: "full-markdown" },
          { chunk_id: "chunk2", ord: 2, text: "## Later", t_start: null, t_end: null, anchor: "later" },
        ],
      }];
    }
    if (sql.includes("INSERT INTO workspace_cards") || sql.includes("UPDATE workspace_cards")) {
      return [{
        id: "card1",
        workspace_id: params[0],
        item_id: params[1] ?? null,
        kind: params[2] ?? "video",
        mode: params[3] ?? "full",
        title: params[4] ?? "Raft explained",
        x: params[5] ?? 10,
        y: params[6] ?? 20,
        w: params[7] ?? 260,
        h: params[8] ?? 180,
        z_index: params[9] ?? 1,
        metadata: params[10] ?? {},
        created_at: "2026-07-28T00:00:00.000Z",
        updated_at: "2026-07-28T00:00:00.000Z",
        item: null,
      }];
    }
    if (sql.includes("INSERT INTO workspace_shapes")) {
      return [{
        id: "shape1",
        workspace_id: params[0],
        kind: params[1] ?? "rect",
        attrs: params[2] ?? { x: 1, y: 2, width: 30, height: 40 },
        z_index: params[3] ?? 2,
        created_at: "2026-07-28T00:00:00.000Z",
        updated_at: "2026-07-28T00:00:00.000Z",
      }];
    }
    if (sql.includes("UPDATE workspace_shapes")) {
      return [{
        id: "shape1",
        workspace_id: params[2],
        kind: "rect",
        attrs: params[0] ?? { x: 1, y: 2, width: 30, height: 40 },
        z_index: params[1] ?? 2,
        created_at: "2026-07-28T00:00:00.000Z",
        updated_at: "2026-07-28T00:00:00.000Z",
      }];
    }
    if (sql.includes("FROM workspace_shapes")) {
      return [{ id: "shape1", workspace_id: params[0], kind: "rect", attrs: { x: 1, y: 2, width: 30, height: 40 }, z_index: 2, created_at: "2026-07-28T00:00:00.000Z", updated_at: "2026-07-28T00:00:00.000Z" }];
    }
    if (sql.includes("INSERT INTO workspace_settings") || sql.includes("FROM workspace_settings")) {
      return [{ workspace_id: params[0], keymap: params[1] ?? { select: "v" }, created_at: "2026-07-28T00:00:00.000Z", updated_at: "2026-07-28T00:00:00.000Z" }];
    }
    if (sql.includes("UPDATE workspaces") && sql.includes("SET name")) return [{ id: params[1], name: params[0], created_at: "2026-07-28T00:00:00.000Z", updated_at: "2026-07-28T00:00:00.000Z", count: 0 }];
    if (sql.includes("DELETE FROM workspaces")) return [{ id: params[0] }];
    if (sql.includes("DELETE FROM workspace_shapes")) return [{ id: "shape1" }];
    if (sql.includes("DELETE FROM workspace_cards")) return [{ id: "card1" }];
    return [];
  },
}));

test("createWorkspace inserts a named empty workspace", async () => {
  const { createWorkspace } = await import("./src/workspaces/repo.ts");
  const ws = await createWorkspace("workspace 01");
  expect(ws.name).toBe("workspace 01");
  expect(ws.count).toBe(0);
  const last = calls[calls.length - 1];
  expect(last.sql).toContain("INSERT INTO workspaces");
  expect(last.params).toEqual(["workspace 01"]);
});

test("listWorkspaces returns card counts as numbers", async () => {
  const { listWorkspaces } = await import("./src/workspaces/repo.ts");
  const rows = await listWorkspaces();
  expect(rows[0].count).toBe(2);
  expect(calls[calls.length - 1].sql).toContain("COUNT(wc.id)");
});

test("getWorkspace returns workspace with hydrated cards", async () => {
  const { getWorkspace } = await import("./src/workspaces/repo.ts");
  const detail = await getWorkspace("w1");
  expect(detail?.id).toBe("w1");
  expect(detail?.cards[0].item?.preview).toBe("leader election");
  expect(detail?.cards[0].item?.assets?.[0]).toEqual({ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 });
  const query = calls.findLast((call) => call.sql.includes("FROM workspace_cards wc"));
  expect(detail?.cards[0].item?.transcript?.[0]).toEqual({ s: 131, e: 138, t: "leader election" });
  expect(detail?.cards[0].item?.chunks).toEqual([
    { chunk_id: "chunk1", ord: 1, text: "# Full markdown", t_start: null, t_end: null, anchor: "full-markdown" },
    { chunk_id: "chunk2", ord: 2, text: "## Later", t_start: null, t_end: null, anchor: "later" },
  ]);
  expect(query?.sql).toContain("item_assets");
  expect(query?.sql).toContain("t_start");
  expect(query?.sql).toContain("ch.anchor IS NULL");
  expect(query?.sql).toContain("'chunks'");
  expect(query?.sql).toContain("ORDER BY ch.ord");
});

test("getWorkspaceItemRef exposes only non-sensitive source items", async () => {
  const { getWorkspaceItemRef } = await import("./src/workspaces/repo.ts");
  const ref = await getWorkspaceItemRef("item1");
  const hidden = await getWorkspaceItemRef("sensitive1");
  expect(ref?.preview).toBe("leader election");
  expect(ref?.transcript?.[0]).toEqual({ s: 131, e: 138, t: "leader election" });
  expect(ref?.chunks?.map((chunk) => chunk.text)).toEqual(["# Full markdown", "## Later"]);
  expect(hidden).toBeNull();
  const lookup = calls.findLast((call) => call.sql.includes("FROM items i") && call.sql.includes("i.sensitive = false"));
  expect(lookup).toBeDefined();
  expect(lookup?.sql).toContain("cx.chunks");
});

test("addCard inserts layout, mode, z-index, and item reference without copying source content", async () => {
  const { addCard } = await import("./src/workspaces/repo.ts");
  const card = await addCard("w1", { item_id: "item1", kind: "video", mode: "clip", title: "Raft explained", x: 10, y: 20, w: 260, h: 180, z_index: 7, metadata: { t_start: 131 } });
  expect(card?.item_id).toBe("item1");
  expect(card?.mode).toBe("clip");
  const insert = calls.findLast((call) => call.sql.includes("INSERT INTO workspace_cards"));
  expect(insert).toBeDefined();
  expect(insert?.params).toEqual(["w1", "item1", "video", "clip", "Raft explained", 10, 20, 260, 180, 7, { t_start: 131 }]);
});

test("updateCard patches card layout, mode, metadata, and z-index", async () => {
  const { updateCard } = await import("./src/workspaces/repo.ts");
  const card = await updateCard("w1", "card1", { x: 42, y: 84, w: 300, h: 190, z_index: 9, mode: "full", metadata: { pin: true } });
  expect(card?.id).toBe("card1");
  const update = calls.findLast((call) => call.sql.includes("UPDATE workspace_cards"));
  expect(update).toBeDefined();
  expect(update?.sql).toContain("WHERE workspace_id = $8 AND id = $9");
  expect(update?.params).toEqual([42, 84, 300, 190, 9, "full", { pin: true }, "w1", "card1"]);
});

test("deleteCard deletes board card only", async () => {
  const { deleteCard } = await import("./src/workspaces/repo.ts");
  const deleted = await deleteCard("w1", "card1");
  expect(deleted).toBe(true);
  const deletedCall = calls.findLast((call) => call.sql.includes("DELETE FROM workspace_cards"));
  expect(deletedCall).toBeDefined();
  expect(deletedCall?.sql).not.toContain("DELETE FROM items");
});

test("workspace shapes are created, listed, patched, and deleted independently", async () => {
  const { addShape, listShapes, updateShape, deleteShape } = await import("./src/workspaces/repo.ts");
  const shape = await addShape("w1", { kind: "rect", attrs: { x: 1, y: 2, width: 30, height: 40 }, z_index: 2 });
  const shapes = await listShapes("w1");
  const patched = await updateShape("w1", "shape1", { attrs: { x: 4, y: 5, width: 60, height: 70 }, z_index: 3 });
  const deleted = await deleteShape("w1", "shape1");
  expect(shape?.kind).toBe("rect");
  expect(shapes[0].attrs).toEqual({ x: 1, y: 2, width: 30, height: 40 });
  expect(patched?.z_index).toBe(3);
  expect(deleted).toBe(true);
});

test("workspace settings persist shortcut keymap", async () => {
  const { getWorkspaceSettings, saveWorkspaceSettings } = await import("./src/workspaces/repo.ts");
  const saved = await saveWorkspaceSettings("w1", { select: "v", hand: "h", rect: "r", ellipse: "o", line: "l", arrow: "a", text: "t", import: "k" });
  const loaded = await getWorkspaceSettings("w1");
  expect(saved.keymap.import).toBe("k");
  expect(loaded.keymap.select).toBe("v");
});

test("workspaces can be renamed and deleted", async () => {
  const { renameWorkspace, deleteWorkspace } = await import("./src/workspaces/repo.ts");
  const renamed = await renameWorkspace("w1", "workspace renamed");
  const deleted = await deleteWorkspace("w1");
  expect(renamed?.name).toBe("workspace renamed");
  expect(deleted).toBe(true);
});
