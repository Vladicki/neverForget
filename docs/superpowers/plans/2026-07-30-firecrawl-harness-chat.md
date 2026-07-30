# Firecrawl Harness Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a floating harness chat on the search page with saved-memory results, Firecrawl-backed web search, web import, and save-selected-text controls.

**Architecture:** Extend the existing Never Forget harness rather than adding Pi runtime abstractions. Add a focused Firecrawl REST client, enrich harness tool results for SSE consumers, add two explicit import endpoints, then mount a small framework-free chat panel from `src/main.ts`.

**Tech Stack:** Bun, TypeScript, Vite, existing Gemini harness loop, existing `ingestItem`, existing `getItem`, Firecrawl REST API via `fetch` and `FIRECRAWL_API_KEY`.

## Global Constraints

- Firecrawl is the only plain web search provider for this feature.
- Do not import web content automatically without user action.
- All saved web content and selected text must use the existing `ingestItem` path.
- Keep existing `POST /v1/harness/run` SSE route.
- Keep existing `web_search` input contract: `{ query_or_url: string; limit?: number }`.
- Plain web search returns `{ error: "web_search_unconfigured" }` when `FIRECRAWL_API_KEY` is missing.
- URL fetch can fall back to existing `fetchAsMarkdown` when Firecrawl is not configured.
- Do not modify existing user changes in `server/ingest-extraction-integration.test.ts` or `server/src/ingest/ingest.ts` except if a later human explicitly asks.
- Avoid new frontend framework dependencies.

---

## File Structure

Create:

- `server/src/harness/firecrawl.ts`
  - Owns Firecrawl REST calls and response normalization.
  - Exports `searchWeb`, `scrapeWeb`, `hasFirecrawlConfig`, `WebSearchResult`, and `WebScrapeResult`.

Modify:

- `server/src/harness/instruments.ts`
  - Adds `get_item` instrument.
  - Updates `web_search` to use Firecrawl for plain queries and URL scrapes.
  - Keeps `write_memory` behavior, with richer harness metadata.
- `server/src/harness/runner.ts`
  - Adds `resultIds` and `response` to `tool_result` events.
- `server/src/harness/route.ts`
  - Keeps `handleHarnessRun`.
  - Adds `handleHarnessImportWeb` and `handleHarnessSaveSelection`.
- `server/src/routes/server.ts`
  - Registers `POST /v1/harness/import-web`.
  - Registers `POST /v1/harness/save-selection`.
- `src/main.ts`
  - Adds floating chat state, SSE parser, import action, and selection save action.
- `src/style.css`
  - Adds chat panel, trace rail, memory/web cards, import state, and selection action styles.

Test:

- `server/harness-firecrawl.test.ts`
- `server/harness-instruments.test.ts`
- `server/harness-runner.test.ts`
- `server/harness-route-cli.test.ts`

---

### Task 1: Firecrawl REST client

**Files:**
- Create: `server/src/harness/firecrawl.ts`
- Test: `server/harness-firecrawl.test.ts`

**Interfaces:**
- Consumes: `process.env.FIRECRAWL_API_KEY`, global `fetch`.
- Produces:
  - `type WebSearchResult = { title: string; url: string; snippet: string | null; markdown?: string; provider: "firecrawl" }`
  - `type WebScrapeResult = { title: string; url: string; markdown: string; description: string | null; provider: "firecrawl" }`
  - `function hasFirecrawlConfig(): boolean`
  - `async function searchWeb(query: string, limit?: number): Promise<WebSearchResult[]>`
  - `async function scrapeWeb(url: string): Promise<WebScrapeResult>`

- [ ] **Step 1: Write failing Firecrawl client tests**

Create `server/harness-firecrawl.test.ts`:

```ts
import { afterEach, expect, mock, test } from "bun:test";

const originalKey = process.env.FIRECRAWL_API_KEY;
const originalFetch = globalThis.fetch;

afterEach(() => {
  process.env.FIRECRAWL_API_KEY = originalKey;
  globalThis.fetch = originalFetch;
});

test("hasFirecrawlConfig is false when FIRECRAWL_API_KEY is missing", async () => {
  delete process.env.FIRECRAWL_API_KEY;
  const { hasFirecrawlConfig } = await import("./src/harness/firecrawl.ts");

  expect(hasFirecrawlConfig()).toBe(false);
});

test("searchWeb posts a compact query search to Firecrawl", async () => {
  process.env.FIRECRAWL_API_KEY = "fc-test";
  const fetchMock = mock(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(String(_url)).toBe("https://api.firecrawl.dev/v1/search");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer fc-test");
    expect(JSON.parse(String(init?.body))).toEqual({ query: "linkedin optimization", limit: 2 });
    return new Response(
      JSON.stringify({
        success: true,
        data: [
          {
            title: "LinkedIn Profile Optimization",
            url: "https://example.com/linkedin",
            description: "Improve headline and proof points",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  });
  globalThis.fetch = fetchMock as any;

  const { searchWeb } = await import("./src/harness/firecrawl.ts");
  const results = await searchWeb("linkedin optimization", 2);

  expect(results).toEqual([
    {
      title: "LinkedIn Profile Optimization",
      url: "https://example.com/linkedin",
      snippet: "Improve headline and proof points",
      provider: "firecrawl",
    },
  ]);
});

test("scrapeWeb normalizes Firecrawl markdown and metadata", async () => {
  process.env.FIRECRAWL_API_KEY = "fc-test";
  globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(String(_url)).toBe("https://api.firecrawl.dev/v1/scrape");
    expect(JSON.parse(String(init?.body))).toEqual({
      url: "https://example.com/page",
      formats: ["markdown"],
      onlyMainContent: true,
    });
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          markdown: "# Page\nUseful content",
          metadata: {
            title: "Page title",
            description: "Page description",
            sourceURL: "https://example.com/page",
          },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as any;

  const { scrapeWeb } = await import("./src/harness/firecrawl.ts");
  const page = await scrapeWeb("https://example.com/page");

  expect(page).toEqual({
    title: "Page title",
    url: "https://example.com/page",
    markdown: "# Page\nUseful content",
    description: "Page description",
    provider: "firecrawl",
  });
});

test("searchWeb throws a clear error on Firecrawl failure", async () => {
  process.env.FIRECRAWL_API_KEY = "fc-test";
  globalThis.fetch = mock(async () => new Response("bad key", { status: 401 })) as any;

  const { searchWeb } = await import("./src/harness/firecrawl.ts");

  await expect(searchWeb("raft", 3)).rejects.toThrow("firecrawl search 401: bad key");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
bun test server/harness-firecrawl.test.ts
```

