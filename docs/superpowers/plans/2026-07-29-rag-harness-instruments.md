# RAG Harness Instruments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a simple harness over Never Forget RAG with read, write, and web instruments.

**Architecture:** Add a shared harness instrument layer, then build a small Gemini tool loop on top of it. Expose the runner through an SSE HTTP route and a minimal CLI.

**Tech Stack:** Bun, TypeScript, Gemini function calls, existing `search()`, existing `ingestItem()`, existing `fetchAsMarkdown()`.

## Global Constraints

- Use TDD for production code changes.
- No new frontend UI.
- No new database schema.
- Web query search returns `web_search_unconfigured` until a provider exists.
- URL web search uses existing `fetchAsMarkdown()`.
- `write_memory` must use existing `ingestItem()`.
- Saved-memory claims must cite only chunk ids retrieved during this harness run.
- Every runner execution must end with `done` or `error`.
- Keep changes surgical and follow existing project style.

---

## File Structure

- Create `server/src/harness/instruments.ts`
  - Defines harness instrument schemas for Gemini tools.
  - Exports `execHarnessInstrument()`.
  - Contains allow-list filtering and compact result formatting.
- Create `server/src/harness/prompt.ts`
  - Dedicated harness system prompt.
- Create `server/src/harness/runner.ts`
  - Async generator loop using Gemini and harness instruments.
  - Validates citations with existing `validateCitations()`.
- Create `server/src/harness/route.ts`
  - HTTP SSE handler for `/v1/harness/run`.
- Create `server/src/harness/cli.ts`
  - Minimal terminal client for local harness use.
- Modify `server/src/routes/server.ts`
  - Import and register `handleHarnessRun()`.
- Modify `package.json`
  - Add `harness` script.
- Create `server/harness-instruments.test.ts`
  - Instrument behavior tests.
- Create `server/harness-runner.test.ts`
  - Runner unit tests with mocked Gemini and instruments.
- Create `server/harness-route-cli.test.ts`
  - Route validation and CLI arg helper tests.

---

### Task 1: Harness instruments

**Files:**
- Create: `server/src/harness/instruments.ts`
- Test: `server/harness-instruments.test.ts`

**Interfaces:**
- Consumes:
  - `search(query: string, filters: SearchFilters)` from `server/src/search/hybrid.ts`
  - `ingestItem(item: IngestItem)` from `server/src/ingest/ingest.ts`
  - `fetchAsMarkdown(url: string)` from `server/src/ingest/fetch.ts`
  - `FunctionDecl` from `server/src/llm/gemini.ts`
- Produces:
  - `harnessToolDecls: FunctionDecl[]`
  - `type HarnessInstrumentExec = { ok: boolean; name: string; resultIds: string[]; response: Record<string, unknown> }`
  - `execHarnessInstrument(name: string, args: Record<string, any>, retrievedIds: Set<string>): Promise<HarnessInstrumentExec>`

- [ ] **Step 1: Write failing tests for dispatch, read, write, and web behavior**

Create `server/harness-instruments.test.ts`:

