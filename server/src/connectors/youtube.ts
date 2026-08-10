import type { Connector, SyncEvent } from "./types.ts";
import { fetchYouTube, youtubeToItem } from "../ingest/youtube.ts";

export const youtube: Connector = {
  id: "youtube",
  mode: "live",
  notesTier: false,
  async *sync(input): AsyncIterable<SyncEvent> {
    const url = String(input.url ?? input.videoUrl ?? "").trim();
    if (!url) throw new Error("youtube: url required");
    yield { type: "status", message: "fetching youtube metadata and transcript" };
    const record = await fetchYouTube(url);
    yield { type: "item", item: youtubeToItem(record, "youtube") };
  },
};
