import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

const BASE = "https://api.pinterest.com/v5";

export async function* parsePinterestInput(input: Record<string, unknown>): AsyncIterable<IngestItem> {
  const pins = Array.isArray(input.pins) ? input.pins : Array.isArray(input.items) ? input.items : [];
  if (pins.length === 0) throw new Error("pinterest: pins array required");

  for (const raw of pins) {
    if (!raw || typeof raw !== "object") continue;
    const pin = raw as Record<string, any>;
    const url = clean(pin.link ?? pin.url ?? pin.media?.images?.originals?.url);
    if (!url) continue;
    const title = clean(pin.title ?? pin.name) || "Pinterest pin";
    const description = clean(pin.description ?? pin.note);
    yield {
      kind: "link",
      connector: "pinterest",
      title,
      source_url: url,
      text: [title, description, url].filter(Boolean).join("\n"),
      metadata: { source: "pinterest", pin_id: pin.id ?? null, board_id: pin.board_id ?? null },
    };
  }
}

async function fetchPinterest(token: string, path: string): Promise<any> {
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`pinterest ${res.status} ${path}: ${(await res.text()).slice(0, 160)}`);
  return res.json();
}

async function* syncBoard(token: string, boardId: string): AsyncIterable<IngestItem> {
  let bookmark = "";
  do {
    const qs = new URLSearchParams({ page_size: "100" });
    if (bookmark) qs.set("bookmark", bookmark);
    const res = await fetchPinterest(token, `/boards/${encodeURIComponent(boardId)}/pins?${qs}`);
    for await (const item of parsePinterestInput({ pins: res.items ?? [] })) yield item;
    bookmark = typeof res.bookmark === "string" ? res.bookmark : "";
  } while (bookmark);
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const pinterest: Connector = {
  id: "pinterest",
  mode: "live",
  notesTier: false,
  async *sync(input): AsyncIterable<SyncEvent> {
    if (Array.isArray(input.pins) || Array.isArray(input.items)) {
      yield { type: "status", message: "parsing Pinterest pins" };
      for await (const item of parsePinterestInput(input)) yield { type: "item", item };
      return;
    }

    const token = clean(input.token);
    const boardIds = Array.isArray(input.boardIds) ? input.boardIds.map(clean).filter(Boolean) : [];
    if (!token || boardIds.length === 0) throw new Error("pinterest: token and boardIds required");
    for (const boardId of boardIds) {
      yield { type: "status", message: `syncing Pinterest board ${boardId}` };
      for await (const item of syncBoard(token, boardId)) yield { type: "item", item };
    }
  },
};
