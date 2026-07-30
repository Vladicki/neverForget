import { q } from "../db/pool.ts";

export type CollectionSummary = {
  id: string;
  name: string;
  blurb: string;
  created_at: string;
  count: number;
};

// GET /v1/collections — cards with real membership counts (sensitive items excluded).
export async function listCollections(): Promise<CollectionSummary[]> {
  return q<CollectionSummary>(
    `SELECT
       c.id,
       c.name,
       c.blurb,
       c.created_at,
       COUNT(ci.item_id) FILTER (WHERE i.sensitive = false) AS count
     FROM collections c
     LEFT JOIN collection_items ci ON ci.collection_id = c.id
     LEFT JOIN items i ON i.id = ci.item_id
     GROUP BY c.id
     ORDER BY c.created_at DESC`,
  );
}

export async function createCollection(name: string, blurb = ""): Promise<CollectionSummary> {
  const rows = await q<{ id: string; name: string; blurb: string; created_at: string }>(
    `INSERT INTO collections(name, blurb) VALUES ($1, $2) RETURNING id, name, blurb, created_at`,
    [name, blurb],
  );
  return { ...rows[0], count: 0 };
}

// Manual assignment. Idempotent: re-adding an item is a no-op.
export async function addItems(collectionId: string, itemIds: string[], source = "manual"): Promise<number> {
  if (itemIds.length === 0) return 0;
  const rows = await q<{ item_id: string }>(
    `INSERT INTO collection_items(collection_id, item_id, source)
     SELECT $1, id, $3 FROM items WHERE id = ANY($2::uuid[])
     ON CONFLICT (collection_id, item_id) DO NOTHING
     RETURNING item_id`,
    [collectionId, itemIds, source],
  );
  return rows.length;
}

export async function removeItem(collectionId: string, itemId: string): Promise<void> {
  await q(`DELETE FROM collection_items WHERE collection_id = $1 AND item_id = $2`, [collectionId, itemId]);
}

// Auto assignment: pull every item carrying a tag above a score floor and add them.
export async function assignByTag(collectionId: string, tag: string, minScore = 0): Promise<number> {
  const rows = await q<{ item_id: string }>(
    `INSERT INTO collection_items(collection_id, item_id, source)
     SELECT $1, it.item_id, 'auto'
     FROM item_tags it
     WHERE it.tag = $2 AND it.score >= $3
     ON CONFLICT (collection_id, item_id) DO NOTHING
     RETURNING item_id`,
    [collectionId, tag, minScore],
  );
  return rows.length;
}
