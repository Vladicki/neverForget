CREATE TABLE IF NOT EXISTS item_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'thumbnail', 'screenshot', 'frame')),
  storage_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  byte_size INTEGER,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS item_assets_item_kind_idx ON item_assets(item_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS item_assets_item_kind_storage_idx ON item_assets(item_id, kind, storage_key);
