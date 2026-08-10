import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

export async function* parseAppleNotesInput(input: Record<string, unknown>): AsyncIterable<IngestItem> {
  const notes = Array.isArray(input.notes) ? input.notes : null;
  if (notes) {
    for (const raw of notes) {
      if (!raw || typeof raw !== "object") continue;
      const note = raw as Record<string, unknown>;
      const text = clean(note.text ?? note.body ?? note.content);
      if (!text) continue;
      yield itemFromText(clean(note.title) || titleOf(text), text);
    }
    return;
  }

  const text = clean(input.text ?? input.markdown);
  if (!text) throw new Error("apple: text or notes array required");
  for (const part of text.split(/\n\s*---\s*\n/g).map((p) => p.trim()).filter(Boolean)) {
    yield itemFromText(titleOf(part), part);
  }
}

function itemFromText(title: string, text: string): IngestItem {
  return {
    kind: "text",
    connector: "apple",
    title,
    text,
    metadata: { source: "apple_notes_export" },
  };
}

function titleOf(text: string): string {
  const first = text.split("\n").map((line) => line.trim()).find(Boolean) ?? "Apple Note";
  return first.replace(/^#{1,6}\s+/, "").slice(0, 80) || "Apple Note";
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const apple: Connector = {
  id: "apple",
  mode: "import",
  notesTier: true,
  async *sync(input): AsyncIterable<SyncEvent> {
    yield { type: "status", message: "parsing Apple Notes export" };
    for await (const item of parseAppleNotesInput(input)) yield { type: "item", item };
  },
};
