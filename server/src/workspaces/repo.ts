import { q } from "../db/pool.ts";

export type WorkspaceSummary = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  count: number;
};

export type WorkspaceAsset = {
  id: string;
  kind: string;
  url: string;
  content_type: string;
  width: number | null;
  height: number | null;
};

export type WorkspaceTranscriptCue = {
  s: number;
  e: number | null;
  t: string;
};

export type WorkspaceItemChunk = {
  chunk_id: string;
  ord: number;
  text: string;
  t_start: number | null;
  t_end: number | null;
  anchor: string | null;
};

export type WorkspaceCardItem = {
  connector: string | null;
  source_url: string | null;
  preview: string | null;
  assets: WorkspaceAsset[];
  transcript: WorkspaceTranscriptCue[];
  chunks: WorkspaceItemChunk[];
};

export type WorkspaceCard = {
  id: string;
  workspace_id: string;
  item_id: string | null;
  kind: string;
  mode: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z_index: number;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  item: WorkspaceCardItem | null;
};

export type WorkspaceShape = {
  id: string;
  workspace_id: string;
  kind: "rect" | "ellipse" | "line" | "arrow";
  attrs: Record<string, unknown>;
  z_index: number;
  created_at: string;
  updated_at: string;
};

export type WorkspaceSettings = {
  workspace_id: string;
  keymap: Record<string, string>;
  created_at: string;
  updated_at: string;
};

export type WorkspaceDetail = Omit<WorkspaceSummary, "count"> & { cards: WorkspaceCard[]; shapes: WorkspaceShape[] };

export type WorkspaceItemRef = {
  id: string;
  kind: string;
  title: string;
  connector: string | null;
  source_url: string | null;
  preview: string | null;
  assets: WorkspaceAsset[];
  transcript: WorkspaceTranscriptCue[];
  chunks: WorkspaceItemChunk[];
};

export type AddCardInput = {
  item_id?: string | null;
  kind: string;
  mode?: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z_index?: number;
  metadata?: Record<string, unknown>;
};

export type CardPatch = {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z_index?: number;
  mode?: string;
  metadata?: Record<string, unknown>;
};

export type AddShapeInput = {
  kind: WorkspaceShape["kind"];
  attrs: Record<string, unknown>;
  z_index?: number;
};

export type ShapePatch = {
  attrs?: Record<string, unknown>;
  z_index?: number;
};

type WorkspaceSummaryRow = Omit<WorkspaceSummary, "count"> & { count: string | number };

function summary(row: WorkspaceSummaryRow): WorkspaceSummary {
  return { ...row, count: Number(row.count) };
}

export async function listWorkspaces(): Promise<WorkspaceSummary[]> {
  const rows = await q<WorkspaceSummaryRow>(
    `SELECT
       w.id,
       w.name,
       w.created_at,
       w.updated_at,
       COUNT(wc.id) AS count
     FROM workspaces w
     LEFT JOIN workspace_cards wc ON wc.workspace_id = w.id
     GROUP BY w.id
     ORDER BY w.updated_at DESC, w.created_at DESC`,
  );
  return rows.map(summary);
}

export async function createWorkspace(name: string): Promise<WorkspaceSummary> {
  const rows = await q<WorkspaceSummaryRow>(
    `INSERT INTO workspaces(name) VALUES ($1)
     RETURNING id, name, created_at, updated_at, 0 AS count`,
    [name],
  );
  return summary(rows[0]);
}

export async function renameWorkspace(id: string, name: string): Promise<WorkspaceSummary | null> {
  const rows = await q<WorkspaceSummaryRow>(
    `UPDATE workspaces
     SET name = $1, updated_at = now()
     WHERE id = $2
     RETURNING id, name, created_at, updated_at, 0 AS count`,
    [name, id],
  );
  return rows[0] ? summary(rows[0]) : null;
}

export async function deleteWorkspace(id: string): Promise<boolean> {
  const rows = await q<{ id: string }>(
    `DELETE FROM workspaces
     WHERE id = $1
     RETURNING id`,
    [id],
  );
  return rows.length > 0;
}

export async function getWorkspace(id: string): Promise<WorkspaceDetail | null> {
  const workspaces = await q<Omit<WorkspaceDetail, "cards" | "shapes">>(
    `SELECT id, name, created_at, updated_at FROM workspaces WHERE id = $1`,
    [id],
  );
  if (workspaces.length === 0) return null;
  const cards = await listCards(id);
  const shapes = await listShapes(id);
  return { ...workspaces[0], cards, shapes };
}

