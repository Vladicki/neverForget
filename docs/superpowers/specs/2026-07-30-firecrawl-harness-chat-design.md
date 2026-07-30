# Firecrawl Harness Chat Design

Date: 2026-07-30
Status: Approved design, awaiting implementation plan

## Goal

Add a small floating chat surface to Never Forget's search page that can answer natural-language questions using saved memory and live web search. The chat should stream harness status, show relevant saved RAG items, show web results with links, and let the user import web content or save highlighted text into the database.

Example query:

> what was video about LinkedIn optimization i've seen last week

## Non-Goals

- Do not replace the existing search page or collection UI.
- Do not import web content automatically without a user action.
- Do not create a second storage pipeline. All imports must use the existing ingest path.
- Do not make plain web search depend on Tavily or another provider. Firecrawl is the provider for this feature.
- Do not refactor unrelated ingest or workspace code.

## Current State

Existing harness implementation:

- `server/src/harness/instruments.ts`
  - `read_memory`
  - `write_memory`
  - `web_search`
- `server/src/harness/runner.ts`
- `server/src/harness/route.ts`
- `server/src/harness/cli.ts`
- HTTP SSE route: `POST /v1/harness/run`
- CLI: `bun run harness -- "question or task"`

Current gap:

- `web_search` only fetches URLs through `fetchAsMarkdown`; plain queries return `web_search_unconfigured`.
- Harness does not expose `get_item`.
- Harness `tool_result` events do not include result payloads useful for UI rendering.
- Frontend has only the landing searchbar in `index.html` and `src/main.ts`; no floating chat UI exists.

## Recommended Approach

Extend the existing Never Forget harness rather than introducing Pi's `AgentTool` runtime inside this repo.

Reasons:

- Existing harness already handles Gemini tool declarations, tool execution, SSE streaming, and citation validation.
- The frontend can consume the existing `POST /v1/harness/run` SSE route.
- This keeps the change surgical and preserves existing tests.

The Firecrawl integration should be isolated behind a small server module so future provider changes do not touch harness loop logic.

## Backend Design

### Firecrawl Client

Add a server-side Firecrawl wrapper:

- `server/src/harness/firecrawl.ts`

Responsibilities:

- Read `FIRECRAWL_API_KEY` from `process.env`.
- Search plain queries with Firecrawl.
- Scrape specific URLs with Firecrawl.
- Normalize Firecrawl responses into compact Never Forget shapes.
- Return structured errors instead of throwing into the model loop.

Suggested normalized types:

```ts
export type WebSearchResult = {
  title: string;
  url: string;
  snippet: string | null;
  markdown?: string;
  provider: "firecrawl";
};

export type WebScrapeResult = {
  title: string;
  url: string;
  markdown: string;
  description?: string | null;
  provider: "firecrawl";
};
```

Default behavior: search returns snippets first. Full page content is fetched only when the model explicitly asks to scrape/open a URL or the user clicks **Import**. This keeps latency, credits, and context use low.

### Harness Instruments

Update `server/src/harness/instruments.ts`.

#### `web_search`

Keep existing public instrument name and input contract:

```ts
{
  query_or_url: string;
  limit?: number;
}
```

Behavior:

- If `query_or_url` is a URL:
  - scrape it with Firecrawl when `FIRECRAWL_API_KEY` is set.
  - if Firecrawl is not configured, preserve current URL fallback through `fetchAsMarkdown`.
  - return one web result with title, URL, blocked/metadata if available, and markdown preview.
- If `query_or_url` is not a URL:
  - search with Firecrawl when `FIRECRAWL_API_KEY` is set.
  - return up to `limit` compact results with title, URL, and snippet.
  - return `{ error: "web_search_unconfigured" }` if key is missing.

Output examples:

```ts
{
  results: [
    {
      title: "LinkedIn Profile Optimization Guide",
      url: "https://example.com/linkedin-profile",
      snippet: "Improve headline, featured section, proof points...",
      provider: "firecrawl"
    }
  ]
}
```

```ts
{
  results: [
    {
      title: "LinkedIn Profile Optimization Guide",
      url: "https://example.com/linkedin-profile",
      markdown: "# LinkedIn Profile Optimization Guide\n...",
      provider: "firecrawl"
    }
  ]
}
```

