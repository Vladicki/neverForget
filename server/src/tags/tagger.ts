// Embedding-based auto-tagger. No LLM: builds each item's content centroid from
// its chunk vectors (already in Qdrant) and assigns tags whose embedded label is
// cosine-similar enough. Deterministic, cheap, multilingual (via the shared
// embedding model), and re-runnable.
import { embed } from "../embed/gemini.ts";
import { q } from "../db/pool.ts";
import { qdrant, COLLECTION } from "../store/qdrant.ts";
import { TAG_VOCAB } from "./vocab.ts";
import { normalizeTagName, parseVector, type ItemTagSource } from "./model.ts";

export type TagAssignment = { tag: string; score: number; source?: ItemTagSource };

const SYSTEM_MIN_SCORE = 0.55; // cosine floor for generic tags
const USER_LABEL_MIN_SCORE = 0.8; // bare tag labels are broad; require high confidence
const USER_LEARNED_MIN_SCORE = 0.84; // examples help, but avoid spraying user tags across the vault
const DISCOVERED_MIN_SCORE = 0.9;
const MAX_SYSTEM_TAGS = 5;
const MAX_USER_TAGS = 5;
const MAX_DISCOVERED_TAGS = 5;

// Embed the vocabulary once (labels are RETRIEVAL_DOCUMENT-side concepts).
let vocabCache: { tag: string; vec: number[] }[] | null = null;
async function vocabVectors(): Promise<{ tag: string; vec: number[] }[]> {
  if (vocabCache) return vocabCache;
  const out: { tag: string; vec: number[] }[] = [];
  for (const tag of TAG_VOCAB) out.push({ tag, vec: await embed(tag, "RETRIEVAL_DOCUMENT") });
  vocabCache = out;
  return out;
}

export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// Mean of L2-normalized chunk vectors, renormalized => item centroid.
export function centroid(vectors: number[][]): number[] | null {
  if (vectors.length === 0) return null;
  const dim = vectors[0].length;
  const acc = new Array(dim).fill(0);
  for (const v of vectors) for (let i = 0; i < dim; i++) acc[i] += v[i];
  let n = 0;
  for (let i = 0; i < dim; i++) {
    acc[i] /= vectors.length;
    n += acc[i] * acc[i];
  }
  n = Math.sqrt(n) || 1;
  return acc.map((x) => x / n);
}

export async function chunkVectorsForItem(itemId: string): Promise<number[][]> {
  const vecs: number[][] = [];
  let offset: string | number | undefined = undefined;
  do {
    const res = await qdrant.scroll(COLLECTION, {
      filter: { must: [{ key: "item_id", match: { value: itemId } }] },
      with_vector: true,
      with_payload: false,
      limit: 256,
      offset,
    });
    for (const p of res.points) if (Array.isArray(p.vector)) vecs.push(p.vector as number[]);
    offset = (res.next_page_offset as string | number | null) ?? undefined;
  } while (offset !== undefined && offset !== null);
  return vecs;
}

// Pure ranking: score a centroid against pre-embedded vocab vectors.
export function rankTags(
  center: number[],
  vocab: { tag: string; vec: number[] }[],
  minScore = SYSTEM_MIN_SCORE,
  maxTags = MAX_SYSTEM_TAGS,
): TagAssignment[] {
  return vocab
    .map(({ tag, vec }) => ({ tag, score: dot(center, vec) }))
    .filter((t) => t.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxTags);
}

async function userTagVectors(): Promise<{ tag: string; vec: number[]; learned: boolean }[]> {
  const rows = await q<{ name: string; label_embedding: unknown; learned_embedding: unknown | null }>(
    `SELECT name, label_embedding, learned_embedding FROM tags WHERE source = 'user' ORDER BY created_at`,
  );
  return rows.map((r) => ({
    tag: r.name,
    vec: r.learned_embedding == null ? parseVector(r.label_embedding) : parseVector(r.learned_embedding),
    learned: r.learned_embedding != null,
  }));
}

