-- Auto-tagging: embedding-derived topical tags per item, for future idea views.
CREATE TABLE IF NOT EXISTS item_tags (
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  score DOUBLE PRECISION NOT NULL,
  source TEXT NOT NULL DEFAULT 'embedding',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, tag)
);
CREATE INDEX IF NOT EXISTS item_tags_tag_idx ON item_tags(tag);
CREATE INDEX IF NOT EXISTS item_tags_item_idx ON item_tags(item_id);