#### `get_item`

Add `get_item` to harness using existing `server/src/items/get.ts`.

Input:

```ts
{
  item_id: string;
  focus?: string[];
}
```

Behavior:

- Fetch full windowed saved item content.
- Add returned chunk ids to the citation allow-list.
- Return item detail in the same bounded style as agent tools.

Purpose:

- Let the harness open a saved video/note after `read_memory` finds a relevant chunk.
- Improve answers for questions like “what was video about LinkedIn optimization i've seen last week”.

#### `write_memory`

Keep existing behavior, but support imports from UI:

- Web imports pass `source_url` and scraped markdown/body.
- Highlighted selections pass body text without `source_url` unless selected from a web card with known URL.
- Store metadata under `metadata.harness` without overwriting caller metadata.

Suggested metadata additions:

```ts
metadata: {
  harness: {
    written_by: "harness",
    source: "web_import" | "selection",
    provider?: "firecrawl",
    imported_at: string
  }
}
```

### Result-Rich SSE Events

Update `HarnessEvent` so frontend can render cards without parsing LLM text.

Current:

```ts
{ type: "tool_result"; instrument: string; ok: boolean }
```

Proposed:

```ts
{
  type: "tool_result";
  instrument: string;
  ok: boolean;
  resultIds: string[];
  response: Record<string, unknown>;
}
```

The model still receives the tool response as before. The UI also receives it and extracts:

- memory result cards from `read_memory.response.results`
- web result cards from `web_search.response.results`
- imported item ids from `write_memory.response.item_id`

### Import Endpoint

Add a focused endpoint rather than forcing the UI to prompt the model to save.

Proposed:

```http
POST /v1/harness/import-web
Content-Type: application/json

{
  "url": "https://example.com/page",
  "title": "Optional title from search result",
  "snippet": "Optional snippet from search result"
}
```

Behavior:

1. Validate URL.
2. Scrape URL with Firecrawl if configured, otherwise fall back to `fetchAsMarkdown`.
3. Ingest as:
   - `kind: "link"`
   - `connector: "harness"`
   - `source_url: url`
   - `title: scraped title || supplied title || url`
   - `text: scraped markdown || snippet`
4. Return:

```ts
{
  item_id: string;
  chunks: number;
  skipped: boolean;
}
```

### Save Selection Endpoint

Add:

```http
POST /v1/harness/save-selection
Content-Type: application/json

{
  "title": "Optional title",
  "text": "Selected text",
  "source_url": "Optional source URL",
  "context": "harness_chat"
}
```

Behavior:

- Validate non-empty selected text.
- Ingest through `ingestItem` as:
  - `kind: source_url ? "link" : "text"`
  - `connector: "harness"`
  - `source_url` when present
  - `title: supplied title || first short line of selected text`
  - `text: selected text`
- Return item id, chunk count, and skipped state.

## Frontend Design

### Entry Point

Use the existing searchbar in `index.html`:

- Pressing `Enter` in `#q` opens the floating chat.
- `⌘K`/`Ctrl+K` keeps focusing the searchbar.
- Tag buttons still fill the searchbar.

### Floating Chat Panel

Implement in `src/main.ts` and `src/style.css` with small helper functions. Avoid introducing a frontend framework.

Panel behavior:

- Appears near the searchbar on submit.
- Can be closed with an `×` button or `Escape`.
- Shows the submitted query.
- Streams events from `POST /v1/harness/run`.
- Shows a compact status rail.
- Shows final answer when received.
- Keeps result cards grouped by source.

Suggested layout:

```text
┌──────────────────────────────────────────┐
│ ✳ ask memory                         ×   │
│ what was video about LinkedIn...          │
│                                          │
│ status                                   │
│ • reading memory · LinkedIn optimization │
│ • checking web · LinkedIn optimization   │
│                                          │
│ answer                                   │
│ ... [chunk-id citations]                 │
│                                          │
│ saved memory                             │
│ [title] [connector] [snippet]            │
│                                          │
│ web                                      │
│ [title] [snippet] [Open] [Import]        │
└──────────────────────────────────────────┘
```

### Web Result Import

Each web result card has:

