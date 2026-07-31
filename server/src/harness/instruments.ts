import { search } from "../search/hybrid.ts";
import { ingestItem } from "../ingest/ingest.ts";
import { fetchAsMarkdown } from "../ingest/fetch.ts";
import { getItem } from "../items/get.ts";
import type { FunctionDecl } from "../llm/gemini.ts";
import type { SearchResult } from "../search/types.ts";
import { hasFirecrawlConfig, scrapeWeb, searchWeb } from "./firecrawl.ts";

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
    description: "Fetch external web data. Plain query search uses Firecrawl when FIRECRAWL_API_KEY is configured. URL inputs scrape the page.",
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

type InstrumentDeps = {
  search: typeof search;
  ingestItem: typeof ingestItem;
  fetchAsMarkdown: typeof fetchAsMarkdown;
  getItem: typeof getItem;
  hasFirecrawlConfig: typeof hasFirecrawlConfig;
  scrapeWeb: typeof scrapeWeb;
  searchWeb: typeof searchWeb;
};

let testDeps: Partial<InstrumentDeps> = {};

export function setHarnessInstrumentDepsForTest(deps: Partial<InstrumentDeps>): void {
  testDeps = deps;
}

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
    if (name === "get_item") return await getSavedItem(args, retrievedIds);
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

  const results = await (testDeps.search ?? search)(query, {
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

async function getSavedItem(args: Record<string, any>, retrievedIds: Set<string>): Promise<HarnessInstrumentExec> {
  const itemId = String(args.item_id ?? "").trim();
  if (!itemId) return { ok: false, name: "get_item", resultIds: [], response: { error: "item_id_required" } };

  const focus = Array.isArray(args.focus) ? args.focus.map(String) : [];
  const item = await (testDeps.getItem ?? getItem)(itemId, focus);
  if (!item) return { ok: true, name: "get_item", resultIds: [], response: { error: "item not found or private" } };

  item.chunks.forEach((chunk) => retrievedIds.add(chunk.chunk_id));
  return {
    ok: true,
    name: "get_item",
    resultIds: item.chunks.map((chunk) => chunk.chunk_id),
    response: { item },
  };
}

async function writeMemory(args: Record<string, any>): Promise<HarnessInstrumentExec> {
  const title = String(args.title ?? "").trim();
  const body = String(args.body ?? "").trim();
  if (!title) return { ok: false, name: "write_memory", resultIds: [], response: { error: "title_required" } };
  if (!body) return { ok: false, name: "write_memory", resultIds: [], response: { error: "body_required" } };

  const sourceUrl = typeof args.source_url === "string" && args.source_url.trim() ? args.source_url.trim() : null;
  const metadata = isRecord(args.metadata) ? args.metadata : {};
  const result = await (testDeps.ingestItem ?? ingestItem)({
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
    if (!(testDeps.hasFirecrawlConfig ?? hasFirecrawlConfig)()) {
      return { ok: false, name: "web_search", resultIds: [], response: { error: "web_search_unconfigured" } };
    }
    const limit = Number.isFinite(Number(args.limit)) ? Number(args.limit) : 5;
    return { ok: true, name: "web_search", resultIds: [], response: { results: await (testDeps.searchWeb ?? searchWeb)(input, limit) } };
  }

  if ((testDeps.hasFirecrawlConfig ?? hasFirecrawlConfig)()) {
    const page = await (testDeps.scrapeWeb ?? scrapeWeb)(input);
    return { ok: true, name: "web_search", resultIds: [], response: { results: [page] } };
  }

  const page = await (testDeps.fetchAsMarkdown ?? fetchAsMarkdown)(input);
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