Expected: FAIL because `server/src/harness/firecrawl.ts` does not exist.

- [ ] **Step 3: Implement minimal Firecrawl client**

Create `server/src/harness/firecrawl.ts`:

```ts
const FIRECRAWL_API = "https://api.firecrawl.dev/v1";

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
  description: string | null;
  provider: "firecrawl";
};

export function hasFirecrawlConfig(): boolean {
  return !!process.env.FIRECRAWL_API_KEY?.trim();
}

export async function searchWeb(query: string, limit = 5): Promise<WebSearchResult[]> {
  const apiKey = requireApiKey();
  const capped = Math.max(1, Math.min(10, Math.floor(Number.isFinite(limit) ? limit : 5)));
  const data = await postFirecrawl("/search", apiKey, { query, limit: capped }, "search");
  const rows = Array.isArray(data.data) ? data.data : [];
  return rows.map((row: any) => ({
    title: String(row.title ?? row.url ?? "Untitled"),
    url: String(row.url ?? row.sourceURL ?? ""),
    snippet: typeof row.description === "string" ? row.description : typeof row.content === "string" ? row.content : null,
    ...(typeof row.markdown === "string" ? { markdown: row.markdown.slice(0, 12_000) } : {}),
    provider: "firecrawl" as const,
  })).filter((row: WebSearchResult) => row.url);
}

export async function scrapeWeb(url: string): Promise<WebScrapeResult> {
  const apiKey = requireApiKey();
  const data = await postFirecrawl(
    "/scrape",
    apiKey,
    { url, formats: ["markdown"], onlyMainContent: true },
    "scrape",
  );
  const page = data.data ?? {};
  const meta = page.metadata ?? {};
  const normalizedUrl = String(meta.sourceURL ?? meta.url ?? url);
  return {
    title: String(meta.title ?? page.title ?? normalizedUrl),
    url: normalizedUrl,
    markdown: String(page.markdown ?? "").slice(0, 12_000),
    description: typeof meta.description === "string" ? meta.description : null,
    provider: "firecrawl",
  };
}

async function postFirecrawl(path: string, apiKey: string, body: Record<string, unknown>, label: string): Promise<any> {
  const res = await fetch(`${FIRECRAWL_API}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`firecrawl ${label} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  }

  const data = await res.json();
  if (data?.success === false) {
    throw new Error(`firecrawl ${label} failed: ${String(data.error ?? "unknown error")}`);
  }
  return data;
}

function requireApiKey(): string {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY missing");
  return apiKey;
}
```

Note: Header key casing in tests may need to check lower-case `authorization` because Fetch normalizes headers when a `Headers` object is used. Keep implementation headers as plain object to match existing test.

- [ ] **Step 4: Run test to verify it passes**

Run:

```bash
bun test server/harness-firecrawl.test.ts
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add server/harness-firecrawl.test.ts server/src/harness/firecrawl.ts
git commit -m "feat: add firecrawl harness client"
```

---

### Task 2: Harness instruments for Firecrawl query search and `get_item`

**Files:**
- Modify: `server/src/harness/instruments.ts`
- Test: `server/harness-instruments.test.ts`

**Interfaces:**
- Consumes from Task 1:
  - `hasFirecrawlConfig(): boolean`
  - `searchWeb(query: string, limit?: number): Promise<WebSearchResult[]>`
  - `scrapeWeb(url: string): Promise<WebScrapeResult>`
- Consumes existing:
  - `getItem(id: string, focusChunks?: string[])`
  - `fetchAsMarkdown(url: string)`
- Produces:
  - Harness tool decl named `get_item`.
  - `execHarnessInstrument("get_item", args, retrievedIds)`.
  - `web_search` returns Firecrawl query results when configured.

- [ ] **Step 1: Update failing instrument tests**

Edit `server/harness-instruments.test.ts`.

Add mocks near existing mocks:

