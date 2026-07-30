# Ingest Media Assets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store images, screenshots, and thumbnails in Garage/S3 during ingest while keeping provider videos, especially YouTube, as provider-playback URLs, and expose those assets to Ideas and Workspace.

**Architecture:** Add a small `item_assets` persistence layer beside existing `items`. Ingest remains text-first, then best-effort media derivative generation stores S3-backed assets and records them in Postgres. API hydration exposes asset URLs, and frontend helpers choose S3 assets for visuals while video playback uses provider URLs.

**Tech Stack:** Bun, TypeScript, Postgres migrations, Garage/S3 via `@aws-sdk/client-s3`, Chromium CLI for link screenshots, ImageMagick `magick` CLI for thumbnails, vanilla TypeScript frontend.

## Global Constraints

- Do not store YouTube/provider video blobs in S3/Garage.
- Store images, screenshots, and thumbnails in S3/Garage during ingest when derivation succeeds.
- Asset generation failures must not fail ingest.
- Persist media references server-side, not localStorage.
- Existing sensitive-item exclusion must remain server-side.
- Keep existing Never Forget frontend style and no new frontend framework.
- Tests must be written before production code and observed failing before implementation.
- Browser-visible QA remains required for UI behavior before final completion.

---

## File Structure

- Create `server/migrations/006_item_assets.sql`: item asset table and indexes.
- Create `server/src/assets/repo.ts`: database types and CRUD/read helpers for `item_assets`.
- Create `server/src/assets/urls.ts`: URL construction helpers for API-exposed asset URLs.
- Modify `server/src/store/garage.ts`: add `putBlobContentAddressed` and `getBlobWithType` helpers.
- Create `server/src/ingest/media-assets.ts`: ingest-time media derivative generation.
- Modify `server/src/ingest/ingest.ts`: call media derivative generation after item insert.
- Modify `server/src/ingest/youtube.ts`: include YouTube thumbnail URL in metadata.
- Modify `server/src/items/list.ts`: include item assets in item summaries.
- Modify `server/src/items/get.ts`: include item assets in detail payload.
- Modify `server/src/workspaces/repo.ts`: include assets in workspace card hydration and item refs.
- Modify `server/src/routes/server.ts`: add asset streaming route.
- Create `server/assets.test.ts`: repo, URL, storage, and ingest derivative tests.
- Modify `server/workspaces.test.ts`: assert workspace hydration includes assets.
- Modify `src/workspace-utils.ts`: add media selection and transcript sync helpers.
- Modify `src/workspace-utils.test.ts`: helper tests.
- Modify `src/workspace.ts`: render image/link/video card visuals from assets and provider playback URLs.
- Modify `src/style.css`: media thumbnail/card styles.

---

### Task 1: Asset persistence and S3 helpers

**Files:**
- Create: `server/migrations/006_item_assets.sql`
- Create: `server/src/assets/repo.ts`
- Create: `server/src/assets/urls.ts`
- Modify: `server/src/store/garage.ts`
- Test: `server/assets.test.ts`

**Interfaces:**
- Produces:
  - `type ItemAsset`
  - `type NewItemAsset`
  - `createItemAsset(asset: NewItemAsset): Promise<ItemAsset>`
  - `listItemAssets(itemId: string): Promise<ItemAsset[]>`
  - `findItemAsset(itemId: string, kind: string): Promise<ItemAsset | null>`
  - `assetUrl(assetId: string): string`
  - `putBlobContentAddressed(body: Uint8Array, contentType: string): Promise<{ storage_key: string; byte_size: number }>`

- [ ] **Step 1: Write failing repo and URL tests**

Append to new `server/assets.test.ts`:

```ts
import { expect, mock, test, beforeEach } from "bun:test";

const calls: { sql: string; params: unknown[] }[] = [];

beforeEach(() => calls.splice(0));

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("INSERT INTO item_assets")) {
      return [{
        id: "asset1",
        item_id: params[0],
        kind: params[1],
        storage_key: params[2],
        content_type: params[3],
        width: params[4] ?? null,
        height: params[5] ?? null,
        byte_size: params[6] ?? null,
        metadata: params[7] ?? {},
        created_at: "2026-07-29T00:00:00.000Z",
      }];
    }
    if (sql.includes("FROM item_assets") && sql.includes("kind = $2")) {
      return [{ id: "asset1", item_id: params[0], kind: params[1], storage_key: "assets/sha256/abc", content_type: "image/jpeg", width: 320, height: 180, byte_size: 1234, metadata: {}, created_at: "2026-07-29T00:00:00.000Z" }];
    }
    if (sql.includes("FROM item_assets")) {
      return [{ id: "asset1", item_id: params[0], kind: "thumbnail", storage_key: "assets/sha256/abc", content_type: "image/jpeg", width: 320, height: 180, byte_size: 1234, metadata: {}, created_at: "2026-07-29T00:00:00.000Z" }];
    }
    return [];
  },
}));

test("createItemAsset inserts S3-backed asset metadata", async () => {
  const { createItemAsset } = await import("./src/assets/repo.ts");
  const asset = await createItemAsset({ item_id: "item1", kind: "thumbnail", storage_key: "assets/sha256/abc", content_type: "image/jpeg", width: 320, height: 180, byte_size: 1234, metadata: { source: "youtube" } });
  expect(asset.id).toBe("asset1");
  const insert = calls.findLast((call) => call.sql.includes("INSERT INTO item_assets"));
  expect(insert?.params).toEqual(["item1", "thumbnail", "assets/sha256/abc", "image/jpeg", 320, 180, 1234, { source: "youtube" }]);
});

test("listItemAssets and findItemAsset read assets by item", async () => {
  const { listItemAssets, findItemAsset } = await import("./src/assets/repo.ts");
  const all = await listItemAssets("item1");
  const thumb = await findItemAsset("item1", "thumbnail");
  expect(all[0].kind).toBe("thumbnail");
  expect(thumb?.content_type).toBe("image/jpeg");
});

test("assetUrl returns stable API URL", async () => {
  const { assetUrl } = await import("./src/assets/urls.ts");
  expect(assetUrl("asset1")).toBe("/v1/assets/asset1");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
bun test server/assets.test.ts
```

