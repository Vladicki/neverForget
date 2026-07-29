CREATE TABLE IF NOT EXISTS graph_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_name TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(normalized_name, type)
);

CREATE TABLE IF NOT EXISTS graph_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_entity_id UUID NOT NULL REFERENCES graph_entities(id) ON DELETE CASCADE,
  predicate TEXT NOT NULL,
  object_entity_id UUID NOT NULL REFERENCES graph_entities(id) ON DELETE CASCADE,
  weight DOUBLE PRECISION NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(subject_entity_id, predicate, object_entity_id)
);

CREATE TABLE IF NOT EXISTS graph_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  relationship_id UUID NOT NULL REFERENCES graph_relationships(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  chunk_id UUID NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  quote TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(relationship_id, chunk_id, quote)
);

CREATE TABLE IF NOT EXISTS graph_communities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL,
  summary TEXT NOT NULL,
  source_chunk_ids UUID[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS graph_community_entities (
  community_id UUID NOT NULL REFERENCES graph_communities(id) ON DELETE CASCADE,
  entity_id UUID NOT NULL REFERENCES graph_entities(id) ON DELETE CASCADE,
  weight DOUBLE PRECISION NOT NULL DEFAULT 1,
  PRIMARY KEY (community_id, entity_id)
);

CREATE INDEX IF NOT EXISTS graph_entities_name_idx ON graph_entities(normalized_name);
CREATE INDEX IF NOT EXISTS graph_relationships_subject_idx ON graph_relationships(subject_entity_id);
CREATE INDEX IF NOT EXISTS graph_relationships_object_idx ON graph_relationships(object_entity_id);
CREATE INDEX IF NOT EXISTS graph_evidence_item_idx ON graph_evidence(item_id);
CREATE INDEX IF NOT EXISTS graph_evidence_chunk_idx ON graph_evidence(chunk_id);
