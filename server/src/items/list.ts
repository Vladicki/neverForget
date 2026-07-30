import { assetUrl } from "../assets/urls.ts";
import { q } from "../db/pool.ts";

export type ItemAssetSummary = {
  id: string;
  kind: string;
  url: string;
  content_type: string;
  width: number | null;
  height: number | null;
};

type AssetRow = {
  id: string;
  kind: string;
  storage_key?: string;
  content_type: string;
  width: number | null;
  height: number | null;
};

export function summarizeAssets(rows: AssetRow[] | null | undefined): ItemAssetSummary[] {
  return (rows ?? []).map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    url: assetUrl(asset.id),
    content_type: asset.content_type,
    width: asset.width,
    height: asset.height,
  }));
}

export type ItemSummary = {
  id: string;
  kind: string;
  connector: string | null;
  title: string;
  source_url: string | null;
  created_at: string;
  metadata: Record<string, unknown>;
  preview: string | null;
  assets: ItemAssetSummary[];
};

type ItemSummaryRow = Omit<ItemSummary, "assets"> & { assets: AssetRow[] | null };

export async function listItems(limit = 100, collectionId?: string, unfiled = false): Promise<ItemSummary[]> {
  const requested = Number.isFinite(limit) ? limit : 100;
  const capped = Math.max(1, Math.min(200, Math.floor(requested)));
  const params: unknown[] = [capped];
  let membership = "";
  if (collectionId) {
    params.push(collectionId);
    membership = `AND EXISTS (
       SELECT 1 FROM collection_items ci
       WHERE ci.item_id = i.id AND ci.collection_id = $2
     )`;
  } else if (unfiled) {
    membership = `AND NOT EXISTS (
       SELECT 1 FROM collection_items ci
       WHERE ci.item_id = i.id
     )`;
  }
  const rows = await q<ItemSummaryRow>(
    `SELECT
       i.id,
       i.kind,
       i.connector,
       i.title,
       i.source_url,
       i.created_at,
       i.metadata,
       c.text AS preview,
       COALESCE(a.assets, '[]'::jsonb) AS assets
     FROM items i
     LEFT JOIN LATERAL (
       SELECT text FROM chunks c
       WHERE c.item_id = i.id
       ORDER BY ord
       LIMIT 1
     ) c ON true
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object(
         'id', ia.id,
         'kind', ia.kind,
         'content_type', ia.content_type,
         'width', ia.width,
         'height', ia.height
       ) ORDER BY ia.created_at) AS assets
       FROM item_assets ia
       WHERE ia.item_id = i.id
     ) a ON true
     WHERE i.sensitive = false
     ${membership}
     ORDER BY i.created_at DESC
     LIMIT $1`,
    params,
  );
  return rows.map((row) => ({ ...row, assets: summarizeAssets(row.assets) }));
}