Expected: FAIL with module-not-found errors for `server/src/assets/repo.ts` and `server/src/assets/urls.ts`.

- [ ] **Step 3: Add migration**

Create `server/migrations/006_item_assets.sql`:

```sql
CREATE TABLE IF NOT EXISTS item_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'thumbnail', 'screenshot', 'frame')),
  storage_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  byte_size INTEGER,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS item_assets_item_kind_idx ON item_assets(item_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS item_assets_item_kind_storage_idx ON item_assets(item_id, kind, storage_key);
```

- [ ] **Step 4: Implement asset URL helper**

Create `server/src/assets/urls.ts`:

```ts
export function assetUrl(assetId: string): string {
  return `/v1/assets/${encodeURIComponent(assetId)}`;
}
```

- [ ] **Step 5: Implement asset repo**

Create `server/src/assets/repo.ts`:

```ts
import { q } from "../db/pool.ts";

export type AssetKind = "original" | "thumbnail" | "screenshot" | "frame";

export type ItemAsset = {
  id: string;
  item_id: string;
  kind: AssetKind;
  storage_key: string;
  content_type: string;
  width: number | null;
  height: number | null;
  byte_size: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type NewItemAsset = {
  item_id: string;
  kind: AssetKind;
  storage_key: string;
  content_type: string;
  width?: number | null;
  height?: number | null;
  byte_size?: number | null;
  metadata?: Record<string, unknown>;
};

export async function createItemAsset(asset: NewItemAsset): Promise<ItemAsset> {
  const rows = await q<ItemAsset>(
    `INSERT INTO item_assets(item_id, kind, storage_key, content_type, width, height, byte_size, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (item_id, kind, storage_key) DO UPDATE SET
       content_type = EXCLUDED.content_type,
       width = EXCLUDED.width,
       height = EXCLUDED.height,
       byte_size = EXCLUDED.byte_size,
       metadata = EXCLUDED.metadata
     RETURNING id, item_id, kind, storage_key, content_type, width, height, byte_size, metadata, created_at`,
    [asset.item_id, asset.kind, asset.storage_key, asset.content_type, asset.width ?? null, asset.height ?? null, asset.byte_size ?? null, asset.metadata ?? {}],
  );
  return rows[0];
}

export async function listItemAssets(itemId: string): Promise<ItemAsset[]> {
  return q<ItemAsset>(
    `SELECT id, item_id, kind, storage_key, content_type, width, height, byte_size, metadata, created_at
     FROM item_assets WHERE item_id = $1 ORDER BY created_at`,
    [itemId],
  );
}

export async function findItemAsset(itemId: string, kind: string): Promise<ItemAsset | null> {
  const rows = await q<ItemAsset>(
    `SELECT id, item_id, kind, storage_key, content_type, width, height, byte_size, metadata, created_at
     FROM item_assets WHERE item_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1`,
    [itemId, kind],
  );
  return rows[0] ?? null;
}

export async function getAssetForPublicRead(assetId: string): Promise<ItemAsset | null> {
  const rows = await q<ItemAsset>(
    `SELECT ia.id, ia.item_id, ia.kind, ia.storage_key, ia.content_type, ia.width, ia.height, ia.byte_size, ia.metadata, ia.created_at
     FROM item_assets ia
     JOIN items i ON i.id = ia.item_id
     WHERE ia.id = $1 AND i.sensitive = false`,
    [assetId],
  );
  return rows[0] ?? null;
}
```

- [ ] **Step 6: Add content-addressed S3 helper**

Modify `server/src/store/garage.ts` by importing `createHash` and adding this function below `putBlob`:

```ts
import { createHash } from "node:crypto";
```

```ts
export async function putBlobContentAddressed(body: Uint8Array, contentType: string): Promise<{ storage_key: string; byte_size: number }> {
  const hash = createHash("sha256").update(body).digest("hex");
  const storage_key = `assets/sha256/${hash}`;
  await putBlob(storage_key, body, contentType);
  return { storage_key, byte_size: body.byteLength };
}
```

- [ ] **Step 7: Run tests to verify Task 1 passes**

Run:

```bash
bun test server/assets.test.ts
```

Expected: PASS for the three tests added in Step 1.

- [ ] **Step 8: Commit Task 1**

```bash
git add server/migrations/006_item_assets.sql server/src/assets/repo.ts server/src/assets/urls.ts server/src/store/garage.ts server/assets.test.ts
git commit -m "feat: add item asset persistence"
```

---

### Task 2: Ingest-time media derivative generation

**Files:**
- Create: `server/src/ingest/media-assets.ts`
- Modify: `server/src/ingest/ingest.ts`
- Modify: `server/src/ingest/youtube.ts`
- Test: `server/assets.test.ts`

**Interfaces:**
- Consumes from Task 1:
  - `createItemAsset(...)`
  - `putBlobContentAddressed(...)`
- Produces:
  - `deriveMediaAssets(itemId: string, item: IngestItem): Promise<void>`
  - `youtubeToItem(...)` metadata includes `thumbnail_url`.

- [ ] **Step 1: Add failing YouTube derivative test**

Append to `server/assets.test.ts`:

```ts
test("deriveMediaAssets stores YouTube thumbnail without storing provider video", async () => {
  const putCalls: { key?: string; contentType?: string; bytes: number }[] = [];
  mock.module("./src/store/garage.ts", () => ({
    putBlobContentAddressed: async (body: Uint8Array, contentType: string) => {
      putCalls.push({ contentType, bytes: body.byteLength });
      return { storage_key: "assets/sha256/thumb", byte_size: body.byteLength };
    },
  }));
  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } })) as typeof fetch;

  const { deriveMediaAssets } = await import("./src/ingest/media-assets.ts");
  await deriveMediaAssets("item-video", {
    kind: "video",
    connector: "youtube",
    title: "Video",
    source_url: "https://www.youtube.com/watch?v=abc123",
    metadata: { thumbnail_url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg" },
    transcript: [],
  });

  expect(putCalls).toEqual([{ contentType: "image/jpeg", bytes: 3 }]);
  const insert = calls.findLast((call) => call.sql.includes("INSERT INTO item_assets"));
  expect(insert?.params[0]).toBe("item-video");
  expect(insert?.params[1]).toBe("thumbnail");
  expect(insert?.params[2]).toBe("assets/sha256/thumb");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
bun test server/assets.test.ts --grep "deriveMediaAssets stores YouTube thumbnail"
```

Expected: FAIL with module-not-found for `server/src/ingest/media-assets.ts`.

- [ ] **Step 3: Implement thumbnail URL derivation and media generator**

Create `server/src/ingest/media-assets.ts`:

```ts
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

function youtubeThumbnailFromSource(sourceUrl?: string | null): string | null {
  if (!sourceUrl) return null;
  const match = sourceUrl.match(/[?&]v=([^&]+)/) ?? sourceUrl.match(/youtu\.be\/([^?]+)/);
  const id = match?.[1];
  return id ? `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg` : null;
}

async function fetchBytes(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`asset fetch ${res.status} for ${url}`);
  const contentType = res.headers.get("content-type")?.split(";")[0] || "application/octet-stream";
  return { bytes: new Uint8Array(await res.arrayBuffer()), contentType };
}

async function storeAsset(itemId: string, kind: AssetKind, bytes: Uint8Array, contentType: string, metadata: Record<string, unknown>): Promise<void> {
  const stored = await putBlobContentAddressed(bytes, contentType);
  await createItemAsset({ item_id: itemId, kind, storage_key: stored.storage_key, content_type: contentType, byte_size: stored.byte_size, metadata });
}

async function thumbnailImage(bytes: Uint8Array, contentType: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!contentType.startsWith("image/")) return { bytes, contentType };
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
    const p = Bun.spawn(["chromium", "--headless", "--disable-gpu", "--no-sandbox", "--window-size=1280,800", `--screenshot=${outPath}`, url], { stdout: "pipe", stderr: "pipe" });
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
      const thumbnailUrl = metadataString(item, "thumbnail_url") ?? youtubeThumbnailFromSource(item.source_url);
      if (!thumbnailUrl) return;
      const image = await fetchBytes(thumbnailUrl);
      await storeAsset(itemId, "thumbnail", image.bytes, image.contentType, { source: item.connector ?? "provider", source_url: thumbnailUrl });
      return;
    }

    if (item.kind === "image") {
      const source = item.blob ? { bytes: item.blob.bytes, contentType: item.blob.contentType } : item.source_url ? await fetchBytes(item.source_url) : null;
      if (!source) return;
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
```

- [ ] **Step 4: Add YouTube metadata thumbnail URL**

Modify `server/src/ingest/youtube.ts` in `youtubeToItem` metadata object to include:

```ts
thumbnail_url: `https://i.ytimg.com/vi/${rec.videoId}/hqdefault.jpg`,
```

Place it next to `video_id`.

- [ ] **Step 5: Wire derivative generation into ingest**

Modify `server/src/ingest/ingest.ts` imports:

```ts
import { deriveMediaAssets } from "./media-assets.ts";
```

After item insert and before chunk embedding loop, add:

```ts
await deriveMediaAssets(itemId, item);
```

Keep this call after `itemId` exists so asset rows can reference the item. The helper already catches and logs failures so ingest continues.

- [ ] **Step 6: Run YouTube derivative test to verify pass**

Run:

```bash
bun test server/assets.test.ts --grep "deriveMediaAssets stores YouTube thumbnail"
```

Expected: PASS.

- [ ] **Step 7: Add and verify image derivative test**

Append to `server/assets.test.ts`:

```ts
test("deriveMediaAssets stores image original and thumbnail", async () => {
  calls.splice(0);
  const { deriveMediaAssets } = await import("./src/ingest/media-assets.ts");
  await deriveMediaAssets("item-image", {
    kind: "image",
    connector: "arena",
    title: "Image",
    blob: { bytes: new Uint8Array([255, 216, 255, 217]), contentType: "image/jpeg" },
    text: "image summary",
  });
  const kinds = calls.filter((call) => call.sql.includes("INSERT INTO item_assets")).map((call) => call.params[1]);
  expect(kinds).toContain("original");
  expect(kinds).toContain("thumbnail");
});
```

Run:

```bash
bun test server/assets.test.ts --grep "deriveMediaAssets stores image original"
```

Expected: PASS. If ImageMagick cannot parse the tiny JPEG fixture, adjust the fixture to fetch a real local/public test image in this test; do not remove thumbnail behavior.

- [ ] **Step 8: Commit Task 2**

```bash
git add server/src/ingest/media-assets.ts server/src/ingest/ingest.ts server/src/ingest/youtube.ts server/assets.test.ts
git commit -m "feat: derive ingest media assets"
```

---

### Task 3: Asset API exposure and streaming

**Files:**
- Modify: `server/src/items/list.ts`
- Modify: `server/src/items/get.ts`
- Modify: `server/src/routes/server.ts`
- Modify: `server/src/store/garage.ts`
- Test: `server/assets.test.ts`

**Interfaces:**
- Consumes:
  - `getAssetForPublicRead(assetId)`
  - `assetUrl(assetId)`
  - `getBlob(key)`
- Produces:
  - `ItemAssetSummary`
  - `GET /v1/assets/:assetId`

- [ ] **Step 1: Write failing item API asset summary test**

Append to `server/assets.test.ts`:

```ts
test("asset summaries expose URL without storage key", async () => {
  const { summarizeAssets } = await import("./src/items/list.ts");
  const summaries = summarizeAssets([{ id: "asset1", kind: "thumbnail", storage_key: "assets/sha256/abc", content_type: "image/jpeg", width: 320, height: 180 }]);
  expect(summaries).toEqual([{ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 }]);
  expect(JSON.stringify(summaries)).not.toContain("storage_key");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
bun test server/assets.test.ts --grep "asset summaries expose URL"
```

Expected: FAIL because `summarizeAssets` is not exported.

- [ ] **Step 3: Add shared asset summary type/helper to `server/src/items/list.ts`**

Modify `server/src/items/list.ts`:

```ts
import { assetUrl } from "../assets/urls.ts";
```

Add near the top:

```ts
export type ItemAssetSummary = {
  id: string;
  kind: string;
  url: string;
  content_type: string;
  width: number | null;
  height: number | null;
};

type AssetRow = {
  id: string;
  kind: string;
  storage_key?: string;
  content_type: string;
  width: number | null;
  height: number | null;
};

export function summarizeAssets(rows: AssetRow[] | null | undefined): ItemAssetSummary[] {
  return (rows ?? []).map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    url: assetUrl(asset.id),
    content_type: asset.content_type,
    width: asset.width,
    height: asset.height,
  }));
}
```

Extend `ItemSummary`:

```ts
assets: ItemAssetSummary[];
```

Change the query SELECT to include:

```sql
       COALESCE(a.assets, '[]'::jsonb) AS assets
