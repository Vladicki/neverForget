import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

export async function* parseInstagramInput(input: Record<string, unknown>): AsyncIterable<IngestItem> {
  const rows = findRows(input, ["saved_saved_media", "saved_media", "media"]);
  if (rows.length === 0) throw new Error("instagram: saved media array required");

  for (const row of rows) {
    const url = findUrl(row);
    if (!url) continue;
    yield {
      kind: "link",
      connector: "instagram",
      title: findTitle(row) || "Instagram saved post",
      source_url: url,
      text: url,
      metadata: { source: "instagram_export" },
    };
  }
}

function findRows(value: unknown, keys: string[]): any[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const obj = value as Record<string, unknown>;
  for (const key of keys) if (Array.isArray(obj[key])) return obj[key] as any[];
  for (const child of Object.values(obj)) {
    const found = findRows(child, keys);
    if (found.length) return found;
  }
  return [];
}

function findUrl(value: unknown): string | null {
  if (typeof value === "string" && /^https?:\/\//.test(value)) return value;
  if (!value || typeof value !== "object") return null;
  for (const key of ["href", "uri", "url", "Link"]) {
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
  for (const key of ["title", "name", "caption"]) {
    if (typeof obj[key] === "string" && obj[key].trim()) return obj[key].trim();
  }
  return null;
}

export const instagram: Connector = {
  id: "instagram",
  mode: "import",
  notesTier: false,
  async *sync(input): AsyncIterable<SyncEvent> {
    yield { type: "status", message: "parsing Instagram export" };
    for await (const item of parseInstagramInput(input)) yield { type: "item", item };
  },
};