```ts
const getItemMock = mock(async () => ({
  id: "item-1",
  kind: "video",
  connector: "youtube",
  title: "LinkedIn optimization video",
  source_url: "https://youtube.com/watch?v=1",
  created_at: "2026-07-24T00:00:00Z",
  metadata: {},
  tags: [],
  assets: [],
  chunks: [
    {
      chunk_id: "22222222-2222-2222-2222-222222222222",
      ord: 0,
      text: "Optimize your LinkedIn headline for outcomes.",
      t_start: 12,
      t_end: 40,
      anchor: null,
    },
  ],
  windowed: false,
}));
const hasFirecrawlConfigMock = mock(() => false);
const searchWebMock = mock(async () => [
  {
    title: "LinkedIn optimization guide",
    url: "https://example.com/linkedin",
    snippet: "Improve headline, about section, and proof.",
    provider: "firecrawl" as const,
  },
]);
const scrapeWebMock = mock(async () => ({
  title: "Example firecrawl",
  url: "https://example.com",
  markdown: "# Example firecrawl\nUseful page",
  description: "Useful page",
  provider: "firecrawl" as const,
}));
```

Add mock modules near existing `mock.module` calls:

```ts
mock.module("./src/items/get.ts", () => ({ getItem: getItemMock }));
mock.module("./src/harness/firecrawl.ts", () => ({
  hasFirecrawlConfig: hasFirecrawlConfigMock,
  searchWeb: searchWebMock,
  scrapeWeb: scrapeWebMock,
}));
```

Add cleanup to `afterEach`:

```ts
getItemMock.mockClear();
hasFirecrawlConfigMock.mockClear();
searchWebMock.mockClear();
scrapeWebMock.mockClear();
hasFirecrawlConfigMock.mockImplementation(() => false);
```

Replace existing query unconfigured test with:

```ts
test("web_search returns unconfigured for query inputs when Firecrawl is missing", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "best raft articles" }, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("web_search_unconfigured");
  expect(searchWebMock).not.toHaveBeenCalled();
});
```

Add tests:

```ts
test("web_search returns Firecrawl query results when configured", async () => {
  hasFirecrawlConfigMock.mockImplementation(() => true);
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "linkedin optimization", limit: 2 }, new Set());

  expect(result.ok).toBe(true);
  expect(searchWebMock).toHaveBeenCalledWith("linkedin optimization", 2);
  expect((result.response.results as any[])[0]).toMatchObject({
    title: "LinkedIn optimization guide",
    url: "https://example.com/linkedin",
    provider: "firecrawl",
  });
});

test("web_search scrapes URL inputs through Firecrawl when configured", async () => {
  hasFirecrawlConfigMock.mockImplementation(() => true);
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "https://example.com" }, new Set());

  expect(result.ok).toBe(true);
  expect(scrapeWebMock).toHaveBeenCalledWith("https://example.com");
  expect(fetchMock).not.toHaveBeenCalled();
  expect((result.response.results as any[])[0].markdown).toContain("Example firecrawl");
});

test("get_item reads a saved item and tracks returned chunk ids", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const retrieved = new Set<string>();

  const result = await execHarnessInstrument("get_item", { item_id: "item-1", focus: ["chunk-a"] }, retrieved);

  expect(result.ok).toBe(true);
  expect(getItemMock).toHaveBeenCalledWith("item-1", ["chunk-a"]);
  expect(retrieved.has("22222222-2222-2222-2222-222222222222")).toBe(true);
  expect((result.response.item as any).title).toBe("LinkedIn optimization video");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
bun test server/harness-instruments.test.ts
```

Expected: FAIL because `web_search` does not call Firecrawl and `get_item` is unknown.

- [ ] **Step 3: Implement minimal instrument changes**

Edit `server/src/harness/instruments.ts` imports:

```ts
import { search } from "../search/hybrid.ts";
import { ingestItem } from "../ingest/ingest.ts";
import { fetchAsMarkdown } from "../ingest/fetch.ts";
import { getItem } from "../items/get.ts";
import type { FunctionDecl } from "../llm/gemini.ts";
import type { SearchResult } from "../search/types.ts";
import { hasFirecrawlConfig, scrapeWeb, searchWeb } from "./firecrawl.ts";
```

Add `get_item` tool declaration after `read_memory`:

```ts
  {
    name: "get_item",
    description: "Fetch a full windowed saved item by item_id when read_memory hits need surrounding context.",
    parameters: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        focus: { type: "array", items: { type: "string" } },
      },
      required: ["item_id"],
    },
  },
```

Update dispatch:

```ts
    if (name === "read_memory") return await readMemory(args, retrievedIds);
    if (name === "get_item") return await getSavedItem(args, retrievedIds);
    if (name === "write_memory") return await writeMemory(args);
    if (name === "web_search") return await webSearch(args);
```

Add helper before `writeMemory`:

```ts
async function getSavedItem(args: Record<string, any>, retrievedIds: Set<string>): Promise<HarnessInstrumentExec> {
  const itemId = String(args.item_id ?? "").trim();
  if (!itemId) return { ok: false, name: "get_item", resultIds: [], response: { error: "item_id_required" } };

  const focus = Array.isArray(args.focus) ? args.focus.map(String) : [];
  const item = await getItem(itemId, focus);
  if (!item) return { ok: true, name: "get_item", resultIds: [], response: { error: "item not found or private" } };

  item.chunks.forEach((chunk) => retrievedIds.add(chunk.chunk_id));
  return {
    ok: true,
    name: "get_item",
    resultIds: item.chunks.map((chunk) => chunk.chunk_id),
    response: { item },
  };
}
```

Replace `webSearch` with:

```ts
async function webSearch(args: Record<string, any>): Promise<HarnessInstrumentExec> {
  const input = String(args.query_or_url ?? "").trim();
  if (!input) return { ok: false, name: "web_search", resultIds: [], response: { error: "query_or_url_required" } };

  if (!isUrl(input)) {
    if (!hasFirecrawlConfig()) {
      return { ok: false, name: "web_search", resultIds: [], response: { error: "web_search_unconfigured" } };
    }
    const limit = Number.isFinite(Number(args.limit)) ? Number(args.limit) : 5;
    return { ok: true, name: "web_search", resultIds: [], response: { results: await searchWeb(input, limit) } };
  }

  if (hasFirecrawlConfig()) {
    const page = await scrapeWeb(input);
    return { ok: true, name: "web_search", resultIds: [], response: { results: [page] } };
  }

  const page = await fetchAsMarkdown(input);
  return {
    ok: true,
    name: "web_search",
    resultIds: [],
    response: {
      results: [
        {
          title: page.title,
          url: page.sourceUrl,
          blocked: page.blocked,
          markdown: page.markdown.slice(0, 12_000),
        },
      ],
    },
  };
}
```

Update `writeMemory` metadata line to preserve old test unless changed by test:

```ts
metadata: { ...metadata, harness: { written_by: "harness", ...(isRecord(metadata.harness) ? metadata.harness : {}) } },
```

If existing metadata test expects exact `{ written_by: "harness" }`, keep old metadata line in this task and add richer metadata in Task 4 endpoint only.

- [ ] **Step 4: Run test to verify it passes**

Run:

```bash
bun test server/harness-instruments.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/harness-instruments.test.ts server/src/harness/instruments.ts
git commit -m "feat: extend harness instruments"
```

---

### Task 3: Result-rich harness SSE events

**Files:**
- Modify: `server/src/harness/runner.ts`
- Test: `server/harness-runner.test.ts`, `server/harness-route-cli.test.ts`

**Interfaces:**
- Consumes: `execHarnessInstrument` result `{ ok, name, resultIds, response }`.
- Produces: `HarnessEvent` variant `{ type: "tool_result"; instrument: string; ok: boolean; resultIds: string[]; response: Record<string, unknown> }`.

- [ ] **Step 1: Write failing runner assertion**

Edit `server/harness-runner.test.ts` first test. Replace:

```ts
expect(events.some((e: any) => e.type === "tool_result" && e.ok === true)).toBe(true);
```

with:

```ts
const toolResult = events.find((e: any) => e.type === "tool_result") as any;
expect(toolResult).toMatchObject({
  type: "tool_result",
  instrument: "read_memory",
  ok: true,
  resultIds: ["11111111-1111-1111-1111-111111111111"],
});
expect(toolResult.response.results[0].text).toBe("Raft uses leader election.");
```

Edit `server/harness-route-cli.test.ts` fake generator to include response payload:

```ts
async function* fakeRunHarness() {
  yield { type: "status", text: "starting" };
  yield {
    type: "tool_result",
    instrument: "read_memory",
    ok: true,
    resultIds: ["11111111-1111-1111-1111-111111111111"],
    response: { results: [{ title: "Raft notes" }] },
  };
  yield { type: "answer", answer: "done", cited: [], invalid: [] };
  yield { type: "done", ms: 1, steps: 0, model: "test" };
}
```

Add an assertion to the SSE test:

```ts
expect(text).toContain('"instrument":"read_memory"');
expect(text).toContain('"title":"Raft notes"');
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```bash
bun test server/harness-runner.test.ts server/harness-route-cli.test.ts
```

Expected: `server/harness-runner.test.ts` FAIL because `tool_result` lacks `resultIds` and `response`.

- [ ] **Step 3: Implement enriched event**

Edit `server/src/harness/runner.ts` `HarnessEvent` type:

```ts
  | { type: "tool_result"; instrument: string; ok: boolean; resultIds: string[]; response: Record<string, unknown> }
```

Replace event yield:

```ts
yield { type: "tool_result", instrument: call.name, ok: result.ok };
```

with:

```ts
yield { type: "tool_result", instrument: call.name, ok: result.ok, resultIds: result.resultIds, response: result.response };
```

Update `statusLine` for `get_item`:

```ts
  if (name === "get_item") return `reading item · ${String((args as any).item_id ?? "").slice(0, 8)}`;
```

- [ ] **Step 4: Run tests to verify pass**

Run:

```bash
bun test server/harness-runner.test.ts server/harness-route-cli.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/harness-runner.test.ts server/harness-route-cli.test.ts server/src/harness/runner.ts
git commit -m "feat: stream harness tool results"
```

---

### Task 4: Explicit import and save-selection endpoints

**Files:**
- Modify: `server/src/harness/route.ts`
- Modify: `server/src/routes/server.ts`
- Test: `server/harness-route-cli.test.ts`

**Interfaces:**
- Consumes from Task 1: `hasFirecrawlConfig`, `scrapeWeb`.
- Consumes existing: `fetchAsMarkdown`, `ingestItem`.
- Produces:
  - `handleHarnessImportWeb(req: Request): Promise<Response>`
  - `handleHarnessSaveSelection(req: Request): Promise<Response>`
  - `POST /v1/harness/import-web`
  - `POST /v1/harness/save-selection`

- [ ] **Step 1: Write failing route handler tests**

Edit `server/harness-route-cli.test.ts`.

Add mocks after existing `mock.module("./src/harness/runner.ts", ...)`:

```ts
const ingestMock = mock(async () => ({ itemId: "item-imported", chunks: 3, skipped: false }));
const hasFirecrawlConfigMock = mock(() => true);
const scrapeWebMock = mock(async () => ({
  title: "Imported page",
  url: "https://example.com/page",
  markdown: "# Imported page\nUseful imported content",
  description: "Useful imported content",
  provider: "firecrawl" as const,
}));
const fetchAsMarkdownMock = mock(async () => ({
  title: "Fallback page",
  sourceUrl: "https://example.com/page",
  markdown: "# Fallback page\nFallback content",
  blocked: false,
}));