```

Add this lateral join after the chunks lateral join:

```sql
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object(
         'id', ia.id,
         'kind', ia.kind,
         'content_type', ia.content_type,
         'width', ia.width,
         'height', ia.height
       ) ORDER BY ia.created_at) AS assets
       FROM item_assets ia
       WHERE ia.item_id = i.id
     ) a ON true
```

After the `q<ItemSummary>` call returns, map rows through `summarizeAssets` if Postgres JSON comes back as raw asset rows. Keep the public payload free of `storage_key`.

- [ ] **Step 4: Add assets to item detail**

Modify `server/src/items/get.ts` imports:

```ts
import { listItemAssets } from "../assets/repo.ts";
import { summarizeAssets, type ItemAssetSummary } from "./list.ts";
```

Extend `ItemDetail`:

```ts
assets: ItemAssetSummary[];
```

Before return in `getItem`, add:

```ts
const assets = summarizeAssets(await listItemAssets(id));
```

Add `assets` to returned object.

- [ ] **Step 5: Add asset streaming route**

Modify `server/src/store/garage.ts` by adding:

```ts
export async function getBlobWithType(key: string, fallbackContentType: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const bytes = await getBlob(key);
  return { bytes, contentType: fallbackContentType };
}
```

Modify `server/src/routes/server.ts` imports:

```ts
import { getAssetForPublicRead } from "../assets/repo.ts";
import { getBlobWithType } from "../store/garage.ts";
```

Add before item detail route:

```ts
    // GET /v1/assets/:assetId
    const assetMatch = pathname.match(/^\/v1\/assets\/([^/]+)$/);
    if (req.method === "GET" && assetMatch) {
      const asset = await getAssetForPublicRead(decodeURIComponent(assetMatch[1]));
      if (!asset) return json({ error: "not found" }, 404);
      const blob = await getBlobWithType(asset.storage_key, asset.content_type);
      return new Response(blob.bytes, {
        headers: {
          "content-type": blob.contentType,
          "cache-control": "private, max-age=3600",
        },
      });
    }
