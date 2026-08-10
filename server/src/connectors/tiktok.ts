import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

export async function* parseTikTokInput(input: Record<string, unknown>): AsyncIterable<IngestItem> {
  const rows = findArrays(input).find((arr) => arr.some((row) => findUrl(row))) ?? [];
  if (rows.length === 0) throw new Error("tiktok: favorites array required");

  for (const row of rows) {
    const url = findUrl(row);
    if (!url) continue;
    yield {
      kind: "link",
      connector: "tiktok",
      title: findTitle(row) || "TikTok saved video",
      source_url: url,
      text: url,
      metadata: { source: "tiktok_export" },
    };
  }
}

function findArrays(value: unknown): any[][] {
  if (Array.isArray(value)) return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(findArrays);
}

function findUrl(value: unknown): string | null {
  if (typeof value === "string" && /^https?:\/\//.test(value)) return value;
  if (!value || typeof value !== "object") return null;
  for (const key of ["Link", "link", "url", "URL"]) {
    const found = findUrl((value as Record<string, unknown>)[key]);
    if (found) return found;
  }
  for (const child of Object.values(value)) {
    const found = findUrl(child);
    if (found) return found;
  }
  return null;
}

function findTitle(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  for (const key of ["Title", "title", "Description", "desc"]) {
    if (typeof obj[key] === "string" && obj[key].trim()) return obj[key].trim();
  }
  return null;
}

export const tiktok: Connector = {
  id: "tiktok",
  mode: "import",
  notesTier: false,
  async *sync(input): AsyncIterable<SyncEvent> {
    yield { type: "status", message: "parsing TikTok export" };
    for await (const item of parseTikTokInput(input)) yield { type: "item", item };
  },
};
