# RAG Harness Instruments Design

Date: 2026-07-29
Status: Approved design, awaiting implementation plan

## Goal

Add a simple harness on top of the Never Forget RAG system so the user can operate on saved memory and external web content through a small set of instruments.

The harness should make the existing data more useful without creating a second storage or retrieval system.

## Non-Goals

- No new frontend UI in this phase.
- No autonomous long-running job runner.
- No new database schema unless tests reveal a minimal trace need.
- No direct manual tag assignment in `write_memory` unless existing ingest APIs already support it cleanly.
- No mandatory paid web search provider for v1.

## Architecture

Create a shared harness instrument layer that can be used by a new harness runner and, later, by other agent surfaces.

New modules:

- `server/src/harness/instruments.ts`
- `server/src/harness/runner.ts`
- `server/src/harness/route.ts`
- `server/src/harness/cli.ts`

Existing modules reused:

- `server/src/search/hybrid.ts` for memory retrieval
- `server/src/ingest/ingest.ts` for writes
- `server/src/ingest/fetch.ts` for URL fetches via `r.jina.ai`
- `server/src/llm/gemini.ts` for the harness loop
- `server/src/routes/server.ts` for HTTP route registration

## Instruments

### `read_memory`

Input:

```ts
{
  query: string;
  kind?: "video" | "image" | "text" | "link" | "markdown";
  connector?: "youtube" | "obsidian" | "telegram" | "chrome" | "instagram" | "notion";
  after?: string;
  before?: string;
  limit?: number;
}
```

Behavior:

- Calls existing hybrid `search()`.
- Applies the same allow-list behavior as the current agent tools.
- Returns compact chunk results with provenance.
- Adds returned `chunk_id` values to the harness citation allow-list.

Output:

```ts
{
  results: Array<{
    chunk_id: string;
    item_id: string;
    title: string;
    connector: string | null;
    kind: string;
    t_start: number | null;
    t_end: number | null;
    anchor: string | null;
    text: string;
    deeplink: string | null;
    score: number;
  }>;
}
```

### `write_memory`

Input:

```ts
{
  title: string;
  body: string;
  source_url?: string;
  collection_id?: string;
  metadata?: Record<string, unknown>;
}
```

Behavior:

- If `source_url` is present, ingests as `kind: "link"`.
- If `source_url` is absent, ingests as `kind: "text"`.
- Uses existing `ingestItem()` so extraction, chunks, embeddings, graph writes, and auto-tags happen normally.
- Stores harness metadata under `metadata.harness` without overwriting caller metadata.
- Returns item id, chunk count, and skipped state.

Output:

```ts
{
  item_id: string;
  chunks: number;
  skipped: boolean;
}
```

### `web_search`

Input:

```ts
{
  query_or_url: string;
  limit?: number;
}
```

Behavior:

- If `query_or_url` is a URL:
  - calls `fetchAsMarkdown()`
  - returns title, source URL, blocked flag, and markdown preview
- If `query_or_url` is not a URL:
  - v1 returns `{ error: "web_search_unconfigured" }`
  - future provider support can be added behind env config without changing the harness contract

Output for URL:

```ts
{
  results: Array<{
    title: string;
    url: string;
    blocked: boolean;
    markdown: string;
  }>;
}
```

Output for unconfigured query search:

```ts
{
  error: "web_search_unconfigured";
}
```

## Harness Runner

Add `runHarness(input, surface)` as an async generator.

Input:

```ts
{
  query: string;
}
```

Events:

```ts
type HarnessEvent =
  | { type: "status"; text: string }
  | { type: "step"; instrument: string; args: Record<string, unknown> }
  | { type: "tool_result"; instrument: string; ok: boolean }
  | { type: "answer"; answer: string; cited: string[]; invalid: string[] }
  | { type: "done"; ms: number; steps: number; model: string }
  | { type: "error"; message: string };
```

Loop behavior:

- Max 5 instrument steps.
- Uses a dedicated harness system prompt.
- Can search memory, write memory, and fetch URL content.
- Must cite saved memory chunks by raw `chunk_id` when making claims from memory.
- Must label unsaved web content as external web data, not saved memory.
- Never repeats identical instrument calls.
- Always emits `done` or `error`.

## API

Add:

```http
POST /v1/harness/run
Content-Type: application/json

{ "query": "...", "surface": "cli" }
```

Response is Server-Sent Events with `HarnessEvent` payloads.

## CLI

Add script:

```json
"harness": "bun server/src/harness/cli.ts"
```

Usage:

```sh
bun run harness -- "find my notes about raft and save a short summary"
```

The CLI prints status lines and final answer. It exits nonzero on harness error.

## Error Handling

- Instrument execution never throws to the model loop. It returns structured errors.
- Unknown instruments return `{ error: "unknown_instrument" }`.
- Missing required inputs return validation errors.
- Search/write/fetch failures return structured error details.
- Harness runner catches unexpected errors and emits `error`.

## Testing Plan

Use TDD.

Tests to add:

- instrument dispatch rejects unknown instruments
- `read_memory` calls search with allow-listed filters
- `write_memory` ingests a text note with harness metadata
- `write_memory` ingests a link when `source_url` is present
- `web_search` fetches URL input through `fetchAsMarkdown()`
- `web_search` returns `web_search_unconfigured` for plain query input
- harness route returns SSE and requires `query`
- CLI exits with error when no query argument is supplied

Verification commands:

```sh
bunx --bun tsc -p server/tsconfig.json --noEmit
bun test server
bun run build
```

## Trade-offs

### Shared instrument layer versus agent-only tools

Shared instruments add one small abstraction, but avoid duplicating read/write/web behavior across agent surfaces. This is the recommended choice because the user wants harnesses, not only one chat agent.

### URL-only web support in v1

A full search provider would require API config and result quality decisions. URL fetch covers the immediate web data use case through existing Jina fetch code. Query search returns a clear unconfigured error until a provider is chosen.

### Write through existing ingest

Using `ingestItem()` may be slower than inserting raw notes directly, but it preserves extraction, embeddings, graph memory, and auto-tags. That is the point of the harness.

## Acceptance Criteria

- User can call `/v1/harness/run` with a task.
- Harness can read saved memory through RAG search.
- Harness can write new text/link memories through ingest.
- Harness can fetch URL content as external web data.
- Saved-memory claims cite valid chunk IDs.
- Harness gracefully reports unconfigured query web search.
- Full server tests and build pass.