```

- [ ] **Step 6: Run asset API tests**

Run:

```bash
bun test server/assets.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit Task 3**

```bash
git add server/src/items/list.ts server/src/items/get.ts server/src/routes/server.ts server/src/store/garage.ts server/assets.test.ts
git commit -m "feat: expose item media assets"
```

---

### Task 4: Workspace card asset hydration

**Files:**
- Modify: `server/src/workspaces/repo.ts`
- Modify: `server/workspaces.test.ts`

**Interfaces:**
- Consumes:
  - `item_assets` table rows
  - `/v1/assets/:assetId` URL convention
- Produces:
  - workspace card `item.assets` array
  - `WorkspaceItemRef.assets` array

- [ ] **Step 1: Write failing workspace asset hydration assertion**

Modify the mock card response in `server/workspaces.test.ts` so `item` includes assets in expected behavior after implementation. Add this assertion to `getWorkspace returns workspace with hydrated cards`:

```ts
  expect(detail?.cards[0].item?.assets?.[0]).toEqual({ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 });
```

Also update the mock branch for `FROM workspace_cards wc` to return:

```ts
item: { connector: "youtube", source_url: "https://youtube.com/watch?v=x", preview: "leader election", assets: [{ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 }] },
```

This test will still pass unless the repo SQL includes assets. Add SQL assertion:

