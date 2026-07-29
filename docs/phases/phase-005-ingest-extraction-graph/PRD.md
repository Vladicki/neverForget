# Phase 005 PRD: Ingest Extraction and Graph Retrieval

## Goal

Improve saved website, text, link, and media-derived memory items by extracting structured meaning during ingest, removing junk, producing useful summaries, and building a graph retrieval arm for better recall and reasoning.

## Requirements

- Keep the existing Bun, TypeScript, Postgres, Qdrant, Gemini, REST, and vanilla app stack.
- Run extraction at ingest time before chunk embedding and auto-tagging.
- Use a hybrid extractor: deterministic cleanup first, LLM strict JSON second, deterministic fallback on failure.
- Store canonical extraction output in `items.metadata.extraction`.
- Include these extraction fields: status, confidence, content_type, audience, what_it_is, summary, key_points, topics, entities, claims, useful_links.
- Keep only useful contextual links: docs, source references, GitHub repositories, cited articles, product pages, and related resources. Drop generic nav, social, footer, signup, cookie, and SEO links.
- Create summary, key point, claim, and graph chunks before raw filtered chunks so search and auto-tagging see stronger signal.
- Filter raw markdown/text chunks to reduce nav/footer/cookie/social/signup junk.
- Support all normalized item kinds: web/link, text, markdown, video transcripts, image summaries or metadata, music metadata or lyrics when present.
- For short items, use one item-level extraction call. For long items, use chunk-window calls and merge/dedupe results.
- Use balanced default caps: max 8 chunk extraction calls for long items, max 50 entities, max 80 relationships, max 2 graph traversal hops.
- Store graph data in Postgres, not a separate graph database.
- Every graph relationship must have evidence: `chunk_id + quote`.
- Skip sensitive items in graph extraction and enforce the same sensitivity boundary in graph retrieval.
- Add graph communities using label propagation over entity relationships.
- Rebuild communities through a manual/background command, while per-item graph writes happen during ingest.
- Generate higher-level LLM community summaries with source chunk IDs.
- Add `graphArm(query)` to search retrieval and fuse dense vector, keyword FTS, and graph results with RRF.
- Search must degrade to dense + keyword when graph retrieval fails.
- Ingest must continue when extraction fails and mark extraction status as fallback.

## Acceptance

- A saved website has `items.metadata.extraction` populated.
- Item previews/search favor summary and key facts over nav junk.
- Useful links exclude generic navigation and footer links.
- Non-sensitive items produce graph entities, relationships, and evidence rows.
- Relationships have `chunk_id + quote` evidence.
- Auto-tagging runs after extraction chunks are embedded.
- Search uses dense, keyword, and graph arms with RRF fusion.
- Search still works if extraction or graph retrieval fails.
- Tests cover cleanup, extraction validation, fallback, extraction chunk ordering, graph writes, graph retrieval sensitivity, and three-arm RRF fusion.
