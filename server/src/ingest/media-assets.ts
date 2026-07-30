import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createItemAsset, type AssetKind } from "../assets/repo.ts";
import { putBlobContentAddressed } from "../store/garage.ts";
import type { IngestItem } from "./ingest.ts";

function metadataString(item: IngestItem, key: string): string | null {
  const value = item.metadata?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function youtubeIdFromSource(sourceUrl?: string | null): string | null {
  if (!sourceUrl) return null;
  const match = sourceUrl.match(/[?&]v=([^&]+)/) ?? sourceUrl.match(/youtu\.be\/([^?]+)/);
  return match?.[1] ?? null;
}

function youtubeThumbnailCandidates(item: IngestItem): string[] {
  const explicit = metadataString(item, "thumbnail_url");
  const id = youtubeIdFromSource(item.source_url);
  const highRes = id
    ? ["maxresdefault", "sddefault", "hqdefault"].map((name) => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/${name}.jpg`)
    : [];
  return [...highRes, ...(explicit && !highRes.includes(explicit) ? [explicit] : [])];
}

async function fetchBytes(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`asset fetch ${res.status} for ${url}`);
  const contentType = res.headers.get("content-type")?.split(";")[0] || "application/octet-stream";
  return { bytes: new Uint8Array(await res.arrayBuffer()), contentType };
}

async function storeAsset(
  itemId: string,
  kind: AssetKind,
  bytes: Uint8Array,
  contentType: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  const stored = await putBlobContentAddressed(bytes, contentType);
  await createItemAsset({
    item_id: itemId,
    kind,
    storage_key: stored.storage_key,
    content_type: contentType,
    byte_size: stored.byte_size,
    metadata,
  });
}

async function thumbnailImage(bytes: Uint8Array, contentType: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!contentType.startsWith("image/") || contentType === "image/jpeg") return { bytes, contentType };
  const dir = await mkdtemp(join(tmpdir(), "nf-thumb-"));
  try {
    const inPath = join(dir, "in");
    const outPath = join(dir, "thumb.jpg");
    await Bun.write(inPath, bytes);
    const p = Bun.spawn(["magick", inPath, "-auto-orient", "-thumbnail", "640x360>", outPath], { stdout: "pipe", stderr: "pipe" });
    const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`magick thumbnail failed: ${stderr.slice(0, 160)}`);
    return { bytes: new Uint8Array(await readFile(outPath)), contentType: "image/jpeg" };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function screenshotUrl(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const dir = await mkdtemp(join(tmpdir(), "nf-shot-"));
  try {
    const outPath = join(dir, "shot.png");
    const p = Bun.spawn(
      ["chromium", "--headless", "--disable-gpu", "--no-sandbox", "--window-size=1280,800", `--screenshot=${outPath}`, url],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`chromium screenshot failed: ${stderr.slice(0, 160)}`);
    return { bytes: new Uint8Array(await readFile(outPath)), contentType: "image/png" };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function deriveMediaAssets(itemId: string, item: IngestItem): Promise<void> {
  try {
    if (item.kind === "video") {
      const candidates = youtubeThumbnailCandidates(item);
      for (const thumbnailUrl of candidates) {
        try {
          const image = await fetchBytes(thumbnailUrl);
          await storeAsset(itemId, "thumbnail", image.bytes, image.contentType, { source: item.connector ?? "provider", source_url: thumbnailUrl });
          return;
        } catch {
          continue;
        }
      }
      return;
    }

    if (item.kind === "image") {
      const source = item.blob ? { bytes: item.blob.bytes, contentType: item.blob.contentType } : item.source_url ? await fetchBytes(item.source_url) : null;
      if (!source || !source.contentType.startsWith("image/")) return;
      await storeAsset(itemId, "original", source.bytes, source.contentType, { source: item.connector ?? "image", source_url: item.source_url ?? null });
      const thumb = await thumbnailImage(source.bytes, source.contentType);
      await storeAsset(itemId, "thumbnail", thumb.bytes, thumb.contentType, { derived_from: "original" });
      return;
    }

    if (item.kind === "link" && item.source_url) {
      const shot = await screenshotUrl(item.source_url);
      const thumb = await thumbnailImage(shot.bytes, shot.contentType);
      await storeAsset(itemId, "screenshot", thumb.bytes, thumb.contentType, { source_url: item.source_url });
    }
  } catch (e) {
    console.warn(`media asset derivation skipped for ${itemId}: ${(e as Error).message}`);
  }
}