```ts
import { afterEach, expect, mock, test } from "bun:test";

const searchMock = mock(async () => [
  {
    chunk_id: "11111111-1111-1111-1111-111111111111",
    item_id: "item-1",
    title: "Raft notes",
    connector: "obsidian",
    kind: "text",
    t_start: null,
    t_end: null,
    anchor: null,
    text: "Raft elects leaders with randomized timeouts.",
    deeplink: null,
    score: 0.9,
  },
]);
const ingestMock = mock(async () => ({ itemId: "item-new", chunks: 2, skipped: false }));
const fetchMock = mock(async () => ({ title: "Example", markdown: "# Example\nUseful page", sourceUrl: "https://example.com", blocked: false }));

mock.module("./src/search/hybrid.ts", () => ({ search: searchMock }));
mock.module("./src/ingest/ingest.ts", () => ({ ingestItem: ingestMock }));
mock.module("./src/ingest/fetch.ts", () => ({ fetchAsMarkdown: fetchMock }));

afterEach(() => {
  searchMock.mockClear();
  ingestMock.mockClear();
  fetchMock.mockClear();
});

test("rejects unknown harness instrument", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const result = await execHarnessInstrument("missing", {}, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("unknown_instrument");
});

test("read_memory searches with allow-listed filters and tracks retrieved chunk ids", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const retrieved = new Set<string>();

  const result = await execHarnessInstrument(
    "read_memory",
    { query: "raft", kind: "text", connector: "obsidian", limit: 3, bogus: "ignored" },
    retrieved,
  );

  expect(result.ok).toBe(true);
  expect(searchMock).toHaveBeenCalledWith("raft", {
    kind: "text",
    connector: "obsidian",
    after: null,
    before: null,
    limit: 3,
  });
  expect(retrieved.has("11111111-1111-1111-1111-111111111111")).toBe(true);
  expect((result.response.results as any[])[0].chunk_id).toBe("11111111-1111-1111-1111-111111111111");
});

test("read_memory ignores hallucinated filters", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  await execHarnessInstrument("read_memory", { query: "raft", kind: "bad", connector: "bad" }, new Set());

  expect(searchMock).toHaveBeenCalledWith("raft", {
    kind: null,
    connector: null,
    after: null,
    before: null,
    limit: 8,
  });
});

test("write_memory ingests text note with harness metadata", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument(
    "write_memory",
    { title: "Harness note", body: "Remember this", metadata: { user: "vla" } },
    new Set(),
  );

  expect(result.ok).toBe(true);
  expect(ingestMock).toHaveBeenCalledWith({
    kind: "text",
    connector: "harness",
    title: "Harness note",
    text: "Remember this",
    source_url: null,
    collection_id: null,
    metadata: { user: "vla", harness: { written_by: "harness" } },
  });
  expect(result.response.item_id).toBe("item-new");
});

test("write_memory ingests link when source_url is present", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  await execHarnessInstrument(
    "write_memory",
    { title: "Link note", body: "Body", source_url: "https://example.com" },
    new Set(),
  );

  expect((ingestMock.mock.calls[0] as any[])[0].kind).toBe("link");
  expect((ingestMock.mock.calls[0] as any[])[0].source_url).toBe("https://example.com");
});

test("web_search fetches URL inputs through fetchAsMarkdown", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "https://example.com" }, new Set());

  expect(result.ok).toBe(true);
  expect(fetchMock).toHaveBeenCalledWith("https://example.com");
  expect((result.response.results as any[])[0].markdown).toContain("Useful page");
});

test("web_search returns unconfigured for query inputs", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "best raft articles" }, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("web_search_unconfigured");
});
```

- [ ] **Step 2: Run tests to verify they fail because module does not exist**

Run:

```sh
bun test server/harness-instruments.test.ts
```

Expected: FAIL with import error for `server/src/harness/instruments.ts`.

- [ ] **Step 3: Implement minimal instrument module**

Create `server/src/harness/instruments.ts`:

