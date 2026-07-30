import { runHarness } from "./runner.ts";

export async function handleHarnessRun(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { query?: string; surface?: string };
  if (!body.query?.trim()) {
    return new Response(JSON.stringify({ error: "query required" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        for await (const event of runHarness(body.query!.trim(), body.surface ?? "harness")) send(event);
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