async function listCards(workspaceId: string): Promise<WorkspaceCard[]> {
  return await q<WorkspaceCard>(
    `SELECT
       wc.id,
       wc.workspace_id,
       wc.item_id,
       wc.kind,
       wc.mode,
       wc.title,
       wc.x,
       wc.y,
       wc.w,
       wc.h,
       wc.z_index,
       wc.metadata,
       wc.created_at,
       wc.updated_at,
       CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
         'connector', i.connector,
         'source_url', i.source_url,
         'preview', c.text,
         'assets', a.assets,
         'transcript', tx.transcript,
         'chunks', cx.chunks
       ) END AS item
     FROM workspace_cards wc
     LEFT JOIN items i ON i.id = wc.item_id AND i.sensitive = false
     LEFT JOIN LATERAL (
       SELECT text FROM chunks c
       WHERE c.item_id = i.id
       ORDER BY ord
       LIMIT 1
     ) c ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         'id', ia.id,
         'kind', ia.kind,
         'url', '/v1/assets/' || ia.id,
         'content_type', ia.content_type,
         'width', ia.width,
         'height', ia.height
       ) ORDER BY ia.created_at) FILTER (WHERE ia.id IS NOT NULL), '[]'::jsonb) AS assets
       FROM item_assets ia
       WHERE ia.item_id = i.id
     ) a ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         's', ch.t_start,
         'e', ch.t_end,
         't', ch.text
       ) ORDER BY ch.t_start) FILTER (WHERE ch.t_start IS NOT NULL), '[]'::jsonb) AS transcript
       FROM chunks ch
       WHERE ch.item_id = i.id AND ch.anchor IS NULL
     ) tx ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         'chunk_id', ch.id,
         'ord', ch.ord,
         'text', ch.text,
         't_start', ch.t_start,
         't_end', ch.t_end,
         'anchor', ch.anchor
       ) ORDER BY ch.ord), '[]'::jsonb) AS chunks
       FROM chunks ch
       WHERE ch.item_id = i.id
     ) cx ON true
     WHERE wc.workspace_id = $1
     ORDER BY wc.z_index, wc.created_at`,
    [workspaceId],
  );
}

export async function getWorkspaceItemRef(itemId: string): Promise<WorkspaceItemRef | null> {
  const rows = await q<WorkspaceItemRef>(
    `SELECT
       i.id,
       i.kind,
       i.title,
       i.connector,
       i.source_url,
       c.text AS preview,
       a.assets,
       tx.transcript,
       cx.chunks
     FROM items i
     LEFT JOIN LATERAL (
       SELECT text FROM chunks c
       WHERE c.item_id = i.id
       ORDER BY ord
       LIMIT 1
     ) c ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         'id', ia.id,
         'kind', ia.kind,
         'url', '/v1/assets/' || ia.id,
         'content_type', ia.content_type,
         'width', ia.width,
         'height', ia.height
       ) ORDER BY ia.created_at) FILTER (WHERE ia.id IS NOT NULL), '[]'::jsonb) AS assets
       FROM item_assets ia
       WHERE ia.item_id = i.id
     ) a ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         's', ch.t_start,
         'e', ch.t_end,
         't', ch.text
       ) ORDER BY ch.t_start) FILTER (WHERE ch.t_start IS NOT NULL), '[]'::jsonb) AS transcript
       FROM chunks ch
       WHERE ch.item_id = i.id AND ch.anchor IS NULL
     ) tx ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         'chunk_id', ch.id,
         'ord', ch.ord,
         'text', ch.text,
         't_start', ch.t_start,
         't_end', ch.t_end,
         'anchor', ch.anchor
       ) ORDER BY ch.ord), '[]'::jsonb) AS chunks
       FROM chunks ch
       WHERE ch.item_id = i.id
     ) cx ON true
     WHERE i.id = $1 AND i.sensitive = false`,
    [itemId],
  );
  return rows[0] ?? null;
}

export async function addCard(workspaceId: string, input: AddCardInput): Promise<WorkspaceCard | null> {
  const rows = await q<WorkspaceCard>(
    `INSERT INTO workspace_cards(workspace_id, item_id, kind, mode, title, x, y, w, h, z_index, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, workspace_id, item_id, kind, mode, title, x, y, w, h, z_index, metadata, created_at, updated_at, NULL::jsonb AS item`,
    [
      workspaceId,
      input.item_id ?? null,
      input.kind,
      input.mode ?? "card",
      input.title,
      input.x,
      input.y,
      input.w,
      input.h,
      input.z_index ?? 1,
      input.metadata ?? {},
    ],
  );
  await touchWorkspace(workspaceId);
  return rows[0] ?? null;
}

