# Ingest extraction and graph retrieval design

Date: 2026-07-29

## Goal

Improve saved website, text, link, and media-derived memory items by extracting structured meaning during ingest, removing junk, producing useful summaries, and building a graph retrieval arm for better recall and reasoning.

The system should answer these questions for each saved item:

- What is this page or item?
- What does it do or explain?
- What are the useful facts?
- Which links matter?
- Which entities and relationships should be searchable later?

## Current state

Current ingest flow:

```text
fetch r.jina markdown
→ clean markdown lightly
→ chunk
→ embed
→ auto-tag
```

Relevant files:

- `server/src/ingest/fetch.ts`: fetches URLs through `r.jina.ai` and lightly cleans markdown.
- `server/src/ingest/ingest.ts`: chunks, embeds, stores items and chunks, then auto-tags.
- `server/src/tags/tagger.ts`: embedding-based auto-tagging runs after chunks are embedded.
- `server/src/search/hybrid.ts`: dense vector + keyword FTS retrieval with RRF fusion.

## Proposed flow

New ingest flow:

```text
fetch r.jina markdown
→ deterministic junk cleanup
→ structured extraction
→ graph extraction
→ validate JSON
→ deterministic fallback if extraction fails
→ create clean summary, fact, and graph chunks
→ filter raw markdown chunks
→ embed
→ write item graph rows
→ auto-tag
```

Auto-tagging stays where it is today, after embedding. Because extraction chunks are prepended before raw chunks, auto-tagging sees stronger semantic signal.

## Structured extraction

Store extraction output in:

```text
items.metadata.extraction
```

Shape:

```ts
type ItemExtraction = {
  status: "ok" | "fallback" | "failed";
  confidence: number;
  content_type: string;
  audience: string | null;
  what_it_is: string;
  summary: string;
  key_points: string[];
  topics: string[];
  entities: Array<{
    name: string;
    type: string;
    description?: string;
  }>;
  claims: Array<{
    text: string;
    quote?: string;
  }>;
  useful_links: Array<{
    url: string;
    label: string;
    reason: string;
  }>;
};
```

Useful links should include only links likely useful for context, such as docs, source references, GitHub repositories, cited articles, product pages, and related resources. The extractor should drop generic navigation, social, footer, signup, cookie, and SEO links.

## Graph extraction

The graph extractor operates on normalized chunks from all current item kinds:

- web pages and links
- text and markdown
- video transcripts
- image summaries or metadata
- music metadata or lyrics when present

For short items, use one item-level LLM call. For long items, use chunk-window calls and merge the results. Deduplicate entities by normalized name and type. Deduplicate relationships by normalized subject, predicate, and object.

Default extraction caps:

```text
EXTRACT_MAX_CHUNK_CALLS=8
EXTRACT_MAX_ENTITIES=50
EXTRACT_MAX_RELATIONSHIPS=80
GRAPH_TRAVERSAL_HOPS=2
```

These should be config-driven later, but the first version can use constants.

## Graph data model

Use Postgres, not a separate graph database.

Tables:

```text
graph_entities
  id
  normalized_name
  name
  type
  description
  embedding
  created_at
  updated_at

graph_relationships
  id
  subject_entity_id
  predicate
  object_entity_id
  weight
  created_at
  updated_at

graph_evidence
  id
  relationship_id
  item_id
  chunk_id
  quote
  created_at

graph_communities
  id
  label
  summary
  source_chunk_ids
  created_at
  updated_at

graph_community_entities
  community_id
  entity_id
  weight
```

Every relationship must have evidence. Evidence granularity is:

```text
chunk_id + quote
```

Graph rows must never expose sensitive items. Sensitive items should be skipped by graph extraction, or graph retrieval must enforce the same sensitivity boundary as search. Prefer both.

## Communities and clusters

Community updates are hybrid:

- ingest writes item entities, relationships, and evidence immediately
- community rebuild runs manually, nightly, or in a background job
- retrieval uses the latest available communities

Community detection v1 uses label propagation over the entity relationship graph. It should cap very large clusters and weak edges to avoid one giant noisy community.

Each community gets an LLM-generated summary from top entities and relationship evidence. The summary stores source chunk IDs so it can be traced back to evidence.

## Search retrieval

Current search:

```text
dense vector + keyword FTS → RRF
```

New search:

```text
dense vector
+ keyword FTS
+ graphArm(query)
→ RRF/fusion
```

`graphArm(query)` should:

1. Extract or normalize query entities and topics.
2. Match graph entities by normalized name and embedding.
3. Traverse 1 to 2 hops over evidence-backed relationships.
4. Include matching community summaries.
5. Return chunk IDs from graph evidence.
6. Fuse results with dense and keyword arms using RRF.

The graph arm returns chunk IDs, not free-floating graph facts, so final answers can still cite normal chunks.

## Generated chunks

Before embedding, add extraction-derived chunks ahead of raw chunks:

1. Summary chunk: what it is, content type, audience, summary.
2. Key point chunks: key points and claims.
3. Graph chunks: entities and evidence-backed relationships.
4. Filtered raw chunks from cleaned markdown/text.

Raw chunks should pass junk filters before embedding. Drop obvious nav, cookie, footer, social, signup, and link-list noise.

## Fallback behavior

If LLM extraction fails or times out, ingest should continue.

Fallback behavior:

```text
deterministic fallback summary
+ raw cleaned markdown
+ extraction.status = "fallback"
```

The item should still be searchable and taggable. The UI can surface lower confidence later.

## Error handling

- LLM extraction failure should not fail ingest.
- Invalid JSON should trigger one repair attempt, then deterministic fallback.
- Graph write failure should not lose the item. Store the item and chunks, log the graph failure in metadata if practical.
- Search should degrade to dense + keyword if graph retrieval fails.

## Testing

Add tests for:

- deterministic junk cleanup
- extraction JSON validation
- fallback extraction
- extraction chunks prepended before raw chunks
- auto-tag still runs after extracted chunks are embedded
- graph table writes for entities, relationships, and evidence
- graph retrieval sensitivity boundary
- RRF fusion with dense, keyword, and graph arms
- graph arm degradation when graph query fails

## Non-goals for first implementation

- Neo4j or another graph database
- browser rendering of summaries
- perfect entity disambiguation
- full crawling of useful links
- silent write tools from the agent

## Acceptance criteria

- A saved website has `items.metadata.extraction` populated.
- Item previews/search favor summary and key facts over nav junk.
- Useful links exclude generic navigation and footer links.
- Non-sensitive items produce graph entities, relationships, and evidence.
- Relationships have `chunk_id + quote` evidence.
- Auto-tagging runs after extraction chunks are embedded.
- Search uses dense, keyword, and graph arms with RRF fusion.
- Search still works if extraction or graph retrieval fails.
