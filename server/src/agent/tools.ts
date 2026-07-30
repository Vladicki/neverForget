import { search } from "../search/hybrid.ts";
import { getItem } from "../items/get.ts";
import type { FunctionDecl } from "../llm/gemini.ts";
import type { SearchResult } from "../search/types.ts";

// Tool schemas exposed to the model. Few, orthogonal, boring (doc §2).
export const toolDecls: FunctionDecl[] = [
  {
    name: "search_memory",
    description:
      "Hybrid search over the user's saved items. Returns chunks with provenance (chunk_id you must cite). Call again with different phrasings/filters if results are weak.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        kind: { type: "string", enum: ["video", "image", "text", "link", "markdown"], nullable: true },
        connector: {
          type: "string",
          enum: ["youtube", "obsidian", "telegram", "chrome", "instagram", "notion"],
          nullable: true,
          description: "Source app. Only use if the user names a source; do NOT invent values.",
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
    description:
      "Fetch the full (windowed) transcript/blocks for one item by item_id, when a search hit needs surrounding context. Pass focus chunk_ids to center the window.",
    parameters: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        focus: { type: "array", items: { type: "string" } },
      },
      required: ["item_id"],
    },
  },
];

// Defensive allow-lists: ignore hallucinated facet values (they'd filter to empty).
const CONNECTORS = new Set(["youtube", "obsidian", "telegram", "chrome", "instagram", "notion"]);
const KINDS = new Set(["video", "image", "text", "link", "markdown"]);

export type ToolExec = {
  ok: boolean;
  name: string;
  resultIds: string[];
  response: Record<string, unknown>;
};

// Execute one tool call. Never throws — on failure returns a structured error
// result so the loop can finalize gracefully (CR-03).
export async function execTool(
  name: string,
  args: Record<string, any>,
  retrievedIds: Set<string>,
): Promise<ToolExec> {
  try {
    if (name === "search_memory") {
      const results = await search(String(args.query ?? ""), {
        kind: KINDS.has(args.kind) ? args.kind : null,
        connector: CONNECTORS.has(args.connector) ? args.connector : null,
        after: args.after ?? null,
        before: args.before ?? null,
        limit: args.limit ?? 8,
      });
      results.forEach((r) => retrievedIds.add(r.chunk_id));
      return {
        ok: true,
        name,
        resultIds: results.map((r) => r.chunk_id),
        response: { results: results.map(compact) },
      };
    }
    if (name === "get_item") {
      const item = await getItem(String(args.item_id ?? ""), (args.focus ?? []).map(String));
      if (!item) return { ok: true, name, resultIds: [], response: { error: "item not found or private" } };
      item.chunks.forEach((c) => retrievedIds.add(c.chunk_id));
      return { ok: true, name, resultIds: item.chunks.map((c) => c.chunk_id), response: { item } };
    }
    return { ok: false, name, resultIds: [], response: { error: `unknown tool ${name}` } };
  } catch (e) {
    return { ok: false, name, resultIds: [], response: { error: "search_unavailable", detail: (e as Error).message } };
  }
}

// Compact provenance-first shape the model may cite.
function compact(r: SearchResult) {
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