export async function updateCard(workspaceId: string, cardId: string, patch: CardPatch): Promise<WorkspaceCard | null> {
  const rows = await q<WorkspaceCard>(
    `UPDATE workspace_cards
     SET x = COALESCE($1, x),
         y = COALESCE($2, y),
         w = COALESCE($3, w),
         h = COALESCE($4, h),
         z_index = COALESCE($5, z_index),
         mode = COALESCE($6, mode),
         metadata = COALESCE($7, metadata),
         updated_at = now()
     WHERE workspace_id = $8 AND id = $9
     RETURNING id, workspace_id, item_id, kind, mode, title, x, y, w, h, z_index, metadata, created_at, updated_at, NULL::jsonb AS item`,
    [patch.x ?? null, patch.y ?? null, patch.w ?? null, patch.h ?? null, patch.z_index ?? null, patch.mode ?? null, patch.metadata ?? null, workspaceId, cardId],
  );
  if (rows.length > 0) await touchWorkspace(workspaceId);
  return rows[0] ?? null;
}

export async function deleteCard(workspaceId: string, cardId: string): Promise<boolean> {
  const rows = await q<{ id: string }>(
    `DELETE FROM workspace_cards
     WHERE workspace_id = $1 AND id = $2
     RETURNING id`,
    [workspaceId, cardId],
  );
  if (rows.length > 0) await touchWorkspace(workspaceId);
  return rows.length > 0;
}

export async function listShapes(workspaceId: string): Promise<WorkspaceShape[]> {
  return await q<WorkspaceShape>(
    `SELECT id, workspace_id, kind, attrs, z_index, created_at, updated_at
     FROM workspace_shapes
     WHERE workspace_id = $1
     ORDER BY z_index, created_at`,
    [workspaceId],
  );
}

export async function addShape(workspaceId: string, input: AddShapeInput): Promise<WorkspaceShape | null> {
  const rows = await q<WorkspaceShape>(
    `INSERT INTO workspace_shapes(workspace_id, kind, attrs, z_index)
     VALUES ($1, $2, $3, $4)
     RETURNING id, workspace_id, kind, attrs, z_index, created_at, updated_at`,
    [workspaceId, input.kind, input.attrs, input.z_index ?? 1],
  );
  await touchWorkspace(workspaceId);
  return rows[0] ?? null;
}

export async function updateShape(workspaceId: string, shapeId: string, patch: ShapePatch): Promise<WorkspaceShape | null> {
  const rows = await q<WorkspaceShape>(
    `UPDATE workspace_shapes
     SET attrs = COALESCE($1, attrs),
         z_index = COALESCE($2, z_index),
         updated_at = now()
     WHERE workspace_id = $3 AND id = $4
     RETURNING id, workspace_id, kind, attrs, z_index, created_at, updated_at`,
    [patch.attrs ?? null, patch.z_index ?? null, workspaceId, shapeId],
  );
  if (rows.length > 0) await touchWorkspace(workspaceId);
  return rows[0] ?? null;
}

export async function deleteShape(workspaceId: string, shapeId: string): Promise<boolean> {
  const rows = await q<{ id: string }>(
    `DELETE FROM workspace_shapes
     WHERE workspace_id = $1 AND id = $2
     RETURNING id`,
    [workspaceId, shapeId],
  );
  if (rows.length > 0) await touchWorkspace(workspaceId);
  return rows.length > 0;
}

export async function getWorkspaceSettings(workspaceId: string): Promise<WorkspaceSettings> {
  const rows = await q<WorkspaceSettings>(
    `SELECT workspace_id, keymap, created_at, updated_at
     FROM workspace_settings
     WHERE workspace_id = $1`,
    [workspaceId],
  );
  return rows[0] ?? await saveWorkspaceSettings(workspaceId, {});
}

export async function saveWorkspaceSettings(workspaceId: string, keymap: Record<string, string>): Promise<WorkspaceSettings> {
  const rows = await q<WorkspaceSettings>(
    `INSERT INTO workspace_settings(workspace_id, keymap)
     VALUES ($1, $2)
     ON CONFLICT (workspace_id) DO UPDATE
       SET keymap = EXCLUDED.keymap,
           updated_at = now()
     RETURNING workspace_id, keymap, created_at, updated_at`,
    [workspaceId, keymap],
  );
  await touchWorkspace(workspaceId);
  return rows[0];
}

async function touchWorkspace(id: string): Promise<void> {
  await q(`UPDATE workspaces SET updated_at = now() WHERE id = $1`, [id]);
}
