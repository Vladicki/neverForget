import { createHash, randomUUID } from "node:crypto";
import { q } from "../db/pool.ts";
import { embed } from "../embed/gemini.ts";
import { upsertChunks, type ChunkPoint } from "../store/qdrant.ts";
import { putBlob } from "../store/garage.ts";
import { chunkTranscript, chunkMarkdown, chunkText, type RawChunk, type TranscriptCue } from "./chunk.ts";
import { tagItem } from "../tags/tagger.ts";
import { writeItemGraph } from "../graph/store.ts";
import { buildEnrichmentChunks, enrichItem, fallbackEnrichment, type ItemEnrichment } from "./enrichment.ts";
import { buildExtractionChunks, extractItem, fallbackExtraction, filterRawChunksForSearch, type ItemExtraction } from "./extraction.ts";
import { deriveMediaAssets } from "./media-assets.ts";
export type { RawChunk } from "./chunk.ts";

export type IngestItem = {
  kind: "video" | "image" | "text" | "link" | "markdown";
  connector?: string | null;
  title: string;
  source_url?: string | null;
  sensitive?: boolean;
  collection_id?: string | null;
  metadata?: Record<string, unknown>;
  // exactly one content source depending on kind:
  transcript?: TranscriptCue[]; // video/audio
  markdown?: string; // markdown
  text?: string; // text/link/image-summary
  // chunks prepended before the main content (e.g. video metadata + description).
  leadChunks?: RawChunk[];
  // when set, bypasses the kind-based chunkers and embeds these chunks directly
  // (used after the sensitivity check has filtered a Notes-tier item).
  preChunked?: RawChunk[];
  blob?: { bytes: Uint8Array; contentType: string }; // optional original -> Garage
};

function hashOf(item: IngestItem): string {
  // Prefer a STABLE identity so re-ingesting the same source dedupes even when
  // the rendered content varies run-to-run (jina/lyrics/caption drift). Fall
  // back to full content hashing only when there is no stable source_url.
  if (item.source_url) {
    return createHash("sha256").update(JSON.stringify([item.kind, item.source_url])).digest("hex");
  }
  const basis = JSON.stringify([item.kind, item.title, item.source_url, item.transcript, item.markdown, item.text, item.leadChunks, item.preChunked]);
  return createHash("sha256").update(basis).digest("hex");
}

// Chunk an item by kind. Exported so callers (connector sensitivity pass) can
// chunk, filter, then hand the survivors back via item.preChunked.
export function toChunks(item: IngestItem): RawChunk[] {
  const lead = item.leadChunks ?? [];
  if (item.preChunked) return [...lead, ...item.preChunked];
  if (item.transcript) return [...lead, ...chunkTranscript(item.transcript)];
  if (item.markdown) return [...lead, ...chunkMarkdown(item.markdown)];
  if (item.text) return [...lead, ...chunkText(item.text)];
  return lead;
}

export async function prepareIngestChunksAndExtraction(item: IngestItem, opts: {
  extractor?: (input: { fallbackText: string; chunks: RawChunk[] }) => Promise<ItemExtraction>;
  enricher?: (input: { fallbackText: string; chunks: RawChunk[] }) => Promise<ItemEnrichment>;
} = {}): Promise<{
  chunks: RawChunk[];
  metadata: Record<string, unknown> & { extraction: ItemExtraction; enrichment: ItemEnrichment };
  graphExtraction: ItemExtraction;
}> {
  const baseRaw = toChunks(item);
  const filteredRaw = filterRawChunksForSearch(baseRaw);
  const fallbackText = filteredRaw.map((c) => c.text).join("\n\n");
  const extraction = item.sensitive
    ? fallbackExtraction({ title: item.title, kind: item.kind, sourceUrl: item.source_url, text: fallbackText })
    : opts.extractor
      ? await opts.extractor({ fallbackText, chunks: filteredRaw })
      : await extractItem({ title: item.title, kind: item.kind, sourceUrl: item.source_url, chunks: filteredRaw, sensitive: item.sensitive });
  const extractionChunks = buildExtractionChunks(extraction);
  const enrichment = item.sensitive
    ? fallbackEnrichment({ title: item.title, kind: item.kind, sourceUrl: item.source_url, text: fallbackText, sensitive: true })
    : opts.enricher
      ? await opts.enricher({ fallbackText, chunks: filteredRaw })
      : await enrichItem({ title: item.title, kind: item.kind, sourceUrl: item.source_url, chunks: filteredRaw, sensitive: item.sensitive, metadata: item.metadata });
  const enrichmentChunks = buildEnrichmentChunks(enrichment);
  const structuredOnly = item.kind === "link";
  const structuredChunks = [...extractionChunks, ...enrichmentChunks];
  const chunks = structuredOnly ? structuredChunks : [...structuredChunks, ...filteredRaw];
  return {
    chunks: chunks.length ? chunks : baseRaw,
    metadata: {
      ...(item.metadata ?? {}),
      extraction,
      enrichment,
      ...(structuredOnly ? { raw_capture: { chunks: filteredRaw, original_chunks: baseRaw.length } } : {}),
    },
    graphExtraction: item.sensitive ? { ...extraction, entities: [], relationships: [] } : extraction,
  };
}