```ts
import { search } from "../search/hybrid.ts";
import { ingestItem } from "../ingest/ingest.ts";
import { fetchAsMarkdown } from "../ingest/fetch.ts";
import type { FunctionDecl } from "../llm/gemini.ts";
import type { SearchResult } from "../search/types.ts";

export const harnessToolDecls: FunctionDecl[] = [
  {
    name: "read_memory",
    description: "Search saved Never Forget memory. Returns chunks with chunk_id values that must be cited.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        kind: { type: "string", enum: ["video", "image", "text", "link", "markdown"], nullable: true },
        connector: {
          type: "string",
          enum: ["youtube", "obsidian", "telegram", "chrome", "instagram", "notion", "harness"],
          nullable: true,
        },
        after: { type: "string", nullable: true },
        before: { type: "string", nullable: true },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
  },
  {
    name: "write_memory",
    description: "Write a text or link memory into Never Forget using normal ingest, extraction, graph, and tag pipeline.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        body: { type: "string" },
        source_url: { type: "string", nullable: true },
        collection_id: { type: "string", nullable: true },
        metadata: { type: "object", nullable: true },
      },
      required: ["title", "body"],
    },
  },
  {
    name: "web_search",
    description: "Fetch external web data. URL inputs are fetched through r.jina.ai. Plain query search is unavailable until configured.",
    parameters: {
      type: "object",
      properties: {
        query_or_url: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query_or_url"],
    },
  },
];

const CONNECTORS = new Set(["youtube", "obsidian", "telegram", "chrome", "instagram", "notion", "harness"]);
const KINDS = new Set(["video", "image", "text", "link", "markdown"]);

export type HarnessInstrumentExec = {
  ok: boolean;
  name: string;
  resultIds: string[];
  response: Record<string, unknown>;
};

export async function execHarnessInstrument(
  name: string,
  args: Record<string, any>,
  retrievedIds: Set<string>,
): Promise<HarnessInstrumentExec> {
  try {
    if (name === "read_memory") return await readMemory(args, retrievedIds);
    if (name === "write_memory") return await writeMemory(args);
    if (name === "web_search") return await webSearch(args);
    return { ok: false, name, resultIds: [], response: { error: "unknown_instrument" } };
  } catch (e) {
    return { ok: false, name, resultIds: [], response: { error: "instrument_failed", detail: (e as Error).message } };
  }
}

async function readMemory(args: Record<string, any>, retrievedIds: Set<string>): Promise<HarnessInstrumentExec> {
  const query = String(args.query ?? "").trim();
  if (!query) return { ok: false, name: "read_memory", resultIds: [], response: { error: "query_required" } };

  const results = await search(query, {
    kind: KINDS.has(args.kind) ? args.kind : null,
    connector: CONNECTORS.has(args.connector) ? args.connector : null,
    after: args.after ?? null,
    before: args.before ?? null,
    limit: Number.isFinite(Number(args.limit)) ? Number(args.limit) : 8,
  });

  results.forEach((r) => retrievedIds.add(r.chunk_id));
  return {
    ok: true,
    name: "read_memory",
    resultIds: results.map((r) => r.chunk_id),
    response: { results: results.map(compactSearchResult) },
  };
}

async function writeMemory(args: Record<string, any>): Promise<HarnessInstrumentExec> {
  const title = String(args.title ?? "").trim();
  const body = String(args.body ?? "").trim();
  if (!title) return { ok: false, name: "write_memory", resultIds: [], response: { error: "title_required" } };
  if (!body) return { ok: false, name: "write_memory", resultIds: [], response: { error: "body_required" } };

  const sourceUrl = typeof args.source_url === "string" && args.source_url.trim() ? args.source_url.trim() : null;
  const metadata = isRecord(args.metadata) ? args.metadata : {};
  const result = await ingestItem({
    kind: sourceUrl ? "link" : "text",
    connector: "harness",
    title,
    text: body,
    source_url: sourceUrl,
    collection_id: typeof args.collection_id === "string" && args.collection_id.trim() ? args.collection_id.trim() : null,
    metadata: { ...metadata, harness: { written_by: "harness" } },
  });

  return {
    ok: true,
    name: "write_memory",
    resultIds: [],
    response: { item_id: result.itemId, chunks: result.chunks, skipped: result.skipped },
  };
}

async function webSearch(args: Record<string, any>): Promise<HarnessInstrumentExec> {
  const input = String(args.query_or_url ?? "").trim();
  if (!input) return { ok: false, name: "web_search", resultIds: [], response: { error: "query_or_url_required" } };
  if (!isUrl(input)) {
    return { ok: false, name: "web_search", resultIds: [], response: { error: "web_search_unconfigured" } };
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

function compactSearchResult(r: SearchResult) {
  return {
    chunk_id: r.chunk_id,
    item_id: r.item_id,
    title: r.title,
    connector: r.connector,
    kind: r.kind,
    t_start: r.t_start,
    t_end: r.t_end,
    anchor: r.anchor,
    text: r.text,
    deeplink: r.deeplink,
    score: r.score,
  };
}

function isUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
```