mock.module("./src/ingest/ingest.ts", () => ({ ingestItem: ingestMock }));
mock.module("./src/harness/firecrawl.ts", () => ({
  hasFirecrawlConfig: hasFirecrawlConfigMock,
  scrapeWeb: scrapeWebMock,
}));
mock.module("./src/ingest/fetch.ts", () => ({ fetchAsMarkdown: fetchAsMarkdownMock }));
```

Add tests:

```ts
test("handleHarnessImportWeb validates URL", async () => {
  const { handleHarnessImportWeb } = await import("./src/harness/route.ts");

  const res = await handleHarnessImportWeb(
    new Request("http://local/v1/harness/import-web", { method: "POST", body: JSON.stringify({ url: "not a url" }) }),
  );

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "valid url required" });
});

test("handleHarnessImportWeb scrapes and ingests URL", async () => {
  const { handleHarnessImportWeb } = await import("./src/harness/route.ts");

  const res = await handleHarnessImportWeb(
    new Request("http://local/v1/harness/import-web", {
      method: "POST",
      body: JSON.stringify({ url: "https://example.com/page", title: "Search title", snippet: "Search snippet" }),
    }),
  );

  expect(res.status).toBe(200);
  expect(ingestMock).toHaveBeenCalledWith({
    kind: "link",
    connector: "harness",
    title: "Imported page",
    text: "# Imported page\nUseful imported content",
    source_url: "https://example.com/page",
    metadata: {
      harness: {
        written_by: "harness",
        source: "web_import",
        provider: "firecrawl",
      },
    },
  });
  expect(await res.json()).toEqual({ item_id: "item-imported", chunks: 3, skipped: false });
});

test("handleHarnessSaveSelection rejects empty text", async () => {
  const { handleHarnessSaveSelection } = await import("./src/harness/route.ts");

  const res = await handleHarnessSaveSelection(
    new Request("http://local/v1/harness/save-selection", { method: "POST", body: JSON.stringify({ text: "   " }) }),
  );

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "text required" });
});

test("handleHarnessSaveSelection ingests selected text", async () => {
  const { handleHarnessSaveSelection } = await import("./src/harness/route.ts");

  const res = await handleHarnessSaveSelection(
    new Request("http://local/v1/harness/save-selection", {
      method: "POST",
      body: JSON.stringify({
        title: "Selected passage",
        text: "Optimize your LinkedIn headline for the buyer outcome.",
        source_url: "https://example.com/page",
      }),
    }),
  );

  expect(res.status).toBe(200);
  expect(ingestMock).toHaveBeenCalledWith({
    kind: "link",
    connector: "harness",
    title: "Selected passage",
    text: "Optimize your LinkedIn headline for the buyer outcome.",
    source_url: "https://example.com/page",
    metadata: {
      harness: {
        written_by: "harness",
        source: "selection",
      },
    },
  });
  expect(await res.json()).toEqual({ item_id: "item-imported", chunks: 3, skipped: false });
});
```

If `afterEach` is added to this file, clear the new mocks there:

```ts
ingestMock.mockClear();
hasFirecrawlConfigMock.mockClear();
scrapeWebMock.mockClear();
fetchAsMarkdownMock.mockClear();
hasFirecrawlConfigMock.mockImplementation(() => true);
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```bash
bun test server/harness-route-cli.test.ts
```

Expected: FAIL because new handlers are not exported.

- [ ] **Step 3: Implement route handlers**

Edit `server/src/harness/route.ts` imports:

```ts
import { ingestItem } from "../ingest/ingest.ts";
import { fetchAsMarkdown } from "../ingest/fetch.ts";
import { hasFirecrawlConfig, scrapeWeb } from "./firecrawl.ts";
import { runHarness } from "./runner.ts";
```

Add helper:

```ts
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function isHttpUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function fallbackTitle(text: string): string {
  return text.trim().split("\n").find(Boolean)?.slice(0, 80) || "Saved selection";
}
```

Add exports after `handleHarnessRun`:

```ts
export async function handleHarnessImportWeb(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { url?: string; title?: string; snippet?: string };
  const url = String(body.url ?? "").trim();
  if (!isHttpUrl(url)) return json({ error: "valid url required" }, 400);

  const page = hasFirecrawlConfig()
    ? await scrapeWeb(url)
    : await fetchAsMarkdown(url).then((p) => ({
        title: p.title,
        url: p.sourceUrl,
        markdown: p.markdown,
        description: null,
        provider: "jina" as const,
      }));

  const result = await ingestItem({
    kind: "link",
    connector: "harness",
    title: page.title || body.title?.trim() || url,
    text: page.markdown || body.snippet?.trim() || page.description || url,
    source_url: page.url || url,
    metadata: {
      harness: {
        written_by: "harness",
        source: "web_import",
        provider: page.provider,
      },
    },
  });

  return json({ item_id: result.itemId, chunks: result.chunks, skipped: result.skipped });
}

export async function handleHarnessSaveSelection(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { title?: string; text?: string; source_url?: string };
  const text = String(body.text ?? "").trim();
  if (!text) return json({ error: "text required" }, 400);

  const sourceUrl = typeof body.source_url === "string" && isHttpUrl(body.source_url.trim()) ? body.source_url.trim() : null;
  const result = await ingestItem({
    kind: sourceUrl ? "link" : "text",
    connector: "harness",
    title: body.title?.trim() || fallbackTitle(text),
    text,
    source_url: sourceUrl,
    metadata: {
      harness: {
        written_by: "harness",
        source: "selection",
      },
    },
  });

  return json({ item_id: result.itemId, chunks: result.chunks, skipped: result.skipped });
}
```

