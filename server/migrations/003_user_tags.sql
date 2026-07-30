-- User-created semantic tags: prioritized concepts that can learn from manual examples.
CREATE TABLE IF NOT EXISTS tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('system', 'user', 'discovered')),
  description TEXT,
  label_embedding JSONB NOT NULL,
  learned_embedding JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tags_source_idx ON tags(source);

ALTER TABLE item_tags ALTER COLUMN source SET DEFAULT 'system-auto';
ALTER TABLE item_tags DROP CONSTRAINT IF EXISTS item_tags_source_check;
ALTER TABLE item_tags ADD CONSTRAINT item_tags_source_check
  CHECK (source IN ('system-auto', 'user-auto', 'user-manual', 'embedding'));

-- Existing rows from the earlier auto-tagger used source='embedding'. Normalize them.
UPDATE item_tags SET source = 'system-auto' WHERE source = 'embedding';

ALTER TABLE item_tags DROP CONSTRAINT IF EXISTS item_tags_source_check;
ALTER TABLE item_tags ADD CONSTRAINT item_tags_source_check
  CHECK (source IN ('system-auto', 'user-auto', 'user-manual', 'discovered-auto'));
