import { q } from "../db/pool.ts";
import type { RawChunk } from "../ingest/chunk.ts";
import type { ExtractedEntity, ItemExtraction } from "../ingest/extraction.ts";

export const GRAPH_TRAVERSAL_HOPS = 2;

type StoredChunk = RawChunk & { id: string };

type EvidenceInput = {
  subject: string;
  object: string;
  quote: string;
};

export type GraphRankRow = {
  chunk_id: string;
  distance: number;
  evidence_hits: number;
  community_hits: number;
};

export type Community = {
  label: string;
  entityIds: string[];
};

export function normalizeEntityName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function findEvidenceChunk(chunks: StoredChunk[], rel: EvidenceInput): { chunkId: string; quote: string } | null {
  const quote = rel.quote.trim();
  const normalizedQuote = normalizeText(quote);
  if (normalizedQuote) {
    const exact = chunks.find((chunk) => normalizeText(chunk.text).includes(normalizedQuote));
    if (exact) return { chunkId: exact.id, quote };
  }

  const subject = normalizeEntityName(rel.subject);
  const object = normalizeEntityName(rel.object);
  if (!subject || !object) return null;
  const cooccur = chunks.find((chunk) => {
    const text = normalizeText(chunk.text);
    return text.includes(subject) && text.includes(object);
  });
  return cooccur ? { chunkId: cooccur.id, quote } : null;
}

export function rankGraphChunksFromRows(rows: GraphRankRow[]): string[] {
  const best = new Map<string, GraphRankRow>();
  for (const row of rows) {
    const current = best.get(row.chunk_id);
    if (!current || graphRowScore(row) > graphRowScore(current)) best.set(row.chunk_id, row);
  }
  return [...best.values()]
    .sort((a, b) => graphRowScore(b) - graphRowScore(a) || a.chunk_id.localeCompare(b.chunk_id))
    .map((row) => row.chunk_id);
}

export function labelPropagationCommunities(edges: { subject: string; object: string; weight: number }[]): Community[] {
  const adjacency = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.weight <= 0) continue;
    if (!adjacency.has(edge.subject)) adjacency.set(edge.subject, new Set());
    if (!adjacency.has(edge.object)) adjacency.set(edge.object, new Set());
    adjacency.get(edge.subject)!.add(edge.object);
    adjacency.get(edge.object)!.add(edge.subject);
  }

  const visited = new Set<string>();
  const communities: Community[] = [];
  for (const entityId of [...adjacency.keys()].sort()) {
    if (visited.has(entityId)) continue;
    const stack = [entityId];
    const group: string[] = [];
    visited.add(entityId);
    while (stack.length) {
      const current = stack.pop()!;
      group.push(current);
      for (const next of [...(adjacency.get(current) ?? [])].sort()) {
        if (visited.has(next)) continue;
        visited.add(next);
        stack.push(next);
      }
    }
    communities.push({ label: group.sort()[0], entityIds: group.sort() });
  }
  return communities.sort((a, b) => a.label.localeCompare(b.label));
}

export async function writeItemGraph(input: {
  itemId: string;
  sensitive: boolean;
  extraction: ItemExtraction;
  chunks: StoredChunk[];
}): Promise<void> {
  if (input.sensitive) return;
  if (!input.extraction.entities.length && !input.extraction.relationships.length) return;

  const entityIds = new Map<string, string>();
  for (const entity of input.extraction.entities) {
    const id = await upsertEntity(entity);
    entityIds.set(entityKey(entity.name, entity.type), id);
  }

  for (const rel of input.extraction.relationships) {
    const evidence = findEvidenceChunk(input.chunks, rel);
    if (!evidence) continue;
    const subjectId = await ensureEntityForRelationship(rel.subject, entityIds);
    const objectId = await ensureEntityForRelationship(rel.object, entityIds);
    const relationshipId = await upsertRelationship(subjectId, rel.predicate, objectId, rel.confidence ?? 1);
    await q(
      `INSERT INTO graph_evidence(relationship_id, item_id, chunk_id, quote)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (relationship_id, chunk_id, quote) DO NOTHING`,
      [relationshipId, input.itemId, evidence.chunkId, evidence.quote],
    );
  }
}

