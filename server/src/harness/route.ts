import { fetchAsMarkdown } from "../ingest/fetch.ts";
import { ingestItem } from "../ingest/ingest.ts";
import { hasFirecrawlConfig, scrapeWeb } from "./firecrawl.ts";
import { runHarness } from "./runner.ts";

type RouteDeps = {
  runHarness: typeof runHarness;
  ingestItem: typeof ingestItem;
  hasFirecrawlConfig: typeof hasFirecrawlConfig;
  scrapeWeb: typeof scrapeWeb;
  fetchAsMarkdown: typeof fetchAsMarkdown;
};

let testDeps: Partial<RouteDeps> = {};

export function setHarnessRouteDepsForTest(deps: Partial<RouteDeps>): void {
  testDeps = deps;
}

export async function handleHarnessRun(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { query?: string; surface?: string };
  if (!body.query?.trim()) return json({ error: "query required" }, 400);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        for await (const event of (testDeps.runHarness ?? runHarness)(body.query!.trim(), body.surface ?? "harness")) send(event);
      } catch (e) {
        send({ type: "error", message: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}

export async function handleHarnessImportWeb(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { url?: string; title?: string; snippet?: string };
  const url = String(body.url ?? "").trim();
  if (!isHttpUrl(url)) return json({ error: "valid url required" }, 400);

  const page = (testDeps.hasFirecrawlConfig ?? hasFirecrawlConfig)()
    ? await (testDeps.scrapeWeb ?? scrapeWeb)(url)
    : await (testDeps.fetchAsMarkdown ?? fetchAsMarkdown)(url).then((p) => ({
        title: p.title,
        url: p.sourceUrl,
        markdown: p.markdown,
        description: null,
        provider: "jina" as const,
      }));

  const result = await (testDeps.ingestItem ?? ingestItem)({
    kind: "link",
    connector: "harness",
    title: page.title || body.title?.trim() || url,
    text: page.markdown || body.snippet?.trim() || page.description || url,
    source_url: page.url || url,
    metadata: {
      harness: {
        written_by: "harness",
        source: "web_import",
        provider: page.provider,
      },
    },
  });

  return json({ item_id: result.itemId, chunks: result.chunks, skipped: result.skipped });
}

export async function handleHarnessSaveSelection(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { title?: string; text?: string; source_url?: string };
  const text = String(body.text ?? "").trim();
  if (!text) return json({ error: "text required" }, 400);

  const sourceUrl = typeof body.source_url === "string" && isHttpUrl(body.source_url.trim()) ? body.source_url.trim() : null;
  const result = await (testDeps.ingestItem ?? ingestItem)({
    kind: sourceUrl ? "link" : "text",
    connector: "harness",
    title: body.title?.trim() || fallbackTitle(text),
    text,
    source_url: sourceUrl,
    metadata: {
      harness: {
        written_by: "harness",
        source: "selection",
      },
    },
  });

  return json({ item_id: result.itemId, chunks: result.chunks, skipped: result.skipped });
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function isHttpUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function fallbackTitle(text: string): string {
  return text.trim().split("\n").find(Boolean)?.slice(0, 80) || "Saved selection";
}
