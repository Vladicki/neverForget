-- Phase 001 schema: items, chunks, agent_traces
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL,
  connector TEXT,
  title TEXT NOT NULL,
  source_url TEXT,
  storage_key TEXT,
  content_hash TEXT NOT NULL,
  sensitive BOOLEAN NOT NULL DEFAULT false,
  collection_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS items_hash_uidx ON items(content_hash);

CREATE TABLE IF NOT EXISTS chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  ord INT NOT NULL,
  text TEXT NOT NULL,
  t_start DOUBLE PRECISION,
  t_end DOUBLE PRECISION,
  anchor TEXT,
  tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING GIN(tsv);
CREATE INDEX IF NOT EXISTS chunks_item_idx ON chunks(item_id);

CREATE TABLE IF NOT EXISTS agent_traces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  surface TEXT NOT NULL,
  query TEXT NOT NULL,
  steps JSONB NOT NULL,
  answer TEXT,
  cited_chunks UUID[],
  invalid_citations UUID[],
  tokens_in INT,
  tokens_out INT,
  ms_total INT,
  verdict TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
