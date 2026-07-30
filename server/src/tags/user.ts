import { embed } from "../embed/gemini.ts";
import { q } from "../db/pool.ts";
import { assertValidTagName, blendVectors, normalizeTagName, parseVector, type TagConcept } from "./model.ts";
import { centroid, chunkVectorsForItem } from "./tagger.ts";

function rowToTag(row: any): TagConcept {
  return {
    id: row.id,
    name: row.name,
    normalized_name: row.normalized_name,
    source: row.source,
    description: row.description ?? null,
    label_embedding: parseVector(row.label_embedding),
    learned_embedding: row.learned_embedding == null ? null : parseVector(row.learned_embedding),
  };
}

export async function createTag(name: string, description?: string): Promise<TagConcept> {
  const normalized = assertValidTagName(name);
  const existing = await q<any>(`SELECT * FROM tags WHERE normalized_name = $1`, [normalized]);
  if (existing[0]) return rowToTag(existing[0]);

  const label = description?.trim() ? `${name.trim()}: ${description.trim()}` : name.trim();
  const labelEmbedding = await embed(label, "RETRIEVAL_DOCUMENT");
  const rows = await q<any>(
    `INSERT INTO tags(name, normalized_name, source, description, label_embedding)
     VALUES ($1,$2,'user',$3,$4::jsonb)
     RETURNING *`,
    [name.trim(), normalized, description?.trim() || null, JSON.stringify(labelEmbedding)],
  );
  return rowToTag(rows[0]);
}

export async function getUserTags(): Promise<TagConcept[]> {
  const rows = await q<any>(`SELECT * FROM tags WHERE source = 'user' ORDER BY created_at`);
  return rows.map(rowToTag);
}

export async function applyManualTag(itemId: string, tagName: string): Promise<void> {
  const tag = await createTag(tagName);
  const items = await q<{ sensitive: boolean }>(`SELECT sensitive FROM items WHERE id = $1`, [itemId]);
  if (!items[0]) throw new Error(`item not found: ${itemId}`);
  if (items[0].sensitive) throw new Error("cannot manually tag sensitive item until auth exists");

  await q(
    `INSERT INTO item_tags(item_id, tag, score, source) VALUES ($1,$2,1,'user-manual')
     ON CONFLICT (item_id, tag) DO UPDATE SET score = 1, source = 'user-manual'`,
    [itemId, tag.name],
  );
  await relearnUserTag(tag.name);
}

export async function removeManualTag(itemId: string, tagName: string): Promise<void> {
  const normalized = normalizeTagName(tagName);
  const rows = await q<{ name: string }>(`SELECT name FROM tags WHERE normalized_name = $1 AND source = 'user'`, [normalized]);
  if (!rows[0]) return;
  await q(`DELETE FROM item_tags WHERE item_id = $1 AND tag = $2 AND source = 'user-manual'`, [itemId, rows[0].name]);
  await relearnUserTag(rows[0].name);
}

export async function relearnUserTag(tagName: string): Promise<void> {
  const normalized = normalizeTagName(tagName);
  const tags = await q<any>(`SELECT * FROM tags WHERE normalized_name = $1 AND source = 'user'`, [normalized]);
  if (!tags[0]) throw new Error(`user tag not found: ${tagName}`);
  const tag = rowToTag(tags[0]);

  const examples = await q<{ item_id: string }>(
    `SELECT item_id FROM item_tags WHERE tag = $1 AND source = 'user-manual' ORDER BY created_at`,
    [tag.name],
  );
  const centers: number[][] = [];
  for (const { item_id } of examples) {
    const c = centroid(await chunkVectorsForItem(item_id));
    if (c) centers.push(c);
  }
  const learned = centroid(centers);
  const blended = learned ? blendVectors(tag.label_embedding, learned, 0.5) : null;
  await q(`UPDATE tags SET learned_embedding = $1::jsonb, updated_at = now() WHERE id = $2`, [
    blended ? JSON.stringify(blended) : null,
    tag.id,
  ]);
}
