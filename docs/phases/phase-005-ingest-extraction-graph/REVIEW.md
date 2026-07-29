---
status: APPROVED
critical: 0
warning: 0
info: 0
---

# Review: Ingest Extraction and Graph Retrieval

## Scope Reviewed

- `server/src/ingest/extraction.ts`
- `server/src/ingest/ingest.ts`
- `server/src/graph/store.ts`
- `server/src/graph/community-cli.ts`
- `server/src/search/hybrid.ts`
- `server/migrations/007_graph.sql`
- `package.json`
- new tests under `server/*graph*` and `server/*extraction*`

## Findings

No Critical findings.

No Major findings.

No Minor findings.

## Checks

- Sensitive items are skipped by graph writes and graph retrieval joins `items` with `i.sensitive = false`.
- Extraction failure falls back and does not fail ingest.
- Graph arm degrades inside search when graph retrieval fails.
- RRF accepts dense, keyword, and graph arms.
- Relationship evidence requires a matching chunk and quote.
- Communities are rebuilt out of ingest via a manual CLI.

## Verdict

Approved.