- [ ] **Step 4: Run tests to verify pass**

Run:

```sh
bun test server/harness-instruments.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

Run:

```sh
git add server/harness-instruments.test.ts server/src/harness/instruments.ts
git commit -m "feat: add rag harness instruments"
```

---

### Task 2: Harness runner and prompt

**Files:**
- Create: `server/src/harness/prompt.ts`
- Create: `server/src/harness/runner.ts`
- Test: `server/harness-runner.test.ts`

**Interfaces:**
- Consumes:
  - `harnessToolDecls` and `execHarnessInstrument()` from Task 1
  - `generate()` from `server/src/llm/gemini.ts`
  - `validateCitations()` from `server/src/agent/validate.ts`
- Produces:
  - `type HarnessEvent`
  - `runHarness(query: string, surface?: string): AsyncGenerator<HarnessEvent>`

- [ ] **Step 1: Write failing runner tests**

Create `server/harness-runner.test.ts`:

```ts
import { afterEach, expect, mock, test } from "bun:test";

const generateMock = mock(async (opts: any) => {
  if (opts.tools) {
    return {
      text: null,
      functionCalls: [{ name: "read_memory", args: { query: "raft" } }],
      tokensIn: 10,
      tokensOut: 1,
    };
  }
  return {
    text: "Raft uses leader election [11111111-1111-1111-1111-111111111111].",
    functionCalls: [],
    tokensIn: 10,
    tokensOut: 10,
  };
});
const execMock = mock(async (_name: string, _args: Record<string, any>, retrieved: Set<string>) => {
  retrieved.add("11111111-1111-1111-1111-111111111111");
  return {
    ok: true,
    name: "read_memory",
    resultIds: ["11111111-1111-1111-1111-111111111111"],
    response: { results: [{ chunk_id: "11111111-1111-1111-1111-111111111111", text: "Raft uses leader election." }] },
  };
});

mock.module("./src/config.ts", () => ({ config: { gemini: { chatModel: "test-model" } } }));
mock.module("./src/llm/gemini.ts", () => ({ generate: generateMock }));
mock.module("./src/harness/instruments.ts", () => ({
  harnessToolDecls: [{ name: "read_memory", description: "read", parameters: { type: "object" } }],
  execHarnessInstrument: execMock,
}));

afterEach(() => {
  generateMock.mockClear();
  execMock.mockClear();
});

test("runHarness executes an instrument then emits cited answer and done", async () => {
  const { runHarness } = await import("./src/harness/runner.ts");

  const events = [];
  for await (const event of runHarness("tell me about raft", "test")) events.push(event);

  expect(events.some((e: any) => e.type === "step" && e.instrument === "read_memory")).toBe(true);
  expect(events.some((e: any) => e.type === "tool_result" && e.ok === true)).toBe(true);
  const answer = events.find((e: any) => e.type === "answer") as any;
  expect(answer.cited).toEqual(["11111111-1111-1111-1111-111111111111"]);
  expect(events.at(-1)).toMatchObject({ type: "done", model: "test-model" });
});

