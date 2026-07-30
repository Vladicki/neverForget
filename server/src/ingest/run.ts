// Drive a connector sync → (sensitivity for Notes-tier) → ingestItem.
// Yields progress events for SSE. Deterministic sensitivity tier only (offline,
// no LLM quota); excluded chunks are dropped, review-tier survivors flag the
// item sensitive so the agent layer hides them.
import { getConnector } from "../connectors/registry.ts";
import { ingestItem, toChunks, type IngestItem } from "./ingest.ts";
import { scanChunks, type ScanHit } from "./sensitivity.ts";

export type IngestEvent =
  | { type: "status"; message: string }
  | { type: "item"; title: string; chunks: number; skipped: boolean; excluded: number; sensitive: boolean }
  | { type: "excluded"; title: string; hits: ScanHit[] }
  | { type: "done"; items: number; chunks: number; excludedChunks: number }
  | { type: "error"; message: string };

export async function* runConnector(
  connectorId: string,
  input: Record<string, unknown>,
): AsyncIterable<IngestEvent> {
  const connector = getConnector(connectorId);
  if (!connector) {
    yield { type: "error", message: `unknown connector: ${connectorId}` };
    return;
  }

  let items = 0;
  let chunks = 0;
  let excludedChunks = 0;

  try {
    for await (const ev of connector.sync(input)) {
      if (ev.type === "status") {
        yield { type: "status", message: ev.message };
        continue;
      }
      let item: IngestItem = ev.item;

      if (connector.notesTier) {
        const scan = scanChunks(toChunks(item));
        if (scan.excludedCount > 0) {
          excludedChunks += scan.excludedCount;
          yield { type: "excluded", title: item.title, hits: scan.reviewHits };
        }
        if (scan.kept.length === 0) {
          yield { type: "item", title: item.title, chunks: 0, skipped: true, excluded: scan.excludedCount, sensitive: false };
          continue;
        }
        // Replace content with the filtered chunk set; carry sensitivity flag.
        item = { ...item, transcript: undefined, markdown: undefined, text: undefined, leadChunks: undefined, preChunked: scan.kept, sensitive: item.sensitive || scan.sensitive };
      }

      const r = await ingestItem(item);
      if (!r.skipped) {
        items++;
        chunks += r.chunks;
      }
      yield {
        type: "item",
        title: item.title,
        chunks: r.chunks,
        skipped: r.skipped,
        excluded: 0,
        sensitive: item.sensitive ?? false,
      };
    }
    yield { type: "done", items, chunks, excludedChunks };
  } catch (e) {
    yield { type: "error", message: (e as Error).message };
  }
}
