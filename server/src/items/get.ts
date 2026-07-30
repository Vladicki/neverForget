import { listItemAssets } from "../assets/repo.ts";
import { q } from "../db/pool.ts";
import { summarizeAssets, type ItemAssetSummary } from "./list.ts";

export type ItemDetail = {
  id: string;
  kind: string;
  connector: string | null;
  title: string;
  source_url: string | null;
  created_at: string;
  metadata: Record<string, unknown>;
  tags: { tag: string; score: number; source: string }[];
  assets: ItemAssetSummary[];
  chunks: { chunk_id: string; ord: number; text: string; t_start: number | null; t_end: number | null; anchor: string | null }[];
  windowed: boolean;
};

const MAX_CHARS = 24000; // ~6k tokens cap (CR: get_item windowing)

// GET /v1/items/:id — full item + blocks, windowed around focusChunks, capped.
// CR-01: returns null (404) for sensitive items.
export async function getItem(id: string, focusChunks: string[] = []): Promise<ItemDetail | null> {
  const items = await q<any>(
    `SELECT id, kind, connector, title, source_url, sensitive, metadata, created_at FROM items WHERE id = $1`,
    [id],
  );
  if (items.length === 0 || items[0].sensitive) return null;
  const it = items[0];

  const chunks = await q<any>(
    `SELECT id AS chunk_id, ord, text, t_start, t_end, anchor FROM chunks WHERE item_id = $1 ORDER BY ord`,
    [id],
  );

  const tags = await q<{ tag: string; score: number; source: string }>(
    `SELECT tag, score, source FROM item_tags WHERE item_id = $1
     ORDER BY CASE WHEN source='user-manual' THEN 0 WHEN source='user-auto' THEN 1 WHEN source='discovered-auto' THEN 2 ELSE 3 END, score DESC`,
    [id],
  );

  const assets = summarizeAssets(await listItemAssets(id));
  const windowed = windowChunks(chunks, focusChunks);
  return {
    id: it.id,
    kind: it.kind,
    connector: it.connector,
    title: it.title,
    source_url: it.source_url,
    created_at: it.created_at,
    metadata: it.metadata ?? {},
    tags,
    assets,
    chunks: windowed.chunks,
    windowed: windowed.trimmed,
  };
}

// Keep chunks around focus points until the char budget is hit; if no focus,
// take from the start. Ensures we never dump an unbounded transcript.
function windowChunks(all: any[], focus: string[]): { chunks: any[]; trimmed: boolean } {
  if (all.length === 0) return { chunks: [], trimmed: false };
  const focusIdx = new Set<number>();
  all.forEach((c, i) => {
    if (focus.includes(c.chunk_id)) focusIdx.add(i);
  });

  const order: number[] = focusIdx.size
    ? expandAroundFocus(focusIdx, all.length)
    : all.map((_, i) => i);

  const picked: any[] = [];
  let chars = 0;
  let trimmed = false;
  for (const i of order) {
    const c = all[i];
    if (chars + c.text.length > MAX_CHARS && picked.length > 0) {
      trimmed = true;
      break;
    }
    picked.push(c);
    chars += c.text.length;
  }
  picked.sort((a, b) => a.ord - b.ord);
  if (picked.length < all.length) trimmed = true;
  return { chunks: picked, trimmed };
}

// Interleave outward from focus indices so nearest context comes first.
function expandAroundFocus(focus: Set<number>, n: number): number[] {
  const seen = new Set<number>();
  const order: number[] = [];
  const push = (i: number) => {
    if (i >= 0 && i < n && !seen.has(i)) {
      seen.add(i);
      order.push(i);
    }
  };
  const centers = [...focus].sort((a, b) => a - b);
  for (let radius = 0; radius < n; radius++) {
    for (const c of centers) {
      push(c - radius);
      push(c + radius);
    }
    if (seen.size >= n) break;
  }
  return order;
}