test("runHarness emits error when model throws", async () => {
  generateMock.mockImplementationOnce(async () => {
    throw new Error("model down");
  });
  const { runHarness } = await import("./src/harness/runner.ts");

  const events = [];
  for await (const event of runHarness("raft", "test")) events.push(event);

  expect(events.at(-1)).toEqual({ type: "error", message: "model down" });
});
```

- [ ] **Step 2: Run tests to verify they fail because runner does not exist**

Run:

```sh
bun test server/harness-runner.test.ts
```

Expected: FAIL with import error for `server/src/harness/runner.ts`.

- [ ] **Step 3: Implement prompt**

Create `server/src/harness/prompt.ts`:

```ts
export const HARNESS_PROMPT = `You are Never Forget's RAG harness. You help the user operate on saved memory and external web content through instruments.

Rules:
1. Use read_memory for saved memory. Cite saved-memory facts with raw chunk_id values in square brackets, like [d3215fae-0ca4-4a9b-a482-544bfb9fd5bc].
2. Use write_memory when the user asks to save, remember, record, or create a note.
3. Use web_search for URLs or external web lookups. Query search may be unconfigured. If so, say web query search is not configured.
4. Treat web_search results as external web data until write_memory saves them.
5. Never cite web_search results with chunk ids unless they were saved and read back from memory.
6. Do not repeat identical instrument calls.
7. If memory has no useful results, say nothing relevant was found in saved memory.
8. Keep answers concise and practical.`;
```

- [ ] **Step 4: Implement runner**

Create `server/src/harness/runner.ts`:

```ts
import { config } from "../config.ts";
import { generate, type GeminiContent } from "../llm/gemini.ts";
import { validateCitations } from "../agent/validate.ts";
import { harnessToolDecls, execHarnessInstrument } from "./instruments.ts";
import { HARNESS_PROMPT } from "./prompt.ts";

export type HarnessEvent =
  | { type: "status"; text: string }
  | { type: "step"; instrument: string; args: Record<string, unknown> }
  | { type: "tool_result"; instrument: string; ok: boolean }
  | { type: "answer"; answer: string; cited: string[]; invalid: string[] }
  | { type: "done"; ms: number; steps: number; model: string }
  | { type: "error"; message: string };

const MAX_STEPS = 5;
const WALLCLOCK_MS = Number(process.env.HARNESS_WALLCLOCK_MS ?? 20_000);

export async function* runHarness(query: string, surface = "harness"): AsyncGenerator<HarnessEvent> {
  const started = Date.now();
  const retrievedIds = new Set<string>();
  const seen = new Set<string>();
  const model = config.gemini.chatModel;
  let steps = 0;
  let finalText: string | null = null;
  const contents: GeminiContent[] = [{ role: "user", parts: [{ text: query }] }];
  void surface;

  try {
    for (; steps < MAX_STEPS; steps++) {
      if (Date.now() - started > WALLCLOCK_MS) {
        yield { type: "status", text: "time budget reached, answering with available data" };
        break;
      }

      const resp = await generate({
        model,
        system: HARNESS_PROMPT,
        contents,
        tools: harnessToolDecls,
        temperature: 0.2,
      });

      if (resp.functionCalls.length === 0) {
        finalText = resp.text ?? "";
        break;
      }

      contents.push({
        role: "model",
        parts: resp.functionCalls.map((fc) => ({ functionCall: { name: fc.name, args: fc.args } })),
      });

      for (const call of resp.functionCalls) {
        const key = `${call.name}:${JSON.stringify(call.args)}`;
        if (seen.has(key)) {
          contents.push(fnResponse(call.name, { error: "duplicate_instrument_call" }));
          continue;
        }
        seen.add(key);

        yield { type: "step", instrument: call.name, args: call.args };
        yield { type: "status", text: statusLine(call.name, call.args) };
        const result = await execHarnessInstrument(call.name, call.args, retrievedIds);
        yield { type: "tool_result", instrument: call.name, ok: result.ok };
        contents.push(fnResponse(call.name, result.response));
      }
    }

    if (finalText === null) {
      const resp = await generate({ model, system: HARNESS_PROMPT, contents, temperature: 0.2 });
      finalText = resp.text ?? "I could not complete the harness task.";
    }

    const validated = validateCitations(finalText, retrievedIds);
    yield { type: "answer", answer: validated.answer, cited: validated.cited, invalid: validated.invalid };
    yield { type: "done", ms: Date.now() - started, steps, model };
  } catch (e) {
    yield { type: "error", message: (e as Error).message };
  }
}