- [ ] **Step 4: Register server routes**

Edit import in `server/src/routes/server.ts`:

```ts
import { handleHarnessImportWeb, handleHarnessRun, handleHarnessSaveSelection } from "../harness/route.ts";
```

Add after `/v1/harness/run` route:

```ts
    // POST /v1/harness/import-web  { url, title?, snippet? }
    if (req.method === "POST" && pathname === "/v1/harness/import-web") {
      return handleHarnessImportWeb(req);
    }

    // POST /v1/harness/save-selection  { title?, text, source_url? }
    if (req.method === "POST" && pathname === "/v1/harness/save-selection") {
      return handleHarnessSaveSelection(req);
    }
```

- [ ] **Step 5: Run tests to verify pass**

Run:

```bash
bun test server/harness-route-cli.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/harness-route-cli.test.ts server/src/harness/route.ts server/src/routes/server.ts
git commit -m "feat: add harness import endpoints"
```

---

### Task 5: Floating harness chat frontend

**Files:**
- Modify: `src/main.ts`
- Modify: `src/style.css`

**Interfaces:**
- Consumes:
  - `POST /v1/harness/run` SSE events.
  - `POST /v1/harness/import-web` JSON response `{ item_id, chunks, skipped }`.
  - `POST /v1/harness/save-selection` JSON response `{ item_id, chunks, skipped }`.
- Produces:
  - Searchbar `Enter` opens floating chat.
  - Memory and web result cards render from `tool_result.response.results`.
  - Web cards import by explicit click.
  - Highlight action saves selected text by explicit click.

- [ ] **Step 1: Build first to record baseline**

Run:

```bash
bun run build
```

Expected: PASS before frontend changes. If it fails from unrelated existing code, stop and report exact error before editing frontend.

- [ ] **Step 2: Add chat TypeScript in `src/main.ts`**

Replace existing `mountSearch()` with this version and add helpers below it. Keep `mountTheme()` unchanged.