// Ingest one item: dedupe by content hash, store blob, write PG rows + Qdrant vectors.
export async function ingestItem(item: IngestItem): Promise<{ itemId: string; chunks: number; skipped: boolean }> {
  const content_hash = hashOf(item);
  const existing = await q<{ id: string }>(`SELECT id FROM items WHERE content_hash = $1`, [content_hash]);
  if (existing.length) {
    await deriveMediaAssets(existing[0].id, item);
    return { itemId: existing[0].id, chunks: 0, skipped: true };
  }

  let storage_key: string | null = null;
  if (item.blob) {
    storage_key = `items/${content_hash}`;
    await putBlob(storage_key, item.blob.bytes, item.blob.contentType);
  }

  const itemId = randomUUID();
  const createdEpoch = Math.floor(Date.now() / 1000);
  await q(
    `INSERT INTO items(id, kind, connector, title, source_url, storage_key, content_hash, sensitive, collection_id, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      itemId,
      item.kind,
      item.connector ?? null,
      item.title,
      item.source_url ?? null,
      storage_key,
      content_hash,
      item.sensitive ?? false,
      item.collection_id ?? null,
      item.metadata ?? {},
    ],
  );

  await deriveMediaAssets(itemId, item);

  const prepared = await prepareIngestChunksAndExtraction(item);
  await q(`UPDATE items SET metadata = $2 WHERE id = $1`, [itemId, prepared.metadata]);

  const raw = prepared.chunks;
  const storedChunks: Array<RawChunk & { id: string }> = [];
  const points: { id: string; vector: number[]; payload: ChunkPoint }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const chunkId = randomUUID();
    await q(
      `INSERT INTO chunks(id, item_id, ord, text, t_start, t_end, anchor) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [chunkId, itemId, i, c.text, c.t_start ?? null, c.t_end ?? null, c.anchor ?? null],
    );
    storedChunks.push({ ...c, id: chunkId });
    const vector = await embed(c.text, "RETRIEVAL_DOCUMENT");
    points.push({
      id: chunkId,
      vector,
      payload: {
        chunk_id: chunkId,
        item_id: itemId,
        kind: item.kind,
        connector: item.connector ?? null,
        collection_id: item.collection_id ?? null,
        sensitive: item.sensitive ?? false,
        created_at: createdEpoch,
      },
    });
  }
  await upsertChunks(points);

  if (!item.sensitive) {
    try {
      await writeItemGraph({ itemId, sensitive: false, extraction: prepared.graphExtraction, chunks: storedChunks });
    } catch (e) {
      console.warn(`graph write failed for ${itemId}: ${(e as Error).message}`);
    }
  }

  // Auto-tag non-sensitive items from their embeddings (best-effort; never fails
  // ingest). Sensitive items are intentionally left untagged.
  if (!item.sensitive && points.length > 0) {
    try {
      await tagItem(itemId);
    } catch (e) {
      console.warn(`auto-tag failed for ${itemId}: ${(e as Error).message}`);
    }
  }
  return { itemId, chunks: points.length, skipped: false };
}
