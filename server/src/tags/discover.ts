import { embed } from "../embed/gemini.ts";
import { q } from "../db/pool.ts";
import { TAG_VOCAB } from "./vocab.ts";
import { normalizeTagName, normalizeVector } from "./model.ts";
import { centroid, chunkVectorsForItem, dot } from "./tagger.ts";

export type DiscoverableItem = { id: string; title: string; text: string; vec: number[] };
export type DiscoveredCluster = { items: DiscoverableItem[]; center: number[] };
export type DiscoveredTag = { name: string; description: string; itemIds: string[]; score: number };

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "with",
  "www",
  "http",
  "https",
  "why",
  "what",
]);

export function greedyClusters(items: DiscoverableItem[], minSimilarity = 0.78, minSize = 2): DiscoveredCluster[] {
  const sorted = [...items].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const assigned = new Set<string>();
  const clusters: DiscoveredCluster[] = [];

  for (const seed of sorted) {
    if (assigned.has(seed.id)) continue;
    const members = [seed];
    assigned.add(seed.id);
    let center = seed.vec;

    for (const candidate of sorted) {
      if (assigned.has(candidate.id)) continue;
      if (dot(center, candidate.vec) >= minSimilarity) {
        members.push(candidate);
        assigned.add(candidate.id);
        center = centroid(members.map((m) => m.vec)) ?? center;
      }
    }

    if (members.length >= minSize) clusters.push({ items: members, center });
  }

  return clusters;
}

function words(text: string): string[] {
  return text
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^(com|org|net|io|ai|www|cnn)$/.test(w));
}

function bestTerm(counts: Map<string, number>, existingNames: Set<string>, minCount: number): string | null {
  return [...counts.entries()]
    .filter(([term, count]) => count >= minCount && !existingNames.has(normalizeTagName(term)))
    .sort((a, b) => b[1] - a[1] || b[0].split(" ").length - a[0].split(" ").length || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

export function extractTagLabel(texts: string[], existingNames = new Set<string>()): string | null {
  const tokens = texts.flatMap(words);
  const unigrams = new Map<string, number>();
  const bigrams = new Map<string, number>();

  for (const token of tokens) unigrams.set(token, (unigrams.get(token) ?? 0) + 1);
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === tokens[i + 1]) continue;
    const bigram = `${tokens[i]} ${tokens[i + 1]}`;
    bigrams.set(bigram, (bigrams.get(bigram) ?? 0) + 1);
  }

  const hasRepeatedBigram = [...bigrams.values()].some((count) => count >= 2);
  const repeatedBigram = bestTerm(bigrams, existingNames, 2);
  if (repeatedBigram || hasRepeatedBigram) return repeatedBigram;

  const topTwo = [...unigrams.entries()]
    .filter(([term]) => !existingNames.has(normalizeTagName(term)))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([term]) => term);
  if (topTwo.length === 0) return null;
  const label = topTwo.join(" ");
  return existingNames.has(normalizeTagName(label)) ? null : label;
}

export function normalizedMean(vectors: number[][]): number[] | null {
  const c = centroid(vectors);
  return c ? normalizeVector(c) : null;
}

async function discoverableItems(): Promise<DiscoverableItem[]> {
  const rows = await q<{ id: string; title: string; text: string }>(
    `SELECT i.id, i.title, COALESCE(string_agg(c.text, ' ' ORDER BY c.ord), '') AS text
     FROM items i
     JOIN chunks c ON c.item_id = i.id
     WHERE i.sensitive = false
     GROUP BY i.id, i.title
     ORDER BY i.title, i.id`,
  );
  const out: DiscoverableItem[] = [];
  for (const row of rows) {
    const vec = centroid(await chunkVectorsForItem(row.id));
    if (vec) out.push({ id: row.id, title: row.title, text: row.text, vec });
  }
  return out;
}

async function existingNonDiscoveredNames(): Promise<Set<string>> {
  const names = new Set(TAG_VOCAB.map(normalizeTagName));
  const rows = await q<{ name: string }>(`SELECT name FROM tags WHERE source <> 'discovered'`);
  for (const row of rows) names.add(normalizeTagName(row.name));
  return names;
}

export async function discoverTags(
  opts: { maxTags?: number; minSimilarity?: number; minClusterSize?: number } = {},
): Promise<DiscoveredTag[]> {
  const maxTags = opts.maxTags ?? 20;
  const clusters = greedyClusters(await discoverableItems(), opts.minSimilarity ?? 0.9, opts.minClusterSize ?? 2);
  const existingNames = await existingNonDiscoveredNames();
  const discovered: Array<DiscoveredTag & { center: number[] }> = [];

  for (const cluster of clusters) {
    if (discovered.length >= maxTags) break;
    const label = extractTagLabel(cluster.items.flatMap((i) => [i.title, i.text]), existingNames);
    if (!label) continue;
    existingNames.add(normalizeTagName(label));
    discovered.push({
      name: label,
      description: cluster.items.map((i) => i.title).join('; '),
      itemIds: cluster.items.map((i) => i.id),
      score: cluster.items.length,
      center: cluster.center,
    });
  }

  await q(`DELETE FROM item_tags WHERE source = 'discovered-auto'`);
  await q(`DELETE FROM tags WHERE source = 'discovered'`);

  for (const tag of discovered) {
    const labelEmbedding = await embed(`${tag.name}: ${tag.description}`, "RETRIEVAL_DOCUMENT");
    await q(
      `INSERT INTO tags(name, normalized_name, source, description, label_embedding, learned_embedding)
       VALUES ($1,$2,'discovered',$3,$4::jsonb,$5::jsonb)`,
      [tag.name, normalizeTagName(tag.name), tag.description, JSON.stringify(labelEmbedding), JSON.stringify(tag.center)],
    );
  }

  return discovered.map(({ center: _center, ...tag }) => tag);
}
