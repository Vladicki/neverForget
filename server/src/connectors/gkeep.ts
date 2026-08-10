import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

export async function* parseGoogleKeepInput(input: Record<string, unknown>): AsyncIterable<IngestItem> {
  const notes = Array.isArray(input.notes) ? input.notes : Array.isArray(input) ? input : [];
  if (notes.length === 0) throw new Error("gkeep: notes array required");

  for (const raw of notes) {
    if (!raw || typeof raw !== "object") continue;
    const note = raw as Record<string, any>;
    const title = clean(note.title) || "Google Keep note";
    const text = noteText(note);
    if (!text) continue;
    yield {
      kind: "text",
      connector: "gkeep",
      title,
      text,
      source_url: typeof note.source_url === "string" ? note.source_url : null,
      metadata: { source: "google_keep_takeout", labels: note.labels ?? [] },
    };
  }
}

function noteText(note: Record<string, any>): string {
  const direct = clean(note.textContent ?? note.text ?? note.content);
  if (direct) return direct;
  const list = Array.isArray(note.listContent) ? note.listContent : Array.isArray(note.list) ? note.list : [];
  return list
    .map((entry: any) => clean(typeof entry === "string" ? entry : entry?.text ?? entry?.textContent))
    .filter(Boolean)
    .map((text: string) => `- ${text}`)
    .join("\n");
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const gkeep: Connector = {
  id: "gkeep",
  mode: "import",
  notesTier: true,
  async *sync(input): AsyncIterable<SyncEvent> {
    yield { type: "status", message: "parsing Google Keep export" };
    for await (const item of parseGoogleKeepInput(input)) yield { type: "item", item };
  },
};
