// Connector interface. Every source normalizes to IngestItem[] and flows
// through the shared ingestItem() pipeline. Two modes:
//   live   → pulls from an API/filesystem now (Notion, Obsidian, YouTube, …)
//   import → parses a user-provided export file (Instagram, TikTok, Keep, …)
// notesTier connectors run the sensitivity check before embedding.
import type { IngestItem } from "../ingest/ingest.ts";

export type ConnectorMode = "live" | "import";

export type SyncEvent =
  | { type: "item"; item: IngestItem }
  | { type: "status"; message: string };

export interface Connector {
  id: string;
  mode: ConnectorMode;
  notesTier: boolean; // true → run sensitivity check on each item's chunks
  // `input` is connector-specific (path, token, board id…). Yields items to ingest.
  sync(input: Record<string, unknown>): AsyncIterable<SyncEvent>;
}
