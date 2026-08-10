# Never Forget
<img width="2560" height="1600" alt="image" src="https://github.com/user-attachments/assets/c9a1fc01-a6f3-4f39-99af-894b52f96111" />

Never Forget is a local-first RAG system for saved personal knowledge. It ingests notes, Markdown files, videos, links, and export archives, chunks them into citation-ready units, embeds each chunk, stores vectors in Qdrant, and retrieves through hybrid dense, keyword, and graph search.

The product UI is thin. Most value lives in the backend pipeline:

1. normalize each source to `IngestItem`
2. scan private notes before embedding
3. chunk by content type
4. extract structured facts and enrichment chunks
5. embed with Gemini `gemini-embedding-001`
6. store metadata in Postgres, vectors in Qdrant, blobs in Garage/S3
7. retrieve through RRF-fused hybrid search
8. answer through an agent loop that can only cite retrieved chunks

## RAG architecture

```text
source connector or import JSON
        ↓
Connector.sync(input) → IngestItem
        ↓
notes-tier sensitivity scan
        ↓
toChunks(item)
        ↓
extractItem + enrichItem
        ↓
embed(chunk.text, taskType="RETRIEVAL_DOCUMENT")
        ↓
Postgres items/chunks        Qdrant vectors        Garage blobs
        ↓                    ↓                     ↓
metadata + FTS               dense KNN             original assets
        ↓                    ↓
        keyword arm          dense arm
              \             /
               RRF fusion + graph arm
                      ↓
              citation-ready SearchResult[]
                      ↓
              agent tools: search_memory, get_item
```

Core files:

| Path | Role |
| --- | --- |
| `server/src/ingest/ingest.ts` | Main ingest orchestration, dedupe, extraction, enrichment, embedding, vector upsert |
| `server/src/ingest/chunk.ts` | Transcript, Markdown, and text chunkers |
| `server/src/embed/gemini.ts` | Gemini embedding client, L2 normalization, retry, rate limit |
| `server/src/store/qdrant.ts` | Qdrant collection creation, vector upsert, payload indexes |
| `server/src/search/hybrid.ts` | Dense + keyword + graph retrieval, RRF fusion, sensitive boundary |
| `server/src/agent/tools.ts` | Model tools over retrieval, compact citation payloads |
| `server/src/connectors/` | Source adapters and import parsers |
| `server/src/routes/server.ts` | HTTP API, ingest SSE, search, item, agent, workspace routes |
| `server/src/graph/` | Entity/relationship graph storage and retrieval arm |

## Data model

Every connector produces an `IngestItem`:

```ts
type IngestItem = {
  kind: "video" | "image" | "text" | "link" | "markdown"
  connector?: string | null
  title: string
  source_url?: string | null
  sensitive?: boolean
  collection_id?: string | null
  metadata?: Record<string, unknown>
  transcript?: TranscriptCue[]
  markdown?: string
  text?: string
  leadChunks?: RawChunk[]
  preChunked?: RawChunk[]
  blob?: { bytes: Uint8Array; contentType: string }
}
```

The ingest path dedupes by stable content hash. If `source_url` exists, hash is based on `[kind, source_url]`, so repeated imports of same saved URL skip duplicate storage. Without `source_url`, hash falls back to title and content fields.

Stored records split by concern:

| Store | Content |
| --- | --- |
| Postgres `items` | canonical item metadata, connector, source URL, collection, sensitivity, content hash |
| Postgres `chunks` | chunk text, order, timestamps, anchors, FTS `tsv` |
| Qdrant `chunks` collection | one 1536-d vector per chunk plus filter payload |
| Garage/S3 | optional original blobs and media assets |

## Chunking

Chunking happens before embedding in `server/src/ingest/chunk.ts`.

| Input | Strategy | Provenance |
| --- | --- | --- |
| transcript/video | group cues into about 30-second windows | `t_start`, `t_end` |
| Markdown | split on headings | slugged heading `anchor` |
| plain text | split into about 180-word windows | paragraph-like `anchor` |
| link | use structured extraction/enrichment chunks instead of raw captured page text | extraction metadata |