export function rankUserTags(
  center: number[],
  vocab: { tag: string; vec: number[]; learned: boolean }[],
  maxTags = MAX_USER_TAGS,
): TagAssignment[] {
  return vocab
    .map(({ tag, vec, learned }) => ({ tag, score: dot(center, vec), threshold: learned ? USER_LEARNED_MIN_SCORE : USER_LABEL_MIN_SCORE }))
    .filter((t) => t.score >= t.threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxTags)
    .map(({ tag, score }) => ({ tag, score }));
}

async function discoveredTagVectors(): Promise<{ tag: string; vec: number[] }[]> {
  const rows = await q<{ name: string; label_embedding: unknown; learned_embedding: unknown | null }>(
    `SELECT name, label_embedding, learned_embedding FROM tags WHERE source = 'discovered' ORDER BY created_at`,
  );
  return rows.map((r) => ({
    tag: r.name,
    vec: r.learned_embedding == null ? parseVector(r.label_embedding) : parseVector(r.learned_embedding),
  }));
}

export function rankDiscoveredTags(
  center: number[],
  vocab: { tag: string; vec: number[] }[],
  maxTags = MAX_DISCOVERED_TAGS,
): TagAssignment[] {
  return rankTags(center, vocab, DISCOVERED_MIN_SCORE, maxTags);
}

export function mergeRankedTags(user: TagAssignment[], discovered: TagAssignment[], system: TagAssignment[]): TagAssignment[] {
  const seen = new Set<string>();
  const add = (tags: TagAssignment[], source: ItemTagSource) =>
    tags.flatMap((t) => {
      const key = normalizeTagName(t.tag);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ ...t, source }];
    });
  return [...add(user, "user-auto"), ...add(discovered, "discovered-auto"), ...add(system, "system-auto")];
}

// Score one item's centroid against user tags first, then system vocabulary.
export async function tagsForCentroid(center: number[]): Promise<TagAssignment[]> {
  return mergeRankedTags(
    rankUserTags(center, await userTagVectors()),
    rankDiscoveredTags(center, await discoveredTagVectors()),
    rankTags(center, await vocabVectors(), SYSTEM_MIN_SCORE, MAX_SYSTEM_TAGS),
  );
}

// Compute + persist tags for one item. Returns the assignments (may be []).
export async function tagItem(itemId: string): Promise<TagAssignment[]> {
  const item = await q<{ sensitive: boolean }>(`SELECT sensitive FROM items WHERE id = $1`, [itemId]);
  if (!item[0] || item[0].sensitive) return [];
  const vecs = await chunkVectorsForItem(itemId);
  const center = centroid(vecs);
  if (!center) return [];
  const tags = await tagsForCentroid(center);

  const manual = new Set(
    (await q<{ tag: string }>(`SELECT tag FROM item_tags WHERE item_id = $1 AND source = 'user-manual'`, [itemId])).map((r) =>
      normalizeTagName(r.tag),
    ),
  );
  await q(`DELETE FROM item_tags WHERE item_id = $1 AND source IN ('system-auto','user-auto','discovered-auto')`, [itemId]);
  for (const t of tags) {
    if (manual.has(normalizeTagName(t.tag))) continue;
    const source = t.source ?? "system-auto";
    await q(
      `INSERT INTO item_tags(item_id, tag, score, source) VALUES ($1,$2,$3,$4)
       ON CONFLICT (item_id, tag) DO UPDATE SET score = EXCLUDED.score, source = EXCLUDED.source`,
      [itemId, t.tag, t.score, source],
    );
  }
  return tags;
}

// Retag the whole corpus (idempotent). Always skips sensitive items so tags
// never leak protected content into future views.
export async function tagAll(_opts: { includeSensitive?: boolean } = {}): Promise<{ items: number; tagged: number }> {
  const rows = await q<{ id: string }>(`SELECT id FROM items WHERE sensitive = false ORDER BY created_at`);
  let tagged = 0;
  for (const { id } of rows) {
    const t = await tagItem(id);
    if (t.length) tagged++;
  }
  return { items: rows.length, tagged };
}
