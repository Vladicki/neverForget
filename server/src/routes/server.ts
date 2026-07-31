import { config } from "../config.ts";
import { search } from "../search/hybrid.ts";
import { getAssetForPublicRead } from "../assets/repo.ts";
import { getItem } from "../items/get.ts";
import { listItems } from "../items/list.ts";
import { getBlobWithType } from "../store/garage.ts";
import { listCollections, createCollection, addItems, removeItem, assignByTag } from "../collections/repo.ts";
import {
  listWorkspaces,
  createWorkspace,
  renameWorkspace,
  deleteWorkspace,
  getWorkspace,
  getWorkspaceItemRef,
  addCard,
  updateCard,
  deleteCard,
  addShape,
  updateShape,
  deleteShape,
  getWorkspaceSettings,
  saveWorkspaceSettings,
} from "../workspaces/repo.ts";
import type { SearchFilters } from "../search/types.ts";
import { handleAgentQuery } from "../agent/route.ts";
import { handleHarnessImportWeb, handleHarnessRun, handleHarnessSaveSelection } from "../harness/route.ts";
import { runConnector } from "../ingest/run.ts";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

const server = Bun.serve({
  port: config.server.port,
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    // POST /v1/search
    if (req.method === "POST" && pathname === "/v1/search") {
      const body = (await req.json().catch(() => ({}))) as { query?: string } & SearchFilters;
      if (!body.query) return json({ error: "query required" }, 400);
      const results = await search(body.query, body);
      return json({ results });
    }

    // GET /v1/items
    if (req.method === "GET" && pathname === "/v1/items") {
      const limit = Number(url.searchParams.get("limit") ?? 100);
      const collection = url.searchParams.get("collection") ?? undefined;
      const unfiled = url.searchParams.get("unfiled") === "true";
      return json({ items: await listItems(limit, collection, unfiled) });
    }

    // GET /v1/workspaces
    if (req.method === "GET" && pathname === "/v1/workspaces") {
      return json({ workspaces: await listWorkspaces() });
    }

    // POST /v1/workspaces  { name }
    if (req.method === "POST" && pathname === "/v1/workspaces") {
      const body = (await req.json().catch(() => ({}))) as { name?: string };
      if (!body.name?.trim()) return json({ error: "name required" }, 400);
      return json({ workspace: await createWorkspace(body.name.trim()) }, 201);
    }

    // GET /v1/workspaces/:id
    const workspaceMatch = pathname.match(/^\/v1\/workspaces\/([^/]+)$/);
    if (req.method === "GET" && workspaceMatch) {
      const workspace = await getWorkspace(workspaceMatch[1]);
      if (!workspace) return json({ error: "not found" }, 404);
      return json({ workspace });
    }

    // PATCH /v1/workspaces/:id  { name }
    if (req.method === "PATCH" && workspaceMatch) {
      const body = (await req.json().catch(() => ({}))) as { name?: string };
      if (!body.name?.trim()) return json({ error: "name required" }, 400);
      const workspace = await renameWorkspace(workspaceMatch[1], body.name.trim());
      if (!workspace) return json({ error: "not found" }, 404);
      return json({ workspace });
    }

    // DELETE /v1/workspaces/:id
    if (req.method === "DELETE" && workspaceMatch) {
      const ok = await deleteWorkspace(workspaceMatch[1]);
      if (!ok) return json({ error: "not found" }, 404);
      return json({ ok: true });
    }

    // GET /v1/workspaces/:id/settings
    const settingsMatch = pathname.match(/^\/v1\/workspaces\/([^/]+)\/settings$/);
    if (req.method === "GET" && settingsMatch) {
      if (!(await getWorkspace(settingsMatch[1]))) return json({ error: "not found" }, 404);
      return json({ settings: await getWorkspaceSettings(settingsMatch[1]) });
    }

    // PUT /v1/workspaces/:id/settings  { keymap }
    if (req.method === "PUT" && settingsMatch) {
      const body = (await req.json().catch(() => ({}))) as { keymap?: Record<string, string> };
      if (!body.keymap || typeof body.keymap !== "object") return json({ error: "keymap required" }, 400);
      if (!(await getWorkspace(settingsMatch[1]))) return json({ error: "not found" }, 404);
      return json({ settings: await saveWorkspaceSettings(settingsMatch[1], body.keymap) });
    }

    // POST /v1/workspaces/:id/cards  { item_id?, kind, mode?, title, x, y, w, h, z_index?, metadata? }
    const addCardMatch = pathname.match(/^\/v1\/workspaces\/([^/]+)\/cards$/);
    if (req.method === "POST" && addCardMatch) {
      const body = (await req.json().catch(() => ({}))) as {
        item_id?: string | null;
        kind?: string;
        mode?: string;
        title?: string;
        x?: number;
        y?: number;
        w?: number;
        h?: number;
        z_index?: number;
        metadata?: Record<string, unknown>;
      };
      if (!body.kind?.trim()) return json({ error: "kind required" }, 400);
      if (!body.title?.trim()) return json({ error: "title required" }, 400);
      const layout = [body.x, body.y, body.w, body.h];
      if (!layout.every((n) => typeof n === "number" && Number.isFinite(n))) {
        return json({ error: "x, y, w, h required" }, 400);
      }
      if (!(await getWorkspace(addCardMatch[1]))) return json({ error: "not found" }, 404);
      const item = body.item_id ? await getWorkspaceItemRef(body.item_id) : null;
      if (body.item_id && !item) return json({ error: "item not found" }, 404);
      const card = await addCard(addCardMatch[1], {
        item_id: body.item_id ?? null,
        kind: body.kind.trim(),
        mode: body.mode?.trim() || "card",
        title: item?.title ?? body.title.trim(),
        x: body.x!,
        y: body.y!,
        w: body.w!,
        h: body.h!,
        z_index: typeof body.z_index === "number" && Number.isFinite(body.z_index) ? body.z_index : 1,
        metadata: body.metadata ?? {},
      });
      return json({
        card: card && item ? {
          ...card,
          item: {
            connector: item.connector,
            source_url: item.source_url,
            preview: item.preview,
            assets: item.assets,
            transcript: item.transcript,
            chunks: item.chunks,
          },
        } : card,
      }, 201);
    }

    // PATCH /v1/workspaces/:id/cards/:cardId  { x?, y?, w?, h?, mode?, metadata? }
    const patchCardMatch = pathname.match(/^\/v1\/workspaces\/([^/]+)\/cards\/([^/]+)$/);
    if (req.method === "PATCH" && patchCardMatch) {
      const body = (await req.json().catch(() => ({}))) as {
        x?: number;
        y?: number;
        w?: number;
        h?: number;
        z_index?: number;
        mode?: string;
        metadata?: Record<string, unknown>;
      };
      const nums = [body.x, body.y, body.w, body.h, body.z_index].filter((n) => n !== undefined);
      if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return json({ error: "invalid layout" }, 400);
      const card = await updateCard(patchCardMatch[1], patchCardMatch[2], { ...body, mode: body.mode?.trim() || undefined });
      if (!card) return json({ error: "not found" }, 404);
      return json({ card });
    }

    // DELETE /v1/workspaces/:id/cards/:cardId
    if (req.method === "DELETE" && patchCardMatch) {
      const ok = await deleteCard(patchCardMatch[1], patchCardMatch[2]);
      if (!ok) return json({ error: "not found" }, 404);
      return json({ ok: true });
    }

    // POST /v1/workspaces/:id/shapes  { kind, attrs, z_index? }
    const addShapeMatch = pathname.match(/^\/v1\/workspaces\/([^/]+)\/shapes$/);
    if (req.method === "POST" && addShapeMatch) {
      const body = (await req.json().catch(() => ({}))) as { kind?: "rect" | "ellipse" | "line" | "arrow"; attrs?: Record<string, unknown>; z_index?: number };
      if (!body.kind || !["rect", "ellipse", "line", "arrow"].includes(body.kind)) return json({ error: "valid kind required" }, 400);
      if (!body.attrs || typeof body.attrs !== "object") return json({ error: "attrs required" }, 400);
      if (!(await getWorkspace(addShapeMatch[1]))) return json({ error: "not found" }, 404);
      const shape = await addShape(addShapeMatch[1], {
        kind: body.kind,
        attrs: body.attrs,
        z_index: typeof body.z_index === "number" && Number.isFinite(body.z_index) ? body.z_index : 1,
      });
      return json({ shape }, 201);
    }

    // PATCH /v1/workspaces/:id/shapes/:shapeId  { attrs?, z_index? }
    const patchShapeMatch = pathname.match(/^\/v1\/workspaces\/([^/]+)\/shapes\/([^/]+)$/);
    if (req.method === "PATCH" && patchShapeMatch) {
      const body = (await req.json().catch(() => ({}))) as { attrs?: Record<string, unknown>; z_index?: number };
      if (body.attrs !== undefined && typeof body.attrs !== "object") return json({ error: "invalid attrs" }, 400);
      if (body.z_index !== undefined && (typeof body.z_index !== "number" || !Number.isFinite(body.z_index))) return json({ error: "invalid z_index" }, 400);
      const shape = await updateShape(patchShapeMatch[1], patchShapeMatch[2], body);
      if (!shape) return json({ error: "not found" }, 404);
      return json({ shape });
    }

    // DELETE /v1/workspaces/:id/shapes/:shapeId
    if (req.method === "DELETE" && patchShapeMatch) {
      const ok = await deleteShape(patchShapeMatch[1], patchShapeMatch[2]);
      if (!ok) return json({ error: "not found" }, 404);
      return json({ ok: true });
    }

    // GET /v1/collections
    if (req.method === "GET" && pathname === "/v1/collections") {
      return json({ collections: await listCollections() });
    }

    // POST /v1/collections  { name, blurb? }
    if (req.method === "POST" && pathname === "/v1/collections") {
      const body = (await req.json().catch(() => ({}))) as { name?: string; blurb?: string };
      if (!body.name?.trim()) return json({ error: "name required" }, 400);
      return json({ collection: await createCollection(body.name.trim(), body.blurb ?? "") }, 201);
    }

    // POST /v1/collections/:id/assign-by-tag  { tag, minScore? }
    const assignMatch = pathname.match(/^\/v1\/collections\/([^/]+)\/assign-by-tag$/);
    if (req.method === "POST" && assignMatch) {
      const body = (await req.json().catch(() => ({}))) as { tag?: string; minScore?: number };
      if (!body.tag?.trim()) return json({ error: "tag required" }, 400);
      const added = await assignByTag(assignMatch[1], body.tag.trim(), body.minScore ?? 0);
      return json({ added });
    }

    // POST /v1/collections/:id/items  { itemIds }
    const addMatch = pathname.match(/^\/v1\/collections\/([^/]+)\/items$/);
    if (req.method === "POST" && addMatch) {
      const body = (await req.json().catch(() => ({}))) as { itemIds?: string[] };
      if (!body.itemIds?.length) return json({ error: "itemIds required" }, 400);
      const added = await addItems(addMatch[1], body.itemIds);
      return json({ added });
    }

    // DELETE /v1/collections/:id/items/:itemId
    const removeMatch = pathname.match(/^\/v1\/collections\/([^/]+)\/items\/([^/]+)$/);
    if (req.method === "DELETE" && removeMatch) {
      await removeItem(removeMatch[1], removeMatch[2]);
      return json({ ok: true });
    }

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

    // GET /v1/items/:id
    const itemMatch = pathname.match(/^\/v1\/items\/([^/]+)$/);
    if (req.method === "GET" && itemMatch) {
      const focus = url.searchParams.getAll("focus");
      const item = await getItem(itemMatch[1], focus);
      if (!item) return json({ error: "not found" }, 404);
      return json(item);
    }

    // POST /v1/agent/query  (SSE)
    if (req.method === "POST" && pathname === "/v1/agent/query") {
      return handleAgentQuery(req);
    }

    // POST /v1/harness/run  (SSE)
    if (req.method === "POST" && pathname === "/v1/harness/run") {
      return handleHarnessRun(req);
    }

    // POST /v1/harness/import-web  { url, title?, snippet? }
    if (req.method === "POST" && pathname === "/v1/harness/import-web") {
      return handleHarnessImportWeb(req);
    }

    // POST /v1/harness/save-selection  { title?, text, source_url? }
    if (req.method === "POST" && pathname === "/v1/harness/save-selection") {
      return handleHarnessSaveSelection(req);
    }

    // POST /v1/ingest  { connector, input }  (SSE progress)
    if (req.method === "POST" && pathname === "/v1/ingest") {
      const body = (await req.json().catch(() => ({}))) as { connector?: string; input?: Record<string, unknown> };
      if (!body.connector) return json({ error: "connector required" }, 400);
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (e: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
          try {
            for await (const ev of runConnector(body.connector!, body.input ?? {})) send(ev);
          } catch (e) {
            send({ type: "error", message: (e as Error).message });
          } finally {
            controller.close();
          }
        },
      });
      return new Response(stream, {
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" },
      });
    }

    if (pathname === "/health") return json({ ok: true });
    return json({ error: "not found" }, 404);
  },
});

console.log(`neverForget agent-svc listening on :${server.port}`);
