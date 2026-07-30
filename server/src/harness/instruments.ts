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