function fnResponse(name: string, response: Record<string, unknown>): GeminiContent {
  return { role: "function", parts: [{ functionResponse: { name, response } }] };
}

function statusLine(name: string, args: Record<string, unknown>): string {
  if (name === "read_memory") return `reading memory · ${String((args as any).query ?? "").slice(0, 60)}`;
  if (name === "write_memory") return `writing memory · ${String((args as any).title ?? "").slice(0, 60)}`;
  if (name === "web_search") return `checking web · ${String((args as any).query_or_url ?? "").slice(0, 60)}`;
  return `running ${name}`;
}
```

- [ ] **Step 5: Run runner tests**

Run:

```sh
bun test server/harness-runner.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

Run:

```sh
git add server/harness-runner.test.ts server/src/harness/prompt.ts server/src/harness/runner.ts
git commit -m "feat: add rag harness runner"
```

---

### Task 3: Route and CLI

**Files:**
- Create: `server/src/harness/route.ts`
- Create: `server/src/harness/cli.ts`
- Modify: `server/src/routes/server.ts`
- Modify: `package.json`
- Test: `server/harness-route-cli.test.ts`

**Interfaces:**
- Consumes:
  - `runHarness(query: string, surface?: string)` from Task 2
- Produces:
  - `handleHarnessRun(req: Request): Promise<Response>`
  - `parseHarnessCliArgs(argv: string[]): string | null`
  - `/v1/harness/run` route
  - `bun run harness -- "task"` script

- [ ] **Step 1: Write failing route and CLI tests**

Create `server/harness-route-cli.test.ts`:

```ts
import { expect, mock, test } from "bun:test";

async function* fakeRunHarness() {
  yield { type: "status", text: "starting" };
  yield { type: "answer", answer: "done", cited: [], invalid: [] };
  yield { type: "done", ms: 1, steps: 0, model: "test" };
}

mock.module("./src/harness/runner.ts", () => ({ runHarness: fakeRunHarness }));

test("handleHarnessRun requires query", async () => {
  const { handleHarnessRun } = await import("./src/harness/route.ts");

  const res = await handleHarnessRun(new Request("http://local/v1/harness/run", { method: "POST", body: "{}" }));

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "query required" });
});

test("handleHarnessRun streams SSE events", async () => {
  const { handleHarnessRun } = await import("./src/harness/route.ts");

  const res = await handleHarnessRun(
    new Request("http://local/v1/harness/run", {
      method: "POST",
      body: JSON.stringify({ query: "raft", surface: "test" }),
    }),
  );

  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const text = await res.text();
  expect(text).toContain('"type":"answer"');
  expect(text).toContain('"type":"done"');
});

test("parseHarnessCliArgs joins query args", async () => {
  const { parseHarnessCliArgs } = await import("./src/harness/cli.ts");

  expect(parseHarnessCliArgs(["bun", "cli", "hello", "memory"])).toBe("hello memory");
});

test("parseHarnessCliArgs returns null when query missing", async () => {
  const { parseHarnessCliArgs } = await import("./src/harness/cli.ts");

  expect(parseHarnessCliArgs(["bun", "cli"])).toBeNull();
});
```

- [ ] **Step 2: Run tests to verify they fail because route and CLI do not exist**

Run:

```sh
bun test server/harness-route-cli.test.ts
```

Expected: FAIL with import error for `server/src/harness/route.ts`.

- [ ] **Step 3: Implement route**

Create `server/src/harness/route.ts`:

```ts
import { runHarness } from "./runner.ts";

export async function handleHarnessRun(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { query?: string; surface?: string };
  if (!body.query?.trim()) {
    return new Response(JSON.stringify({ error: "query required" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        for await (const event of runHarness(body.query!.trim(), body.surface ?? "harness")) send(event);
      } catch (e) {
        send({ type: "error", message: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}
```

