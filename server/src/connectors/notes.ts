// Quick-capture notes. User pastes a blob of notes; we split it into individual
// "ideas" and ingest each as a text item. Notes-tier → sensitivity check runs
// before embedding (bank/card/keys/passwords dropped, PII flagged sensitive).
import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

// Split a pasted blob into ideas. Blank line = idea boundary; a bullet/numbered
// list with no blank lines splits per line so each list item is its own idea.
export function splitNotes(raw: string): string[] {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  const paras = text
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const ideas: string[] = [];
  for (const p of paras) {
    const lines = p.split("\n").map((l) => l.trim()).filter(Boolean);
    const allBullets = lines.length > 1 && lines.every((l) => /^([-*•]|\d+[.)])\s+/.test(l));
    if (allBullets) {
      for (const l of lines) ideas.push(l.replace(/^([-*•]|\d+[.)])\s+/, ""));
    } else {
      ideas.push(p);
    }
  }
  return ideas.filter(Boolean);
}

// Title = first line, trimmed to a sensible length.
function titleOf(idea: string): string {
  const first = idea.split("\n")[0].trim();
  return first.length > 80 ? first.slice(0, 77) + "…" : first;
}

export const notes: Connector = {
  id: "notes",
  mode: "import",
  notesTier: true,
  async *sync(input): AsyncIterable<SyncEvent> {
    const raw = String(input.text ?? "");
    const collection_id = (input.collection_id as string) || null;
    const ideas = splitNotes(raw);
    if (ideas.length === 0) throw new Error("notes: empty text");

    yield { type: "status", message: `split into ${ideas.length} idea${ideas.length === 1 ? "" : "s"}` };
    for (const idea of ideas) {
      const item: IngestItem = {
        kind: "text",
        connector: "notes",
        title: titleOf(idea),
        text: idea,
        collection_id,
      };
      yield { type: "item", item };
    }
  },
};
