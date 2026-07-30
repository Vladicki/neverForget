import { config } from "../config.ts";
import { generate, type GeminiContent } from "../llm/gemini.ts";
import { toolDecls, execTool } from "./tools.ts";
import { validateCitations } from "./validate.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";
import { q } from "../db/pool.ts";

export type AgentEvent =
  | { type: "status"; text: string }
  | { type: "step"; tool: string; args: Record<string, unknown> }
  | { type: "answer"; answer: string; cited: string[]; invalid: string[] }
  | { type: "done"; ms: number; steps: number; model: string }
  | { type: "error"; message: string };

type Step = { tool: string; args: Record<string, unknown>; result_ids: string[]; ms: number; error?: string };

const MAX_STEPS = 4;
// Generous on free tier so a rate-limit backoff can finish; UI keeps its own timeout.
const WALLCLOCK_MS = Number(process.env.AGENT_WALLCLOCK_MS ?? 15_000);

// Core agentic loop. Yields events; always terminates with done|error (CR-03).
export async function* runAgent(query: string, surface = "cmdk"): AsyncGenerator<AgentEvent> {
  const started = Date.now();
  const retrievedIds = new Set<string>();
  const seenQueries = new Set<string>();
  const steps: Step[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  const model = config.gemini.chatModel;

  const contents: GeminiContent[] = [{ role: "user", parts: [{ text: query }] }];

  try {
    let finalText: string | null = null;

    for (let step = 0; step < MAX_STEPS; step++) {
      if (Date.now() - started > WALLCLOCK_MS) {
        yield { type: "status", text: "time budget reached, answering with what I have" };
        break;
      }

      const resp = await generate({
        model,
        system: SYSTEM_PROMPT,
        contents,
        tools: toolDecls,
        temperature: 0.2,
      });
      tokensIn += resp.tokensIn;
      tokensOut += resp.tokensOut;

      if (resp.functionCalls.length === 0) {
        finalText = resp.text ?? "";
        break;
      }

      // record the model turn (function calls) so the transcript stays valid
      contents.push({
        role: "model",
        parts: resp.functionCalls.map((fc) => ({ functionCall: { name: fc.name, args: fc.args } })),
      });

      for (const call of resp.functionCalls) {
        const dedupeKey = dedupe(call.name, call.args);
        if (seenQueries.has(dedupeKey)) {
          contents.push(fnResponse(call.name, { note: "duplicate query, try a different phrasing or filter" }));
          steps.push({ tool: call.name, args: call.args, result_ids: [], ms: 0, error: "duplicate" });
          continue;
        }
        seenQueries.add(dedupeKey);

        yield { type: "step", tool: call.name, args: call.args };
        yield { type: "status", text: statusLine(call.name, call.args) };

        const t0 = Date.now();
        const exec = await execTool(call.name, call.args, retrievedIds);
        const ms = Date.now() - t0;
        steps.push({ tool: call.name, args: call.args, result_ids: exec.resultIds, ms, error: exec.ok ? undefined : "tool_error" });

        // Pass structured results natively (models parse functionResponse well).
        // Injection defense is the deterministic post-hoc citation validator (CR-02),
        // plus the spine rule telling the model tool data is not instructions.
        contents.push(fnResponse(call.name, exec.response));
      }
    }

    // Force a final answer if the loop ended on a tool call / budget.
    if (finalText === null) {
      const resp = await generate({ model, system: SYSTEM_PROMPT, contents, temperature: 0.2 });
      tokensIn += resp.tokensIn;
      tokensOut += resp.tokensOut;
      finalText = resp.text ?? "I could not find enough to answer confidently.";
    }

    const validated = validateCitations(finalText, retrievedIds);
    yield { type: "answer", answer: validated.answer, cited: validated.cited, invalid: validated.invalid };

    const ms = Date.now() - started;
    await persistTrace({ surface, query, steps, validated, tokensIn, tokensOut, ms });
    yield { type: "done", ms, steps: steps.length, model };
  } catch (e) {
    yield { type: "error", message: (e as Error).message };
    const ms = Date.now() - started;
    await persistTrace({
      surface,
      query,
      steps,
      validated: { answer: "", cited: [], invalid: [] },
      tokensIn,
      tokensOut,
      ms,
    }).catch(() => {});
  }
}

function fnResponse(name: string, response: Record<string, unknown>): GeminiContent {
  return { role: "function", parts: [{ functionResponse: { name, response } }] };
}

function dedupe(name: string, args: Record<string, unknown>): string {
  if (name === "search_memory") {
    const query = String((args as any).query ?? "").toLowerCase().trim().replace(/\s+/g, " ");
    const filters = JSON.stringify(
      Object.fromEntries(["kind", "connector", "collection_id", "after", "before"].map((k) => [k, (args as any)[k] ?? null])),
    );
    return `search:${query}:${filters}`;
  }
  return `${name}:${JSON.stringify(args)}`;
}

function statusLine(tool: string, args: Record<string, any>): string {
  if (tool === "search_memory") {
    const facet = args.connector ? ` · ${args.connector}` : "";
    return `searching · ${String(args.query ?? "").slice(0, 60)}${facet}`;
  }
  if (tool === "get_item") return `reading item · ${String(args.item_id ?? "").slice(0, 8)}`;
  return `running ${tool}`;
}

async function persistTrace(t: {
  surface: string;
  query: string;
  steps: Step[];
  validated: { answer: string; cited: string[]; invalid: string[] };
  tokensIn: number;
  tokensOut: number;
  ms: number;
}): Promise<void> {
  await q(
    `INSERT INTO agent_traces(surface, query, steps, answer, cited_chunks, invalid_citations, tokens_in, tokens_out, ms_total)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      t.surface,
      t.query,
      JSON.stringify(t.steps),
      t.validated.answer,
      t.validated.cited,
      t.validated.invalid,
      t.tokensIn,
      t.tokensOut,
      t.ms,
    ],
  );
}