```ts
type HarnessEvent =
  | { type: 'status'; text: string }
  | { type: 'step'; instrument: string; args: Record<string, unknown> }
  | { type: 'tool_result'; instrument: string; ok: boolean; resultIds: string[]; response: Record<string, unknown> }
  | { type: 'answer'; answer: string; cited: string[]; invalid: string[] }
  | { type: 'done'; ms: number; steps: number; model: string }
  | { type: 'error'; message: string }

type MemoryResult = {
  chunk_id: string
  item_id: string
  title: string
  connector: string | null
  kind: string
  text: string
  deeplink?: string | null
  source_url?: string | null
}

type WebResult = {
  title: string
  url: string
  snippet?: string | null
  markdown?: string
  provider?: string
}

function mountSearch() {
  const q = $<HTMLInputElement>('#q')
  const chat = createHarnessChat()

  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      q.focus()
      q.select()
    }
    if (e.key === 'Escape') chat.close()
  })

  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    const query = q.value.trim()
    if (!query) return
    e.preventDefault()
    chat.open(query)
  })

  document.querySelectorAll<HTMLButtonElement>('.tag').forEach((t) =>
    t.addEventListener('click', () => {
      q.value = t.textContent!.trim()
      q.focus()
    })
  )
}

function createHarnessChat() {
  const panel = document.createElement('section')
  panel.className = 'harness-chat'
  panel.hidden = true
  panel.innerHTML = `
    <div class="harness-head">
      <div><span class="glyph">✳</span> ask memory</div>
      <button class="harness-close" type="button" aria-label="Close chat">×</button>
    </div>
    <div class="harness-query"></div>
    <div class="harness-trace" aria-live="polite"></div>
    <div class="harness-answer"></div>
    <div class="harness-section" data-section="memory"><h2>saved memory</h2><div class="harness-memory"></div></div>
    <div class="harness-section" data-section="web"><h2>web</h2><div class="harness-web"></div></div>
    <button class="selection-save" type="button" hidden>Save selection</button>
  `
  document.body.appendChild(panel)

  const closeBtn = panel.querySelector<HTMLButtonElement>('.harness-close')!
  const queryEl = panel.querySelector<HTMLElement>('.harness-query')!
  const traceEl = panel.querySelector<HTMLElement>('.harness-trace')!
  const answerEl = panel.querySelector<HTMLElement>('.harness-answer')!
  const memoryEl = panel.querySelector<HTMLElement>('.harness-memory')!
  const webEl = panel.querySelector<HTMLElement>('.harness-web')!
  const saveSelectionBtn = panel.querySelector<HTMLButtonElement>('.selection-save')!
  let abort: AbortController | null = null
  let selectedText = ''
  let selectedSourceUrl: string | null = null
  let selectedTitle = ''

  closeBtn.addEventListener('click', () => close())

  panel.addEventListener('mouseup', () => {
    const selection = getSelection()
    const text = selection?.toString().trim() ?? ''
    if (!text || !selection || !panel.contains(selection.anchorNode)) {
      saveSelectionBtn.hidden = true
      return
    }
    const element = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement
    const card = element?.closest<HTMLElement>('[data-source-url]')
    selectedText = text
    selectedSourceUrl = card?.dataset.sourceUrl ?? null
    selectedTitle = card?.dataset.title ?? 'Saved selection'
    saveSelectionBtn.hidden = false
  })

  saveSelectionBtn.addEventListener('click', async () => {
    if (!selectedText) return
    saveSelectionBtn.textContent = 'Saving…'
    const res = await fetch('/v1/harness/save-selection', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: selectedTitle, text: selectedText, source_url: selectedSourceUrl }),
    })
    const data = await res.json().catch(() => ({}))
    saveSelectionBtn.textContent = res.ok ? 'Saved' : String(data.error ?? 'Save failed')
    setTimeout(() => {
      saveSelectionBtn.hidden = true
      saveSelectionBtn.textContent = 'Save selection'
    }, 1600)
  })

  async function open(query: string) {
    abort?.abort()
    abort = new AbortController()
    panel.hidden = false
    panel.classList.add('open')
    queryEl.textContent = query
    traceEl.innerHTML = ''
    answerEl.innerHTML = ''
    memoryEl.innerHTML = ''
    webEl.innerHTML = ''
    appendTrace('starting')

    try {
      const res = await fetch('/v1/harness/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, surface: 'search-chat' }),
        signal: abort.signal,
      })
      if (!res.ok || !res.body) throw new Error(`harness ${res.status}`)
      await readSse(res.body, handleEvent)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') appendTrace(`error · ${(e as Error).message}`)
    }
  }

  function close() {
    abort?.abort()
    panel.classList.remove('open')
    panel.hidden = true
  }

  function handleEvent(event: HarnessEvent) {
    if (event.type === 'status') appendTrace(event.text)
    if (event.type === 'step') appendTrace(event.instrument)
    if (event.type === 'tool_result') renderToolResult(event)
    if (event.type === 'answer') answerEl.textContent = event.answer
    if (event.type === 'done') appendTrace(`done · ${event.ms}ms · ${event.model}`)
    if (event.type === 'error') appendTrace(`error · ${event.message}`)
  }

  function appendTrace(text: string) {
    const row = document.createElement('div')
    row.className = 'trace-row'
    row.textContent = text
    traceEl.appendChild(row)
  }

  function renderToolResult(event: Extract<HarnessEvent, { type: 'tool_result' }>) {
    if (!event.ok) appendTrace(`${event.instrument} failed`)
    const results = Array.isArray((event.response as any).results) ? (event.response as any).results : []
    if (event.instrument === 'read_memory') results.forEach((r) => renderMemoryCard(r as MemoryResult))
    if (event.instrument === 'web_search') results.forEach((r) => renderWebCard(r as WebResult))
  }

  function renderMemoryCard(result: MemoryResult) {
    if (memoryEl.querySelector(`[data-chunk-id="${cssEscape(result.chunk_id)}"]`)) return
    const card = document.createElement('article')
    card.className = 'result-card memory-card'
    card.dataset.chunkId = result.chunk_id
    card.dataset.title = result.title
    card.innerHTML = `
      <div class="card-kicker">${escapeHtml(result.connector ?? result.kind)} · ${escapeHtml(result.chunk_id.slice(0, 8))}</div>
      <h3>${escapeHtml(result.title)}</h3>
      <p>${escapeHtml(result.text)}</p>
    `
    memoryEl.appendChild(card)
  }

  function renderWebCard(result: WebResult) {
    if (!result.url || webEl.querySelector(`[data-source-url="${cssEscape(result.url)}"]`)) return
    const card = document.createElement('article')
    card.className = 'result-card web-card'
    card.dataset.sourceUrl = result.url
    card.dataset.title = result.title || result.url
    card.innerHTML = `
      <div class="card-kicker">${escapeHtml(result.provider ?? 'web')}</div>
      <h3>${escapeHtml(result.title || result.url)}</h3>
      <p>${escapeHtml(result.snippet || result.markdown?.slice(0, 280) || '')}</p>
      <div class="card-actions">
        <a href="${escapeAttr(result.url)}" target="_blank" rel="noopener noreferrer">Open</a>
        <button type="button">Import</button>
      </div>
    `
    card.querySelector('button')!.addEventListener('click', () => importWebResult(result, card))
    webEl.appendChild(card)
  }

  async function importWebResult(result: WebResult, card: HTMLElement) {
    const button = card.querySelector<HTMLButtonElement>('button')!
    button.disabled = true
    button.textContent = 'Importing…'
    const res = await fetch('/v1/harness/import-web', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: result.url, title: result.title, snippet: result.snippet }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      button.textContent = data.skipped ? 'Already imported' : 'Imported'
      card.classList.add('imported')
    } else {
      button.disabled = false
      button.textContent = String(data.error ?? 'Import failed')
    }
  }

  return { open, close }
}

async function readSse(stream: ReadableStream<Uint8Array>, onEvent: (event: HarnessEvent) => void) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const line = part.split('\n').find((x) => x.startsWith('data: '))
      if (!line) continue
      onEvent(JSON.parse(line.slice(6)))
    }
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, '&#39;')
}

function cssEscape(value: string): string {
  return CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&')
}
```

- [ ] **Step 3: Add chat styles**

Append to `src/style.css` before the first page-specific section comment:

```css
.harness-chat {
  position: fixed;
  z-index: 60;
  left: 50%;
  top: 118px;
  transform: translateX(-50%);
  width: min(720px, calc(100vw - 28px));
  max-height: calc(100vh - 150px);
  overflow: auto;
  background: var(--bg-raised);
  border: 1px solid var(--ink);
  box-shadow: 0 22px 80px rgba(0, 0, 0, 0.28);
  padding: 14px;
}
.harness-chat[hidden] { display: none; }
.harness-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-family: var(--font-display);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  font-size: 12px;
}
.harness-head .glyph { color: var(--signal); margin-right: 6px; }
.harness-close {
  background: transparent;
  border: 1px solid var(--line);
  color: var(--ink);
  font: inherit;
  width: 28px;
  height: 28px;
  cursor: pointer;
}
.harness-query {
  margin: 12px 0;
  padding: 10px 12px;
  background: var(--bg-sunken);
  border: 1px solid var(--line);
  color: var(--ink);
}
.harness-trace {
  border-left: 1px solid var(--signal);
  padding-left: 10px;
  margin-bottom: 12px;
  color: var(--ink-dim);
  font-size: 12px;
}
.trace-row::before {
  content: '•';
  color: var(--signal);
  margin-right: 8px;
}
.harness-answer {
  white-space: pre-wrap;
  margin-bottom: 14px;
}
.harness-section { margin-top: 14px; }
.harness-section h2 {
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.18em;
  color: var(--ink-dim);
  margin-bottom: 8px;
}
.result-card {
  border: 1px solid var(--line);
  background: var(--bg-sunken);
  padding: 10px;
  margin-bottom: 8px;
}
.result-card.imported { border-color: var(--signal); }
.card-kicker {
  color: var(--ink-dim);
  font-size: 11px;
  margin-bottom: 4px;
}
.result-card h3 {
  font-family: var(--font-display);
  font-size: 15px;
  line-height: 1.2;
  margin-bottom: 4px;
}
.result-card p {
  color: var(--ink);
  font-size: 12px;
  line-height: 1.5;
}
.card-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.card-actions a,
.card-actions button,
.selection-save {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--line);
  padding: 4px 8px;
  text-decoration: none;
  cursor: pointer;
}
.card-actions button:disabled { color: var(--ink-dim); cursor: default; }
.selection-save {
  position: sticky;
  bottom: 8px;
  float: right;
  background: var(--ink);
  color: var(--bg);
  border-color: var(--ink);
}
```

- [ ] **Step 4: Run build to catch TypeScript/CSS issues**

Run:

```bash
bun run build
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main.ts src/style.css
git commit -m "feat: add floating harness chat"
```

---

### Task 6: Final verification and focused fixes

**Files:**
- Modify only files touched in Tasks 1-5 if verification reveals defects.

**Interfaces:**
- Consumes all previous task outputs.
- Produces verified feature branch ready for user review.

- [ ] **Step 1: Run targeted harness tests**

Run:

```bash
bun test server/harness-firecrawl.test.ts server/harness-instruments.test.ts server/harness-runner.test.ts server/harness-route-cli.test.ts
```

Expected: all tests PASS.

- [ ] **Step 2: Run broader server tests**

Run:

```bash
bun test server
```

Expected: all tests PASS. If failures occur only in pre-existing modified ingest files, stop and report exact failing tests before editing those files.

- [ ] **Step 3: Run frontend build**

Run:

```bash
bun run build
```

Expected: build PASS.

- [ ] **Step 4: Manual SSE smoke test without Firecrawl key**

Run server in one terminal:

```bash
bun run serve
```

In another terminal:

```bash
curl -N -X POST http://localhost:8787/v1/harness/run \
  -H 'content-type: application/json' \
  -d '{"query":"search web for linkedin optimization tips","surface":"smoke"}'
```

Expected: SSE stream includes either an answer or a structured `web_search_unconfigured` path, then `done` or `error`. It must not hang.

- [ ] **Step 5: Manual route smoke tests**

Run:

```bash
curl -s -X POST http://localhost:8787/v1/harness/save-selection \
  -H 'content-type: application/json' \
  -d '{"title":"Smoke selection","text":"This is a smoke-test memory from harness chat."}'
```

Expected: JSON contains `item_id`, `chunks`, and `skipped`.

If `FIRECRAWL_API_KEY` is set, run:

```bash
curl -s -X POST http://localhost:8787/v1/harness/import-web \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","title":"Example"}'
```

Expected: JSON contains `item_id`, `chunks`, and `skipped`.

- [ ] **Step 6: Manual browser smoke test**

Run:

```bash
bun run dev
```

Open the Vite URL. In searchbar enter:

```text
what was video about LinkedIn optimization i've seen last week
```

Expected:

- Floating panel opens.
- Status trace receives harness events.
- Final answer appears or useful error appears.
- Saved memory cards appear if `read_memory` returns results.
- Web cards appear if Firecrawl search is configured and used.
- `Import` button calls endpoint and changes to `Imported` or `Already imported`.
- Highlighted panel text reveals `Save selection`; clicking it changes to `Saved`.

- [ ] **Step 7: Final commit if verification fixes were needed**

If any fixes were made during Task 6:

```bash
git add server src
git commit -m "fix: verify harness chat flow"
```

If no fixes were needed, do not create an empty commit.

---

## Self-Review

- Spec coverage: Firecrawl search, URL scrape fallback, `get_item`, enriched SSE, import endpoint, save-selection endpoint, floating chat, import control, and highlighted text save all have tasks.
- Placeholder scan: no `TBD`, no `TODO`, no unspecified tests.
- Type consistency: `WebSearchResult`, `WebScrapeResult`, `HarnessEvent`, `handleHarnessImportWeb`, and `handleHarnessSaveSelection` names are consistent across tasks.
- Scope check: This remains one coherent feature because backend events/endpoints and frontend panel depend on each other and can be verified together.