```ts
  const query = calls.findLast((call) => call.sql.includes("FROM workspace_cards wc"));
  expect(query?.sql).toContain("item_assets");
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
bun test server/workspaces.test.ts --grep "getWorkspace returns workspace with hydrated cards"
```

Expected: FAIL because workspace card SQL does not contain `item_assets`.

- [ ] **Step 3: Hydrate assets in `listCards`**

Modify `server/src/workspaces/repo.ts` to import:

```ts
import { assetUrl } from "../assets/urls.ts";
```

Add a helper near the top:

```ts
function assetsSql(alias = "ia"): string {
  return `COALESCE(jsonb_agg(jsonb_build_object(
    'id', ${alias}.id,
    'kind', ${alias}.kind,
    'url', '/v1/assets/' || ${alias}.id,
    'content_type', ${alias}.content_type,
    'width', ${alias}.width,
    'height', ${alias}.height
  ) ORDER BY ${alias}.created_at) FILTER (WHERE ${alias}.id IS NOT NULL), '[]'::jsonb)`;
}
```

In `listCards`, replace the `jsonb_build_object` for `item` with one that includes assets:

```sql
       CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
         'connector', i.connector,
         'source_url', i.source_url,
         'preview', c.text,
         'assets', a.assets
       ) END AS item
```

Add lateral join:

```sql
     LEFT JOIN LATERAL (
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         'id', ia.id,
         'kind', ia.kind,
         'url', '/v1/assets/' || ia.id,
         'content_type', ia.content_type,
         'width', ia.width,
         'height', ia.height
       ) ORDER BY ia.created_at) FILTER (WHERE ia.id IS NOT NULL), '[]'::jsonb) AS assets
       FROM item_assets ia
       WHERE ia.item_id = i.id
     ) a ON true
```

Remove unused `assetUrl` import if not used after choosing the SQL concatenation approach.

- [ ] **Step 4: Hydrate assets in `getWorkspaceItemRef`**

Extend `WorkspaceItemRef` type with:

```ts
assets: { id: string; kind: string; url: string; content_type: string; width: number | null; height: number | null }[];
```

Modify its query to include the same lateral `item_assets` aggregation and select `a.assets`.

- [ ] **Step 5: Run workspace tests**

Run:

```bash
bun test server/workspaces.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 4**

```bash
git add server/src/workspaces/repo.ts server/workspaces.test.ts
git commit -m "feat: hydrate workspace media assets"
```

---

### Task 5: Frontend media selection and transcript sync helpers

**Files:**
- Modify: `src/workspace-utils.ts`
- Modify: `src/workspace-utils.test.ts`

**Interfaces:**
- Produces:
  - `type UiAsset`
  - `visualAssetUrl(assets: UiAsset[], preferred?: string[]): string | null`
  - `videoPlaybackUrl(sourceUrl: string | null | undefined): string | null`
  - `youtubeEmbedUrl(sourceUrl: string | null | undefined): string | null`
  - `activeTranscriptIndex(cues: { s: number; e?: number }[], time: number): number`

- [ ] **Step 1: Write failing helper tests**

Append to `src/workspace-utils.test.ts`:

```ts
import { activeTranscriptIndex, visualAssetUrl, videoPlaybackUrl, youtubeEmbedUrl } from "./workspace-utils";

test("chooses S3 visual assets before provider placeholders", () => {
  const assets = [
    { id: "a1", kind: "screenshot", url: "/v1/assets/a1", content_type: "image/png", width: 640, height: 360 },
    { id: "a2", kind: "thumbnail", url: "/v1/assets/a2", content_type: "image/jpeg", width: 320, height: 180 },
  ];
  expect(visualAssetUrl(assets, ["thumbnail", "screenshot"])).toBe("/v1/assets/a2");
  expect(visualAssetUrl([], ["thumbnail"])).toBeNull();
});

test("uses provider URLs for video playback and YouTube embedding", () => {
  expect(videoPlaybackUrl("https://www.youtube.com/watch?v=abc123")).toBe("https://www.youtube.com/watch?v=abc123");
  expect(youtubeEmbedUrl("https://www.youtube.com/watch?v=abc123")).toBe("https://www.youtube.com/embed/abc123?enablejsapi=1");
  expect(youtubeEmbedUrl("https://youtu.be/abc123?t=10")).toBe("https://www.youtube.com/embed/abc123?enablejsapi=1");
  expect(videoPlaybackUrl(null)).toBeNull();
});

