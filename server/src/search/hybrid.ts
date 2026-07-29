import { q } from "../db/pool.ts";
import { qdrant, COLLECTION } from "../store/qdrant.ts";
import { embed } from "../embed/gemini.ts";
import { graphArm } from "../graph/store.ts";
import type { SearchFilters, SearchResult } from "./types.ts";

const RRF_K = 60;

// CR-01: single visibility rule. Sensitive items never leave this layer.
// Builds the Qdrant filter (must NOT sensitive + optional facets).
function qdrantFilter(f: SearchFilters) {
  const must: any[] = [{ key: "sensitive", match: { value: false } }];
  if (f.kind) must.push({ key: "kind", match: { value: f.kind } });
  if (f.connector) must.push({ key: "connector", match: { value: f.connector } });
  if (f.collection_id) must.push({ key: "collection_id", match: { value: f.collection_id } });
  if (f.after) must.push({ key: "created_at", range: { gte: Math.floor(Date.parse(f.after) / 1000) } });
  if (f.before) must.push({ key: "created_at", range: { lte: Math.floor(Date.parse(f.before) / 1000) } });
  return { must };
}

// Dense arm: Qdrant KNN over embedded query.
async function denseArm(queryVec: number[], f: SearchFilters, limit: number): Promise<string[]> {
  const res = await qdrant.search(COLLECTION, {
    vector: queryVec,
    limit,
    filter: qdrantFilter(f) as any,
    with_payload: false,
  });
  return res.map((r) => String(r.id));
}

// Keyword arm: Postgres FTS, JOIN items to enforce non-sensitive + facet filters.
async function keywordArm(text: string, f: SearchFilters, limit: number): Promise<string[]> {
  const params: any[] = [text];
  let where = `i.sensitive = false AND c.tsv @@ plainto_tsquery('english', $1)`;
  const add = (frag: string, val: any) => {
    params.push(val);
    where += ` AND ${frag.replace("$$", `$${params.length}`)}`;
  };
  if (f.kind) add(`i.kind = $$`, f.kind);
  if (f.connector) add(`i.connector = $$`, f.connector);
  if (f.collection_id) add(`i.collection_id = $$`, f.collection_id);
  if (f.after) add(`i.created_at >= $$`, f.after);
  if (f.before) add(`i.created_at <= $$`, f.before);
  params.push(limit);
  const rows = await q<{ id: string }>(
    `SELECT c.id FROM chunks c JOIN items i ON i.id = c.item_id
     WHERE ${where}
     ORDER BY ts_rank(c.tsv, plainto_tsquery('english', $1)) DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => r.id);
}

// CR-04: RRF fusion, k=60, join on chunk_id, stable tie-break by chunk_id.
export function rrf(...arms: string[][]): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  const bump = (ids: string[]) =>
    ids.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1)));
  for (const arm of arms) bump(arm);
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}

// Hydrate chunk rows + provenance; re-enforces non-sensitive at the SQL layer.
async function hydrate(ids: string[]): Promise<Map<string, SearchResult>> {
  if (ids.length === 0) return new Map();
  const rows = await q<any>(
    `SELECT c.id AS chunk_id, c.item_id, c.text, c.t_start, c.t_end, c.anchor,
            i.title, i.connector, i.kind, i.source_url
     FROM chunks c JOIN items i ON i.id = c.item_id
     WHERE c.id = ANY($1::uuid[]) AND i.sensitive = false`,
    [ids],
  );
  const m = new Map<string, SearchResult>();
  for (const r of rows) {
    m.set(r.chunk_id, {
      chunk_id: r.chunk_id,
      item_id: r.item_id,
      title: r.title,
      connector: r.connector,
      kind: r.kind,
      t_start: r.t_start,
      t_end: r.t_end,
      anchor: r.anchor,
      text: r.text,
      deeplink: deeplink(r),
      score: 0,
    });
  }
  return m;
}

function deeplink(r: { source_url: string | null; t_start: number | null; anchor: string | null }): string | null {
  if (!r.source_url) return null;
  if (r.t_start != null) return `${r.source_url}&t=${Math.floor(r.t_start)}`;
  if (r.anchor) return `${r.source_url}#${r.anchor}`;
  return r.source_url;
}

// Public hybrid search. Degrades to keyword-only if embedding fails (CR-03).
export async function search(query: string, filters: SearchFilters = {}): Promise<SearchResult[]> {
  const limit = Math.min(filters.limit ?? 8, 20);
  const arm = Math.max(limit * 3, 12);

  let dense: string[] = [];
  let keyword: string[] = [];
  let graph: string[] = [];
  try {
    const vec = await embed(query, "RETRIEVAL_QUERY");
    [dense, keyword, graph] = await Promise.all([
      denseArm(vec, filters, arm),
      keywordArm(query, filters, arm),
      graphArm(query, filters, arm).catch((e) => {
        console.warn(`graph arm failed: ${(e as Error).message}`);
        return [];
      }),
    ]);
  } catch (e) {
    console.warn(`dense arm failed, keyword+graph only: ${(e as Error).message}`);
    keyword = await keywordArm(query, filters, arm);
    try {
      graph = await graphArm(query, filters, arm);
    } catch (graphError) {
      console.warn(`graph arm failed: ${(graphError as Error).message}`);
    }
  }

  const fused = rrf(dense, keyword, graph).slice(0, limit);
  const hydrated = await hydrate(fused.map((f) => f.id));
  const out: SearchResult[] = [];
  for (const f of fused) {
    const r = hydrated.get(f.id);
    if (r) out.push({ ...r, score: Number(f.score.toFixed(6)) });
  }
  return out;
}
