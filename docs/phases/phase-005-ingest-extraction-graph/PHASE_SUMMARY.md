# Phase 005 Summary: Ingest Extraction and Graph Retrieval

Status: FINISHED
Finished: 2026-07-29

## Delivered

- Added ingest-time extraction pipeline:
  - deterministic junk cleanup
  - useful-link filtering
  - strict structured extraction validation
  - deterministic fallback extraction
  - extraction-derived chunks before raw chunks
- Stored canonical extraction at `items.metadata.extraction`.
- Added graph schema in Postgres:
  - `graph_entities`
  - `graph_relationships`
  - `graph_evidence`
  - `graph_communities`
  - `graph_community_entities`
- Added evidence-backed graph writes for non-sensitive items.
- Required relationship grounding through `chunk_id + quote` evidence.
- Added label-propagation community rebuild helpers and CLI:
  - `bun run graph:communities`
- Added graph retrieval arm:
  - entity/topic query terms
  - 1 to 2 hop relationship traversal
  - community source chunks
  - chunk ID output for normal hydration/citation
- Updated hybrid search fusion:
  - dense vector
  - keyword FTS
  - graph/entity retrieval
  - RRF fusion
- Preserved failure degradation:
  - extraction failure falls back during ingest
  - graph write failure does not fail ingest
  - graph search failure degrades to dense + keyword
- Preserved sensitive boundary:
  - sensitive items skip graph writes
  - graph retrieval enforces `items.sensitive = false`

## Verification

```sh
bunx --bun tsc -p server/tsconfig.json --noEmit
# exit 0

bun test server
# 88 pass, 0 fail, 280 expect calls

bun run build
# Vite build succeeded
```

## Review

Review artifact: `docs/phases/phase-005-ingest-extraction-graph/REVIEW.md`

Open Critical: 0
Open Major: 0

## Notes

The dev database migration was applied:

```sh
bun run migrate
# applied server/migrations/007_graph.sql
```

Existing full-suite tests include some module-level DB mocks. Graph DB behavior is covered through deterministic seams and migration/source checks to keep the full suite stable.