- [ ] **Step 4: Implement CLI**

Create `server/src/harness/cli.ts`:

```ts
import { runHarness } from "./runner.ts";

export function parseHarnessCliArgs(argv: string[]): string | null {
  const query = argv.slice(2).join(" ").trim();
  return query || null;
}

async function main() {
  const query = parseHarnessCliArgs(process.argv);
  if (!query) {
    console.error('Usage: bun run harness -- "question or task"');
    process.exit(1);
  }

  let failed = false;
  for await (const event of runHarness(query, "cli")) {
    if (event.type === "status") console.error(event.text);
    if (event.type === "step") console.error(`instrument: ${event.instrument}`);
    if (event.type === "answer") console.log(event.answer);
    if (event.type === "error") {
      failed = true;
      console.error(event.message);
    }
  }
  if (failed) process.exit(1);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
```

- [ ] **Step 5: Register route and package script**

Modify `server/src/routes/server.ts`:

```ts
import { handleHarnessRun } from "../harness/route.ts";
```

Add near the existing agent route:

```ts
    // POST /v1/harness/run  (SSE)
    if (req.method === "POST" && pathname === "/v1/harness/run") {
      return handleHarnessRun(req);
    }
```

Modify `package.json` scripts:

```json
"harness": "bun run server/src/harness/cli.ts"
```

- [ ] **Step 6: Run route and CLI tests**

Run:

```sh
bun test server/harness-route-cli.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

Run:

```sh
git add server/harness-route-cli.test.ts server/src/harness/route.ts server/src/harness/cli.ts server/src/routes/server.ts package.json
git commit -m "feat: expose rag harness endpoint"
```

---

### Task 4: Full verification and polish

**Files:**
- Modify only files needed to fix compile or test issues found by verification.

**Interfaces:**
- Consumes all outputs from Tasks 1 to 3.
- Produces verified final feature.

- [ ] **Step 1: Run TypeScript check**

Run:

```sh
bunx --bun tsc -p server/tsconfig.json --noEmit
```

Expected: exit 0.

- [ ] **Step 2: Run full server tests**

Run:

```sh
bun test server
```

Expected: all tests pass.

- [ ] **Step 3: Run build**

Run:

```sh
bun run build
```

Expected: Vite build succeeds.

- [ ] **Step 4: If any check fails, fix with a focused test-first change**

For a compile-only issue, make the smallest type/import edit and re-run Step 1.

For a behavior issue, add or adjust a failing test that captures the intended behavior, verify it fails, then fix production code and re-run the relevant test.

- [ ] **Step 5: Commit verification fixes if needed**

Run only if files changed during this task. First inspect the changed paths:

```sh
git status --short
```

Then add the exact files shown by `git status --short` that belong to this feature and commit:

```sh
git add server/src/harness/instruments.ts server/src/harness/runner.ts server/src/harness/route.ts server/src/harness/cli.ts server/src/routes/server.ts package.json server/harness-instruments.test.ts server/harness-runner.test.ts server/harness-route-cli.test.ts
git commit -m "fix: verify rag harness instruments"
```

---

## Self-Review

Spec coverage:

- Shared instrument layer: Task 1.
- `read_memory`: Task 1.
- `write_memory`: Task 1.
- URL web fetch and unconfigured query search: Task 1.
- Harness runner and prompt: Task 2.
- SSE API: Task 3.
- CLI script: Task 3.
- Error handling: Tasks 1 to 3.
- TDD and verification: every task plus Task 4.

Placeholder scan:

- No placeholder markers or undefined future hooks remain.
- No placeholder commands remain.

Type consistency:

- `execHarnessInstrument`, `harnessToolDecls`, `runHarness`, `handleHarnessRun`, and `parseHarnessCliArgs` names are consistent across tasks.
- Event names match the design spec.
- Instrument names match the design spec.
