import { q } from "../db/pool.ts";

export type AssetKind = "original" | "thumbnail" | "screenshot" | "frame";

export type ItemAsset = {
  id: string;
  item_id: string;
  kind: AssetKind;
  storage_key: string;
  content_type: string;
  width: number | null;
  height: number | null;
  byte_size: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type NewItemAsset = {
  item_id: string;
  kind: AssetKind;
  storage_key: string;
  content_type: string;
  width?: number | null;
  height?: number | null;
  byte_size?: number | null;
  metadata?: Record<string, unknown>;
};

export async function createItemAsset(asset: NewItemAsset): Promise<ItemAsset> {
  const rows = await q<ItemAsset>(
    `INSERT INTO item_assets(item_id, kind, storage_key, content_type, width, height, byte_size, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (item_id, kind, storage_key) DO UPDATE SET
       content_type = EXCLUDED.content_type,
       width = EXCLUDED.width,
       height = EXCLUDED.height,
       byte_size = EXCLUDED.byte_size,
       metadata = EXCLUDED.metadata
     RETURNING id, item_id, kind, storage_key, content_type, width, height, byte_size, metadata, created_at`,
    [
      asset.item_id,
      asset.kind,
      asset.storage_key,
      asset.content_type,
      asset.width ?? null,
      asset.height ?? null,
      asset.byte_size ?? null,
      asset.metadata ?? {},
    ],
  );
  return rows[0];
}

export async function listItemAssets(itemId: string): Promise<ItemAsset[]> {
  return q<ItemAsset>(
    `SELECT id, item_id, kind, storage_key, content_type, width, height, byte_size, metadata, created_at
     FROM item_assets WHERE item_id = $1 ORDER BY created_at`,
    [itemId],
  );
}

export async function findItemAsset(itemId: string, kind: string): Promise<ItemAsset | null> {
  const rows = await q<ItemAsset>(
    `SELECT id, item_id, kind, storage_key, content_type, width, height, byte_size, metadata, created_at
     FROM item_assets WHERE item_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1`,
    [itemId, kind],
  );
  return rows[0] ?? null;
}

export async function getAssetForPublicRead(assetId: string): Promise<ItemAsset | null> {
  const rows = await q<ItemAsset>(
    `SELECT ia.id, ia.item_id, ia.kind, ia.storage_key, ia.content_type, ia.width, ia.height, ia.byte_size, ia.metadata, ia.created_at
     FROM item_assets ia
     JOIN items i ON i.id = ia.item_id
     WHERE ia.id = $1 AND i.sensitive = false`,
    [assetId],
  );
  return rows[0] ?? null;
}