export async function graphArm(query: string, filters: { kind?: string | null; connector?: string | null; collection_id?: string | null; after?: string | null; before?: string | null } = {}, limit = 12): Promise<string[]> {
  const terms = queryEntityTerms(query);
  if (!terms.length) return [];

  const params: any[] = [terms, GRAPH_TRAVERSAL_HOPS];
  let itemWhere = `i.sensitive = false`;
  const add = (frag: string, val: any) => {
    params.push(val);
    itemWhere += ` AND ${frag.replace("$$", `$${params.length}`)}`;
  };
  if (filters.kind) add(`i.kind = $$`, filters.kind);
  if (filters.connector) add(`i.connector = $$`, filters.connector);
  if (filters.collection_id) add(`i.collection_id = $$`, filters.collection_id);
  if (filters.after) add(`i.created_at >= $$`, filters.after);
  if (filters.before) add(`i.created_at <= $$`, filters.before);
  params.push(limit * 4);

  const rows = await q<GraphRankRow>(
    `WITH RECURSIVE matched AS (
       SELECT id FROM graph_entities
       WHERE normalized_name = ANY($1::text[])
          OR EXISTS (SELECT 1 FROM unnest($1::text[]) t WHERE normalized_name LIKE '%' || t || '%' OR t LIKE '%' || normalized_name || '%')
     ), walked(entity_id, distance) AS (
       SELECT id, 0 FROM matched
       UNION
       SELECT CASE WHEN r.subject_entity_id = w.entity_id THEN r.object_entity_id ELSE r.subject_entity_id END, w.distance + 1
       FROM walked w
       JOIN graph_relationships r ON r.subject_entity_id = w.entity_id OR r.object_entity_id = w.entity_id
       WHERE w.distance < $2
     ), evidence_hits AS (
       SELECT ge.chunk_id::text AS chunk_id, min(w.distance) AS distance, count(*)::int AS evidence_hits, 0::int AS community_hits
       FROM walked w
       JOIN graph_relationships r ON r.subject_entity_id = w.entity_id OR r.object_entity_id = w.entity_id
       JOIN graph_evidence ge ON ge.relationship_id = r.id
       JOIN chunks c ON c.id = ge.chunk_id
       JOIN items i ON i.id = c.item_id
       WHERE ${itemWhere}
       GROUP BY ge.chunk_id
     ), community_hits AS (
       SELECT source_chunks.chunk_id::text AS chunk_id, min(w.distance) AS distance, 0::int AS evidence_hits, count(*)::int AS community_hits
       FROM walked w
       JOIN graph_community_entities gce ON gce.entity_id = w.entity_id
       JOIN graph_communities gc ON gc.id = gce.community_id
       CROSS JOIN LATERAL unnest(gc.source_chunk_ids) AS source_chunks(chunk_id)
       GROUP BY source_chunks.chunk_id
     )
     SELECT chunk_id, distance, evidence_hits, community_hits FROM evidence_hits
     UNION ALL
     SELECT ch.chunk_id, ch.distance, ch.evidence_hits, ch.community_hits
     FROM community_hits ch
     JOIN chunks c ON c.id = ch.chunk_id::uuid
     JOIN items i ON i.id = c.item_id
     WHERE ${itemWhere}
     LIMIT $${params.length}`,
    params,
  );

  return rankGraphChunksFromRows(rows).slice(0, limit);
}

