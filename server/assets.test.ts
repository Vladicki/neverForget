import { beforeEach, expect, mock, test } from "bun:test";

const calls: { sql: string; params: unknown[] }[] = [];

beforeEach(() => calls.splice(0));

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("INSERT INTO item_assets")) {
      return [
        {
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
        },
      ];
    }
    if (sql.includes("FROM item_assets") && sql.includes("kind = $2")) {
      return [
        {
          id: "asset1",
          item_id: params[0],
          kind: params[1],
          storage_key: "assets/sha256/abc",
          content_type: "image/jpeg",
          width: 320,
          height: 180,
          byte_size: 1234,
          metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      ];
    }
    if (sql.includes("FROM item_assets")) {
      return [
        {
          id: "asset1",
          item_id: params[0],
          kind: "thumbnail",
          storage_key: "assets/sha256/abc",
          content_type: "image/jpeg",
          width: 320,
          height: 180,
          byte_size: 1234,
          metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      ];
    }
    return [];
  },
}));

test("createItemAsset inserts S3-backed asset metadata", async () => {
  const { createItemAsset } = await import("./src/assets/repo.ts");
  const asset = await createItemAsset({
    item_id: "item1",
    kind: "thumbnail",
    storage_key: "assets/sha256/abc",
    content_type: "image/jpeg",
    width: 320,
    height: 180,
    byte_size: 1234,
    metadata: { source: "youtube" },
  });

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

test("deriveMediaAssets stores YouTube thumbnail without storing provider video", async () => {
  const putCalls: { contentType: string; bytes: number }[] = [];
  mock.module("./src/store/garage.ts", () => ({
    putBlob: async (key: string) => key,
    getBlob: async () => new Uint8Array(),
    getBlobWithType: async (_key: string, contentType: string) => ({ bytes: new Uint8Array(), contentType }),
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

test("deriveMediaAssets prefers high-resolution YouTube thumbnails with fallback", async () => {
  calls.splice(0);
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("maxresdefault")) return new Response("missing", { status: 404 });
    if (url.includes("sddefault")) return new Response(new Uint8Array([9, 8, 7, 6]), { headers: { "content-type": "image/jpeg" } });
    return new Response(new Uint8Array([1]), { headers: { "content-type": "image/jpeg" } });
  }) as typeof fetch;

  const { deriveMediaAssets } = await import("./src/ingest/media-assets.ts");
  await deriveMediaAssets("item-video-hires", {
    kind: "video",
    connector: "youtube",
    title: "Video",
    source_url: "https://www.youtube.com/watch?v=abc123",
    metadata: {},
    transcript: [],
  });

  expect(urls).toEqual([
    "https://i.ytimg.com/vi/abc123/maxresdefault.jpg",
    "https://i.ytimg.com/vi/abc123/sddefault.jpg",
  ]);
  const insert = calls.findLast((call) => call.sql.includes("INSERT INTO item_assets"));
  expect(insert?.params[6]).toBe(4);
  expect(insert?.params[7]).toEqual({ source: "youtube", source_url: "https://i.ytimg.com/vi/abc123/sddefault.jpg" });
});

test("deriveMediaAssets stores image original and thumbnail", async () => {
  calls.splice(0);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>');
  const { deriveMediaAssets } = await import("./src/ingest/media-assets.ts");
  await deriveMediaAssets("item-image", {
    kind: "image",
    connector: "arena",
    title: "Image",
    blob: { bytes: svg, contentType: "image/svg+xml" },
    text: "image summary",
  });

  const kinds = calls.filter((call) => call.sql.includes("INSERT INTO item_assets")).map((call) => call.params[1]);
  expect(kinds).toContain("original");
  expect(kinds).toContain("thumbnail");
});

test("does not store fetched HTML as an image original", async () => {
  calls.splice(0);
  globalThis.fetch = (async () => new Response("<html></html>", { headers: { "content-type": "text/html" } })) as typeof fetch;

  const { deriveMediaAssets } = await import("./src/ingest/media-assets.ts");
  await deriveMediaAssets("item-image-html", {
    kind: "image",
    connector: "arena",
    title: "Image page",
    source_url: "https://www.are.na/block/13346548",
    text: "image summary",
  });

  const original = calls.find((call) => call.sql.includes("INSERT INTO item_assets") && call.params[1] === "original");
  expect(original).toBeUndefined();
});

test("asset summaries expose URL without storage key", async () => {
  const { summarizeAssets } = await import("./src/items/list.ts");
  const summaries = summarizeAssets([
    { id: "asset1", kind: "thumbnail", storage_key: "assets/sha256/abc", content_type: "image/jpeg", width: 320, height: 180 },
  ]);
  expect(summaries).toEqual([{ id: "asset1", kind: "thumbnail", url: "/v1/assets/asset1", content_type: "image/jpeg", width: 320, height: 180 }]);
  expect(JSON.stringify(summaries)).not.toContain("storage_key");
});