- `Open` link to original URL.
- `Import` button.
- Loading state while importing.
- Success state: `Imported` with item id short hash or link if item route supports it.
- Error state with exact failure message.

### Highlight Save

When user selects text inside the chat panel:

- Show a small inline action near the selection: `Save selection`.
- On click, send selected text to `POST /v1/harness/save-selection`.
- Use source URL if selection comes from a web card.
- Use title from closest card or chat answer section.
- Show a compact success or error toast inside the panel.

Selection save should never happen automatically. User must click.

### Visual Direction

Follow the existing Never Forget design language:

- Reuse tokens from `src/style.css`:
  - `--bg-raised`
  - `--bg-sunken`
  - `--ink`
  - `--ink-dim`
  - `--line`
  - `--signal`
- Keep the panel rectangular, mono, and artifact-like.
- Signature detail: a thin “retrieval trace” rail using small dots and labels for `read_memory`, `web_search`, `get_item`, and `write_memory` events.
- Respect `prefers-reduced-motion`.

## Data Flow

Query flow:

1. User enters query in `#q` and presses `Enter`.
2. Frontend opens floating chat and posts to `POST /v1/harness/run`.
3. Server runs `runHarness`.
4. Model chooses instruments:
   - `read_memory` for saved items
   - `get_item` for full saved context
   - `web_search` for external results
5. SSE streams status, steps, result payloads, answer, and done.
6. Frontend renders answer plus memory/web cards.

Import flow:

1. User clicks `Import` on a web result.
2. Frontend posts to `POST /v1/harness/import-web`.
3. Server scrapes/fetches URL and calls `ingestItem`.
4. Frontend marks result imported.

Selection save flow:

1. User highlights text in the chat panel.
2. Frontend shows `Save selection`.
3. User clicks it.
4. Frontend posts to `POST /v1/harness/save-selection`.
5. Server calls `ingestItem`.
6. Frontend shows saved state.

## Error Handling

- Missing query: UI does not submit; server returns `400` for empty body.
- Missing `FIRECRAWL_API_KEY`:
  - plain web query returns `web_search_unconfigured`.
  - URL import can fall back to `fetchAsMarkdown`.
- Firecrawl failure:
  - return structured error from instrument or import endpoint.
  - UI shows exact message in the relevant web card or status area.
- SSE interruption:
  - UI shows `Connection interrupted` and keeps any partial results already received.
- Duplicate imports:
  - rely on existing `ingestItem` dedupe and show `skipped: true` as `Already imported`.
- Selection too short or empty:
  - frontend prevents submission when possible.
  - backend still validates and returns `400`.

## Consent and Safety

- Web content remains external until the user clicks `Import`.
- Highlighted text is saved only after the user clicks `Save selection`.
- Harness answer must not present unsaved web content as saved memory.
- Saved memory citations still use validated chunk ids from retrieved saved chunks.
- Web result links should open in a new tab with `rel="noopener noreferrer"`.

## Testing Plan

Use TDD.

Server tests:

- `web_search` plain query returns Firecrawl results when `FIRECRAWL_API_KEY` is set and fetch is stubbed.
- `web_search` plain query returns `web_search_unconfigured` when key is missing.
- `web_search` URL behavior preserves fallback when Firecrawl is missing.
- `get_item` harness instrument returns item chunks and updates citation allow-list.
- `tool_result` SSE event includes `response` and `resultIds`.
- `POST /v1/harness/import-web` ingests scraped URL content.
- `POST /v1/harness/save-selection` rejects empty text and ingests valid text.

Frontend checks:

- Build passes with `bun run build`.
- Searchbar submit opens panel and starts SSE request.
- Status events append to trace rail.
- `read_memory` results render saved memory cards.
- `web_search` results render web cards with `Open` and `Import` controls.
- Import success changes button state.
- Highlighting text shows `Save selection` and saves selected text.

## Success Criteria

- Query from the main searchbar opens a floating harness chat.
- Chat streams harness status and final RAG answer.
- Existing memory results relevant to the query are visible as cards.
- Firecrawl-backed web query results are visible as cards with links.
- A web card can be imported into the DB through normal ingest.
- Highlighted text from the chat panel can be saved into the DB by explicit click.
- Existing targeted harness tests still pass.
- Broader server tests and frontend build pass before completion.