`leadChunks` prepend metadata to the main content. YouTube uses this for title, description, chapters, music metadata, and other searchable context.

For notes-tier connectors, the pipeline can chunk first, run the sensitivity scanner, then pass surviving chunks back as `preChunked`. This prevents excluded private material from reaching embedding.

## Embeddings

Embedding implementation: `server/src/embed/gemini.ts`.

- Model: `gemini-embedding-001`
- Output dimensionality: `1536`
- Document task type: `RETRIEVAL_DOCUMENT`
- Query task type: `RETRIEVAL_QUERY`
- Distance: cosine in Qdrant
- Post-processing: L2 normalize returned vectors

Gemini request shape:

```ts
{
  model: "models/gemini-embedding-001",
  content: { parts: [{ text }] },
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
  outputDimensionality: 1536
}
```

Qdrant collection setup in `server/src/store/qdrant.ts`:

```ts
vectors: { size: 1536, distance: "Cosine" }
```

Payload indexes:

- `kind` keyword
- `connector` keyword
- `collection_id` keyword
- `sensitive` bool
- `created_at` integer epoch seconds

Each vector payload carries only retrieval filters and provenance IDs:

```ts
type ChunkPoint = {
  chunk_id: string
  item_id: string
  kind: string
  connector: string | null
  collection_id: string | null
  sensitive: boolean
  created_at: number
}
```

## Retrieval

Search implementation: `server/src/search/hybrid.ts`.

`search(query, filters)` runs three retrieval arms:

1. **Dense arm**
   - embeds query as `RETRIEVAL_QUERY`
   - searches Qdrant with cosine KNN
   - applies Qdrant payload filters

2. **Keyword arm**
   - uses Postgres full-text search with `plainto_tsquery('english', query)`
   - ranks with `ts_rank`
   - joins `items` to enforce sensitivity and facets

3. **Graph arm**
   - searches extracted entity/relationship evidence
   - returns grounded chunk IDs from the graph store

Results are fused with Reciprocal Rank Fusion:

```ts
score += 1 / (60 + rank + 1)
```

Final hydration loads chunk text and item provenance from Postgres. Hydration also re-enforces `i.sensitive = false`, so sensitive items cannot leak even if another arm returns their chunk IDs.

Search result shape is citation-ready:

```ts
type SearchResult = {
  chunk_id: string
  item_id: string
  title: string
  connector: string | null
  kind: string
  t_start: number | null
  t_end: number | null
  anchor: string | null
  text: string
  deeplink: string | null
  score: number
}
```

Deep links include video timestamps or Markdown anchors when present.

## Agentic RAG

The agent layer is a small tool loop over existing retrieval APIs. It does not have hidden memory and should not answer from model priors.

Tools exposed in `server/src/agent/tools.ts`:

| Tool | Purpose |
| --- | --- |
| `search_memory` | hybrid search over saved chunks, returns compact provenance-first results |
| `get_item` | fetches windowed item context when a hit needs surrounding transcript or blocks |

Tool outputs include only chunk text and provenance the model is allowed to cite. Citation validation strips fabricated chunk IDs that were not retrieved during the run.

Agent safety rule: answers cite retrieved chunk IDs only. If retrieval fails or evidence is missing, agent abstains instead of guessing.

## Sensitivity boundary

Notes-tier sources run `scanChunks(toChunks(item))` before `ingestItem`.

Notes-tier connectors:

- Obsidian/local Markdown
- Telegram Saved Messages export
- Google Keep import
- Apple Notes import
- quick capture notes

Scanner behavior:

| Result | Behavior |
| --- | --- |
| exclude-tier secret | chunk is dropped before embedding |
| review-tier PII | chunk is kept, item is marked `sensitive:true` |
| benign | chunk continues normally |

Excluded chunks never reach Gemini embeddings. Sensitive kept items skip graph extraction and auto-tagging and are filtered from public search/agent results.

## Connectors

Connectors are stateless. They receive input per request and yield `SyncEvent`s:

```ts
type SyncEvent =
  | { type: "status"; message: string }
  | { type: "item"; item: IngestItem }
```

Connector modes:

| Connector | Mode | Input | Notes-tier |
| --- | --- | --- | --- |
| Notion | live | integration token | no |
| Obsidian/local Markdown | live filesystem | server-local `.md` file or folder path | yes |
| YouTube | live fetch | video URL | no |
| Pinterest | live/import parser | API token + board IDs or pins JSON | no |
| Telegram Saved | import | Telegram Desktop JSON export | yes |
| Google Keep | import | Takeout notes JSON | yes |
| Apple Notes | import | exported text or notes array | yes |
| Instagram saved feed | import | Instagram data export JSON | no |
| TikTok saved/favorite feed | import | TikTok data export JSON | no |

Instagram and TikTok saved feeds are import-only. Their official public APIs do not expose saved/bookmarked feeds suitable for this app, so the UI must not present them as OAuth live connections.

### Local Markdown ingestion

Use the Obsidian connector for any `.md` file or folder, not only Obsidian vaults.

Folder:

```json
{ "connector": "obsidian", "input": { "path": "/home/vla/wiki" } }
```

Single file:

```json
{ "connector": "obsidian", "input": { "path": "/home/vla/wiki/raw/notion-export/code/VIM 101 1c3cf9016700809092b6f6abc6b5b5bc.md" } }
```

The server recursively walks folders, skips dot-directories, reads `.md` files, and emits `file://...` source URLs.

## API examples

### Ingest with SSE

```sh
curl -N http://localhost:8787/v1/ingest \
  -H 'content-type: application/json' \
  -d '{"connector":"obsidian","input":{"path":"/home/vla/wiki"}}'
```

SSE event types:

- `status`
- `item`
- `done`
- `error`

### Search

```sh
curl http://localhost:8787/v1/search \
  -H 'content-type: application/json' \
  -d '{"query":"spaced repetition","limit":8,"connector":"obsidian"}'
```

### Import Instagram export

```json
{
  "connector": "instagram",
  "input": {
    "saved_saved_media": [
      { "string_map_data": { "Link": { "href": "https://www.instagram.com/p/abc/" } } }
    ]
  }
}
```

### Import TikTok export

```json
{
  "connector": "tiktok",
  "input": {
    "Activity": {
      "FavoriteVideos": {
        "FavoriteVideoList": [
          { "Link": "https://www.tiktok.com/@user/video/123" }
        ]
      }
    }
  }
}
```

## Local development

Requirements:

- Bun 1.3+
- Docker or compatible container runtime
- `GEMINI_API_KEY`

Start dependencies:

```sh
docker compose -f dockerfile/docker-compose.yml up -d
```

Configure environment:

```sh
export GEMINI_API_KEY="..."
export POSTGRES_URL="postgres://postgres:devpassword@localhost:5433/app"
export QDRANT_URL="http://localhost:6333"
export QDRANT_API_KEY="devkey"
```

Bootstrap stores:

```sh
bun install
bun run bootstrap
```

Run API and UI:

```sh
bun run serve
bun run dev
```

Default local ports:

| Service | URL |
| --- | --- |
| Vite frontend | `http://localhost:5173` |
| Bun API server | `http://localhost:8787` |
| Postgres | `localhost:5433` |
| Qdrant | `http://localhost:6333` |
| Garage S3 | `http://localhost:3900` |

## Verification

```sh
bun run build
bun run test:server
```

Targeted connector and sensitivity tests:

```sh
bun test server/connectors.test.ts server/sensitivity.test.ts server/notes.test.ts
```

Full server tests require local Postgres and Qdrant on configured ports. If `bun run test:server` fails with `connect ECONNREFUSED 127.0.0.1:5433`, start the compose stack first.

## Troubleshooting

`missing env: GEMINI_API_KEY`
: Set `GEMINI_API_KEY` before bootstrap, server start, ingestion, or embedding tests.

`obsidian: path not found`
: The path must exist on the machine running `bun run serve`, not only in the browser environment.

Empty vector search
: Confirm Qdrant is running, run `bun run bootstrap`, then re-ingest items.

Keyword works but dense search fails
: Check Gemini key and outbound network. Hybrid search degrades to keyword plus graph when embedding fails.

Sensitive note appears missing
: Expected. Sensitive items are filtered from public search and agent tools.
