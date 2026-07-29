# ADR: Ingest Extraction and Graph Retrieval

## 1. Context and Goals

Never Forget currently indexes mostly raw chunks. Web pages fetched through `r.jina.ai` can contain navigation, footer, cookie, social, signup, and SEO noise. Search works, but raw chunks are weaker for item pages, auto-tagging, RAG, and cross-item discovery.

This phase adds ingest-time understanding. Each saved item gets a canonical structured extraction, extraction-derived chunks, and an evidence-backed graph layer. Search gains a third retrieval arm over the graph and fuses it with dense vector and keyword FTS results.

Goals:

- Produce useful human summaries at ingest time.
- Improve embedding and auto-tag signal by prepending clean semantic chunks.
- Store graph entities and relationships in Postgres.
- Require relationship evidence with `chunk_id + quote`.
- Add communities with label propagation and summaries.
- Preserve the sensitive-item boundary everywhere.
- Degrade safely when extraction, graph writes, or graph search fail.

## 2. System Architecture

Add three focused backend modules:

- `server/src/ingest/extraction.ts`: deterministic cleanup, LLM strict JSON extraction, validation, fallback, and extraction chunk construction.
- `server/src/graph/store.ts`: entity and relationship persistence, evidence matching, query graph traversal, and community rebuild helpers.
- `server/src/graph/community-cli.ts`: manual community rebuild command.

Ingest will change from raw chunking directly to:

```text
base chunks
→ clean/filter chunks
→ extract structured meaning
→ prepend extraction chunks
→ insert item + chunks
→ persist graph rows for non-sensitive items
→ embed chunks
→ auto-tag
```

Search will change from two arms to three arms:

```text
denseArm(query) + keywordArm(query) + graphArm(query) → RRF → hydrate chunks
```

The graph arm returns chunk IDs from evidence rows and community source chunks. It never returns free-floating facts.

## 3. Data Model and Flow

Extraction is stored in `items.metadata.extraction`.

Graph tables:

- `graph_entities`: canonical entities deduped by normalized name and type.
- `graph_relationships`: subject-predicate-object edges with weight.
- `graph_evidence`: relationship evidence linked to item and chunk.
- `graph_communities`: label-propagation clusters with summary and source chunk IDs.
- `graph_community_entities`: membership weights.

Entity names normalize with lowercasing, whitespace collapse, punctuation trimming, and URL-safe simplification. Relationship writes upsert entities first, then relationship, then evidence.

Evidence selection:

1. Prefer a chunk containing the relationship quote.
2. Else prefer a chunk containing both subject and object names.
3. Else skip the relationship, because every relationship needs evidence.

Sensitive flow:

- Sensitive items do not call the LLM extractor.
- Sensitive items do not write graph rows.
- Search graph retrieval joins `items` and requires `items.sensitive = false`, matching dense and keyword arms.

## 4. Technology Stack

Keep the existing stack:

- Bun runtime and tests.
- TypeScript modules.
- Postgres for relational and graph storage.
- Qdrant for chunk vectors.
- Gemini for embeddings and best-effort JSON extraction/summaries.
- Existing migration runner under `server/src/db/migrate.ts`.

No Neo4j, pgvector, background worker framework, or frontend framework is introduced in this phase.

## 5. Trade-offs and Alternatives

### Postgres graph instead of graph DB

Chosen because it fits current infrastructure and keeps deployment simple. Recursive SQL and TypeScript label propagation are enough for v1. Neo4j can be reconsidered if traversal queries become central and complex.

### Strict evidence instead of trusting extracted JSON

Chosen because graph memory should be debuggable and citeable. This means some relationships are skipped when no quote can be matched to a chunk. That is better than writing hallucinated or untraceable edges.

### Hybrid extraction instead of all-LLM or all-deterministic

Chosen because deterministic cleanup is cheap and stable, while LLM extraction provides summaries, relationships, audience, claims, and useful link classification. Fallback keeps ingest robust.

### Manual community rebuild first

Chosen because per-item graph writes should not block ingest on global clustering. A manual CLI is enough for v1 and can later be scheduled.

## 6. Non-Functional Requirements

- Reliability: LLM and graph failures must not fail item ingest.
- Safety: sensitive items must not leave the search layer or graph layer.
- Cost: long items use balanced caps: max 8 extraction windows, 50 entities, 80 relationships.
- Traceability: every relationship has `chunk_id + quote` evidence.
- Search quality: extraction chunks must precede filtered raw chunks.
- Maintainability: modules are small, tested at deterministic seams, and do not add speculative abstractions.

## Design Layer

No major UI surface is required for this phase. Existing item APIs already return `metadata`, so future item pages can render `metadata.extraction` without new backend shape changes.

If rendered later, the item page should show:

- what it is
- summary
- key points
- useful links
- entities and claims with confidence/status

The graph remains backend-only in v1. Search tool options do not need new user-facing controls. Graph retrieval is an automatic third arm.
