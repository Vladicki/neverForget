-- Corpus-discovered semantic tags built from non-sensitive embedded data.
ALTER TABLE tags DROP CONSTRAINT IF EXISTS tags_source_check;
ALTER TABLE tags ADD CONSTRAINT tags_source_check CHECK (source IN ('system', 'user', 'discovered'));

ALTER TABLE item_tags DROP CONSTRAINT IF EXISTS item_tags_source_check;
ALTER TABLE item_tags ADD CONSTRAINT item_tags_source_check
  CHECK (source IN ('system-auto', 'user-auto', 'user-manual', 'discovered-auto'));
