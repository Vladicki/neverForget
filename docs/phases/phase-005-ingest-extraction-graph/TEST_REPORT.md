# Test Report: Ingest Extraction and Graph Retrieval

Status: PASS
Date: 2026-07-29

## Verification Commands

```sh
bunx --bun tsc -p server/tsconfig.json --noEmit
```

Result: exit 0.

```sh
bun test server
```

Result: 88 pass, 0 fail, 280 expect calls across 20 files.

```sh
bun run build
```

Result: Vite build succeeded.

## Coverage

Verified:

- deterministic junk cleanup
- useful link filtering
- extraction JSON validation and caps
- deterministic fallback extraction
- extraction chunk ordering before raw chunks
- sensitive item extraction fallback without graph facts
- graph entity normalization
- evidence chunk matching with quote preference
- evidence fallback to subject/object co-occurrence
- relationship evidence rejection when ungrounded
- graph chunk ranking
- label propagation communities
- graph migration table definitions
- graph retrieval non-sensitive boundary in SQL
- dense, keyword, and graph RRF fusion
- full existing server suite still passes
- frontend build still succeeds

## Notes

The dev database migration was applied with:

```sh
bun run migrate
```

It applied `server/migrations/007_graph.sql`.