export async function rebuildGraphCommunities(): Promise<number> {
  const rows = await q<{ subject: string; object: string; weight: number }>(
    `SELECT subject_entity_id::text AS subject, object_entity_id::text AS object, weight FROM graph_relationships WHERE weight > 0`,
  );
  const communities = labelPropagationCommunities(rows).filter((community) => community.entityIds.length >= 2);

  await q(`DELETE FROM graph_community_entities`);
  await q(`DELETE FROM graph_communities`);

  for (const community of communities) {
    const details = await q<{ id: string; name: string; type: string; chunk_id: string | null }>(
      `SELECT ge.id::text AS id, ge.name, ge.type, ev.chunk_id::text AS chunk_id
       FROM graph_entities ge
       LEFT JOIN graph_relationships gr ON gr.subject_entity_id = ge.id OR gr.object_entity_id = ge.id
       LEFT JOIN graph_evidence ev ON ev.relationship_id = gr.id
       WHERE ge.id = ANY($1::uuid[])
       LIMIT 40`,
      [community.entityIds],
    );
    const sourceChunkIds = [...new Set(details.map((d) => d.chunk_id).filter(Boolean))].slice(0, 12);
    const names = [...new Set(details.map((d) => `${d.name} (${d.type})`))].slice(0, 12);
    const inserted = await q<{ id: string }>(
      `INSERT INTO graph_communities(label, summary, source_chunk_ids)
       VALUES ($1,$2,$3::uuid[]) RETURNING id`,
      [names[0] ?? community.label, `Community around ${names.join(", ")}`, sourceChunkIds],
    );
    for (const entityId of community.entityIds) {
      await q(`INSERT INTO graph_community_entities(community_id, entity_id, weight) VALUES ($1,$2,1)`, [inserted[0].id, entityId]);
    }
  }
  return communities.length;
}

async function upsertEntity(entity: ExtractedEntity): Promise<string> {
  const normalized = normalizeEntityName(entity.name);
  const type = entity.type || "unknown";
  const rows = await q<{ id: string }>(
    `INSERT INTO graph_entities(normalized_name, name, type, description)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (normalized_name, type) DO UPDATE SET
       name = EXCLUDED.name,
       description = COALESCE(EXCLUDED.description, graph_entities.description),
       updated_at = now()
     RETURNING id`,
    [normalized, entity.name, type, entity.description ?? null],
  );
  if (rows[0]) return rows[0].id;
  const existing = await q<{ id: string }>(`SELECT id FROM graph_entities WHERE normalized_name = $1 AND type = $2`, [normalized, type]);
  if (existing[0]) return existing[0].id;
  throw new Error(`graph entity upsert returned no row for ${entity.name}`);
}

async function ensureEntityForRelationship(name: string, entityIds: Map<string, string>): Promise<string> {
  const normalized = normalizeEntityName(name);
  const existing = [...entityIds.entries()].find(([key]) => key.startsWith(`${normalized}:`));
  if (existing) return existing[1];
  const id = await upsertEntity({ name, type: "unknown" });
  entityIds.set(entityKey(name, "unknown"), id);
  return id;
}

async function upsertRelationship(subjectId: string, predicate: string, objectId: string, weight: number): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO graph_relationships(subject_entity_id, predicate, object_entity_id, weight)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (subject_entity_id, predicate, object_entity_id) DO UPDATE SET
       weight = GREATEST(graph_relationships.weight, EXCLUDED.weight),
       updated_at = now()
     RETURNING id`,
    [subjectId, predicate, objectId, weight],
  );
  if (rows[0]) return rows[0].id;
  const existing = await q<{ id: string }>(
    `SELECT id FROM graph_relationships WHERE subject_entity_id = $1 AND predicate = $2 AND object_entity_id = $3`,
    [subjectId, predicate, objectId],
  );
  if (existing[0]) return existing[0].id;
  throw new Error("graph relationship upsert returned no row");
}

function graphRowScore(row: GraphRankRow): number {
  return row.evidence_hits * 100 + row.community_hits * 20 - row.distance;
}

function normalizeText(value: string): string {
  return normalizeEntityName(value);
}

function entityKey(name: string, type: string): string {
  return `${normalizeEntityName(name)}:${normalizeEntityName(type)}`;
}

function queryEntityTerms(query: string): string[] {
  const quoted = [...query.matchAll(/"([^"]+)"/g)].map((m) => normalizeEntityName(m[1]));
  const capitalized = [...query.matchAll(/\b[A-Z][A-Za-z0-9]*(?:\s+[A-Z][A-Za-z0-9]*){0,3}\b/g)].map((m) => normalizeEntityName(m[0]));
  const words = query.split(/\s+/).map(normalizeEntityName).filter((w) => w.length > 3);
  return [...new Set([...quoted, ...capitalized, ...words].filter(Boolean))].slice(0, 12);
}
