import { runAgent } from "./loop.ts";

// POST /v1/agent/query  { query } → SSE stream of AgentEvents.
// Always ends with a `done` or `error` event (CR-03: no infinite spinner).
export async function handleAgentQuery(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { query?: string; surface?: string };
  if (!body.query) {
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
        for await (const ev of runAgent(body.query!, body.surface ?? "cmdk")) {
          send(ev);
        }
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