test("finds active transcript cue from playback time", () => {
  const cues = [{ s: 0, e: 10 }, { s: 10, e: 20 }, { s: 25 }];
  expect(activeTranscriptIndex(cues, 4)).toBe(0);
  expect(activeTranscriptIndex(cues, 12)).toBe(1);
  expect(activeTranscriptIndex(cues, 30)).toBe(2);
  expect(activeTranscriptIndex([], 30)).toBe(-1);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
bun test src/workspace-utils.test.ts
```

Expected: FAIL because the new exports do not exist.

- [ ] **Step 3: Implement helper functions**

Add to `src/workspace-utils.ts`:

```ts
export type UiAsset = {
  id: string;
  kind: string;
  url: string;
  content_type: string;
  width: number | null;
  height: number | null;
}

export function visualAssetUrl(assets: UiAsset[] | null | undefined, preferred: string[] = ['thumbnail', 'screenshot', 'original', 'frame']): string | null {
  const list = assets ?? [];
  for (const kind of preferred) {
    const found = list.find((asset) => asset.kind === kind && asset.url);
    if (found) return found.url;
  }
  return list[0]?.url ?? null;
}

export function videoPlaybackUrl(sourceUrl: string | null | undefined): string | null {
  return sourceUrl && /^https?:\/\//i.test(sourceUrl) ? sourceUrl : null;
}

function youtubeId(sourceUrl: string | null | undefined): string | null {
  if (!sourceUrl) return null;
  const direct = sourceUrl.match(/[?&]v=([^&]+)/);
  if (direct?.[1]) return direct[1];
  const short = sourceUrl.match(/youtu\.be\/([^?&/]+)/);
  if (short?.[1]) return short[1];
  return null;
}

export function youtubeEmbedUrl(sourceUrl: string | null | undefined): string | null {
  const id = youtubeId(sourceUrl);
  return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}?enablejsapi=1` : null;
}

export function activeTranscriptIndex(cues: { s: number; e?: number }[], time: number): number {
  if (!cues.length) return -1;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const end = cue.e ?? cues[i + 1]?.s ?? Number.POSITIVE_INFINITY;
    if (time >= cue.s && time < end) return i;
  }
  return time >= cues[cues.length - 1].s ? cues.length - 1 : -1;
}
```

- [ ] **Step 4: Run frontend helper tests**

Run:

```bash
bun test src/workspace-utils.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit Task 5**

```bash
git add src/workspace-utils.ts src/workspace-utils.test.ts
git commit -m "feat: choose workspace media assets"
```

---

### Task 6: Workspace and Ideas UI media rendering

**Files:**
- Modify: `src/workspace.ts`
- Modify: `src/style.css`
- Modify: `src/item.ts` or `src/main.ts` if Ideas rendering lives there after inspection
- Test: `bun test src/workspace-utils.test.ts` plus browser QA

**Interfaces:**
- Consumes:
  - `visualAssetUrl(...)`
  - `youtubeEmbedUrl(...)`
  - `videoPlaybackUrl(...)`
  - Workspace card `item.assets`

- [ ] **Step 1: Inspect Ideas renderer location**

Run:

```bash
rg -n "fetch\('/v1/items|/v1/items|render.*item|kind.*video|kind.*image|kind.*link" src *.html
```

Expected: identify whether Ideas cards are rendered in `src/item.ts`, `src/main.ts`, or another existing file.

- [ ] **Step 2: Update workspace imports and types**

Modify `src/workspace.ts` imports from `workspace-utils.ts` to include:

```ts
visualAssetUrl,
youtubeEmbedUrl,
videoPlaybackUrl,
type UiAsset,
```

Extend the item type on `WorkspaceCard` to include:

```ts
assets?: UiAsset[]
```

- [ ] **Step 3: Update workspace card rendering**

In `renderCardContent(card)`, compute:

```ts
const assets = card.item?.assets ?? [];
const visual = visualAssetUrl(assets, card.kind === 'link' ? ['screenshot', 'thumbnail'] : ['thumbnail', 'screenshot', 'original', 'frame']);
const embed = card.kind === 'video' ? youtubeEmbedUrl(card.item?.source_url) : null;
const playback = card.kind === 'video' ? videoPlaybackUrl(card.item?.source_url) : null;
```

For video full mode, render provider embed when available:

```ts
if (card.kind === 'video' && card.mode === 'full') {
  const poster = visual ? `<img class="media-thumb" src="${escapeHtml(visual)}" alt="" />` : `<div class="vposter">▶</div>`;
  const player = embed
    ? `<iframe class="yt-player" src="${escapeHtml(embed)}" title="${escapeHtml(card.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`
    : poster;
  return `<div class="video-card">${player}<div class="video-source">${playback ? `<a href="${escapeHtml(playback)}" target="_blank" rel="noopener">open provider</a>` : 'no provider url'}</div></div>`;
}
```

For image/link modes, render visual asset if present before fallback body:

```ts
if ((card.kind === 'image' || card.kind === 'link') && visual) {
  return `<div class="asset-card"><img class="media-thumb" src="${escapeHtml(visual)}" alt="" /><div class="asset-title">${escapeHtml(card.title)}</div></div>`;
}
```

Keep existing fallback behavior for missing assets.

- [ ] **Step 4: Add media CSS**

Append to workspace section in `src/style.css`:

```css
.media-thumb {
  display: block;
  width: 100%;
  height: 100%;
  max-height: 240px;
  object-fit: cover;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: rgba(255,255,255,.05);
}

.asset-card { display: grid; gap: 8px; }
.asset-title { font: 11px/1.35 var(--mono); color: var(--muted); }
.video-card { display: grid; gap: 8px; }
.yt-player { width: 100%; height: 220px; border: 1px solid var(--line); border-radius: 2px; background: #000; }
.video-source { font: 10px/1 var(--mono); text-transform: uppercase; letter-spacing: .08em; }
.video-source a { color: var(--orange); text-decoration: none; }
```

- [ ] **Step 5: Update Ideas rendering**

In the Ideas renderer file identified in Step 1, add the same simple selection behavior:

```ts
import { visualAssetUrl } from './workspace-utils'
```

When rendering each item, compute:

```ts
const visual = visualAssetUrl(item.assets ?? [], item.kind === 'link' ? ['screenshot', 'thumbnail'] : ['thumbnail', 'original'])
```

If `visual` exists, include:

```ts
<img class="idea-thumb" src="${escapeHtml(visual)}" alt="" />
```

Add CSS:

```css
.idea-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border: 1px solid var(--line);
  border-radius: 2px;
  margin-bottom: 8px;
}
```

Use the project’s existing HTML escaping helper if the file has one. If it does not, reuse `escapeHtml` from `src/workspace-utils.ts`.

- [ ] **Step 6: Run frontend tests and build**

Run:

```bash
bun test src/workspace-utils.test.ts
bun run build
```

Expected: helper tests PASS and Vite build succeeds.

- [ ] **Step 7: Commit Task 6**

```bash
git add src/workspace.ts src/style.css src/item.ts src/main.ts src/workspace-utils.ts
git commit -m "feat: render media assets in workspace and ideas"
```

Only add `src/item.ts` or `src/main.ts` if actually modified.

---

### Task 7: Transcript sync against YouTube playback time

**Files:**
- Modify: `src/workspace.ts`
- Modify: `src/style.css`
- Test: `src/workspace-utils.test.ts` from Task 5, browser QA for actual YouTube player behavior

**Interfaces:**
- Consumes:
  - `activeTranscriptIndex(...)`
  - timestamp cues from item chunks or existing transcript data

- [ ] **Step 1: Confirm available cue data in workspace card API**

Run:

```bash
bun - <<'TS'
const r = await fetch('http://localhost:8787/v1/workspaces').catch(() => null);
console.log(r ? 'backend reachable' : 'backend not running');
TS
```

If backend is not running, start it for manual inspection later with `bun run serve`. For implementation, inspect `WorkspaceCard.item.preview` and metadata shape in `src/workspace.ts`.

- [ ] **Step 2: Replace fixed demo transcript where real cues exist**

In `src/workspace.ts`, keep existing `SUB_LINES` fallback, but add:

```ts
function transcriptLines(card: WorkspaceCard): { s: number; e?: number; tc: string; t: string }[] {
  const cues = card.metadata?.transcript;
  if (Array.isArray(cues)) {
    return cues
      .filter((cue): cue is { s: number; e?: number; t: string } => typeof cue?.s === 'number' && typeof cue?.t === 'string')
      .map((cue) => ({ s: cue.s, e: cue.e, tc: formatTime(cue.s), t: cue.t }));
  }
  return SUB_LINES;
}
```

- [ ] **Step 3: Add player time polling hook**

In `src/workspace.ts`, add module state:

```ts
let transcriptTimer = 0;
```

After `renderNodes()` completes, call:

```ts
syncVisibleTranscripts();
```

Add function:

```ts
function syncVisibleTranscripts() {
  clearInterval(transcriptTimer);
  transcriptTimer = window.setInterval(() => {
    document.querySelectorAll<HTMLElement>('.node.video .transcript[data-card-id]').forEach((pane) => {
      const card = state.cards.find((c) => c.id === pane.dataset.cardId);
      if (!card) return;
      const iframe = document.querySelector<HTMLIFrameElement>(`.node[data-id="${card.id}"] iframe.yt-player`);
      if (!iframe) return;
      // First slice: provider playback is embedded; exact YouTube IFrame API wiring can replace this simulated data attribute.
      const time = Number(iframe.dataset.time ?? '0');
      const lines = transcriptLines(card);
      const active = activeTranscriptIndex(lines, time);
      pane.querySelectorAll<HTMLElement>('.tline').forEach((line, index) => line.classList.toggle('active', index === active));
    });
  }, 500);
}
```

This preserves current UI and prepares a stable DOM contract. In the same task, if the existing code already has a custom mock player time, update `iframe.dataset.time` from that playhead. Full YouTube IFrame API script loading can be added in a follow-up if browser QA shows postMessage control is needed.

- [ ] **Step 4: Mark transcript pane with card id**

Where transcript HTML is rendered, use:

```html
<div class="transcript" data-card-id="${card.id}">
```

Ensure each cue line has `.tline` and active state remains styled.

- [ ] **Step 5: Add active line style**

Add to `src/style.css`:

```css
.tline.active {
  border-color: var(--orange);
  background: rgba(255, 122, 24, .12);
  color: var(--text);
}
```

- [ ] **Step 6: Run frontend tests/build**

Run:

```bash
bun test src/workspace-utils.test.ts
bun run build
```

Expected: PASS and build succeeds.

- [ ] **Step 7: Commit Task 7**

```bash
git add src/workspace.ts src/style.css
git commit -m "feat: sync workspace transcript highlight"
```

---

### Task 8: Migration, live smoke, and browser QA

**Files:**
- Modify: `docs/PHASE_STATUS.yaml` only after QA result is known.
- Create or modify: `docs/phases/phase-004-workspace-v2/TEST_REPORT.md` or a new Phase 005 report if this work is tracked as a separate phase.

**Interfaces:**
- Verifies entire feature end-to-end.

- [ ] **Step 1: Run database migration**

Run:

```bash
bun run migrate
```

Expected includes:

```txt
applying migration 006_item_assets.sql
migrations up to date
```

If migration was already applied, expected output may only include `migrations up to date`.

- [ ] **Step 2: Run targeted tests**

Run:

```bash
bun test server/assets.test.ts server/workspaces.test.ts src/workspace-utils.test.ts src/workspace-errors.test.ts
```

Expected: all tests pass, 0 failures.

- [ ] **Step 3: Run server typecheck**

Run:

```bash
bunx --bun tsc -p server/tsconfig.json
```

Expected: exit code 0.

- [ ] **Step 4: Run frontend build**

Run:

```bash
bun run build
```

Expected: Vite build succeeds.

- [ ] **Step 5: Start services**

In separate terminals or background processes:

```bash
bun run serve
bun run dev
```

Confirm:

```bash
curl -s http://localhost:8787/health
curl -s http://localhost:5173/v1/workspaces | head -c 120
```

Expected:

```txt
{"ok":true}
```

and workspace JSON from the proxy.

- [ ] **Step 6: Ingest sample data to generate assets**

Run:

```bash
bun run seed:sample
```

Then inspect assets:

```bash
bun - <<'TS'
import { q, closePool } from './server/src/db/pool.ts';
const rows = await q(`select i.kind, ia.kind as asset_kind, ia.content_type, ia.byte_size from item_assets ia join items i on i.id = ia.item_id order by ia.created_at desc limit 20`);
console.log(JSON.stringify(rows, null, 2));
await closePool();
TS
```

Expected: at least one `video`/`thumbnail` asset and one `image` asset if sample image fetch succeeds. Link screenshot assets may be skipped with logged warning if Chromium/provider blocks the page.

- [ ] **Step 7: S3 bucket smoke**

Run:

```bash
bun - <<'TS'
import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { config } from './server/src/config.ts';
const client = new S3Client({ endpoint: config.garage.endpoint, region: config.garage.region, forcePathStyle: true, credentials: { accessKeyId: config.garage.accessKey, secretAccessKey: config.garage.secretKey } });
const out = await client.send(new ListObjectsV2Command({ Bucket: config.garage.bucket, Prefix: 'assets/sha256/', MaxKeys: 20 }));
console.log(JSON.stringify((out.Contents ?? []).map((o) => ({ Key: o.Key, Size: o.Size })), null, 2));
TS
```

Expected: non-empty list of `assets/sha256/...` objects.

- [ ] **Step 8: Asset endpoint smoke**

Run:

```bash
bun - <<'TS'
import { q, closePool } from './server/src/db/pool.ts';
const rows = await q<{ id: string }>(`select id from item_assets order by created_at desc limit 1`);
if (!rows[0]) throw new Error('no item assets');
const res = await fetch(`http://localhost:8787/v1/assets/${rows[0].id}`);
console.log(res.status, res.headers.get('content-type'), (await res.arrayBuffer()).byteLength);
await closePool();
TS
```

Expected: status `200`, image content type, byte length greater than 0.

- [ ] **Step 9: Browser QA checklist**

Open:

```txt
http://localhost:5173/
http://localhost:5173/workspace.html
```

Verify:

- Ideas list shows thumbnails for video/image/link items when assets exist.
- Workspace import results still load.
- Added video card shows cached thumbnail or YouTube embed.
- Video playback opens/uses provider URL, not `/v1/assets/...` as a video source.
- Image card visual comes from `/v1/assets/...`.
- Link card visual uses screenshot asset when present.
- Missing assets fall back to placeholders.
- Deleting workspace card does not delete source item or assets.
- Transcript cue click still seeks or selects the intended timestamp behavior.
- Transcript active highlight follows known playhead state where implemented.

- [ ] **Step 10: Update report/status**

Add fresh verification evidence to the appropriate phase report. If using Phase 004, update `docs/phases/phase-004-workspace-v2/TEST_REPORT.md`; if making a new phase, create `docs/phases/phase-005-ingest-media-assets/TEST_REPORT.md`.

Only update `docs/PHASE_STATUS.yaml` to complete after browser QA passes.

- [ ] **Step 11: Commit verification docs**

```bash
git add docs/PHASE_STATUS.yaml docs/phases/phase-004-workspace-v2/TEST_REPORT.md docs/phases/phase-005-ingest-media-assets/TEST_REPORT.md
git commit -m "docs: record media asset verification"
```

Only add files that exist and were modified.

---

## Self-Review

- Spec coverage: image originals, thumbnails, link screenshots, provider video playback, API exposure, workspace/ideas rendering, and timestamp transcript sync all map to tasks.
- Scope check: Real-time live caption ingestion remains explicitly out of scope. YouTube provider playback uses source URL/embed, not S3 video blobs.
- Placeholder scan: Plan avoids TBD/TODO language. Screenshot generation is concrete via `/usr/bin/chromium`; thumbnails are concrete via `magick`.
- Type consistency: `ItemAsset`, `ItemAssetSummary`, `UiAsset`, and asset URL fields are defined before use.
- Risk: tests that mock `server/src/store/garage.ts` in the same file as DB mocks may need splitting if Bun module cache interferes. If that happens, create `server/media-assets.test.ts` with the same test bodies and isolated mocks before importing `media-assets.ts`.
