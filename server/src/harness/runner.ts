import { config } from "../config.ts";
import { generate, type GeminiContent } from "../llm/gemini.ts";
import { validateCitations } from "../agent/validate.ts";
import { harnessToolDecls, execHarnessInstrument } from "./instruments.ts";
import { HARNESS_PROMPT } from "./prompt.ts";

export type HarnessEvent =
  | { type: "status"; text: string }
  | { type: "step"; instrument: string; args: Record<string, unknown> }
  | { type: "tool_result"; instrument: string; ok: boolean; resultIds: string[]; response: Record<string, unknown> }
  | { type: "answer"; answer: string; cited: string[]; invalid: string[] }
  | { type: "done"; ms: number; steps: number; model: string }
  | { type: "error"; message: string };

type RunnerDeps = {
  model: string;
  generate: typeof generate;
  harnessToolDecls: typeof harnessToolDecls;
  execHarnessInstrument: typeof execHarnessInstrument;
};

let testDeps: Partial<RunnerDeps> = {};

export function setHarnessRunnerDepsForTest(deps: Partial<RunnerDeps>): void {
  testDeps = deps;
}

const MAX_STEPS = 5;
const WALLCLOCK_MS = Number(process.env.HARNESS_WALLCLOCK_MS ?? 20_000);

export async function* runHarness(query: string, surface = "harness"): AsyncGenerator<HarnessEvent> {
  const started = Date.now();
  const retrievedIds = new Set<string>();
  const seen = new Set<string>();
  const model = testDeps.model ?? config.gemini.chatModel;
  const generateFn = testDeps.generate ?? generate;
  const tools = testDeps.harnessToolDecls ?? harnessToolDecls;
  const execInstrument = testDeps.execHarnessInstrument ?? execHarnessInstrument;
  let steps = 0;
  let finalText: string | null = null;
  const contents: GeminiContent[] = [{ role: "user", parts: [{ text: query }] }];
  void surface;

  try {
    for (; steps < MAX_STEPS; steps++) {
      if (Date.now() - started > WALLCLOCK_MS) {
        yield { type: "status", text: "time budget reached, answering with available data" };
        break;
      }

      const resp = await generateFn({
        model,
        system: HARNESS_PROMPT,
        contents,
        tools,
        temperature: 0.2,
      });

      if (resp.functionCalls.length === 0) {
        finalText = resp.text ?? "";
        break;
      }

      contents.push({
        role: "model",
        parts: resp.functionCalls.map((fc) => ({ functionCall: { name: fc.name, args: fc.args } })),
      });

      for (const call of resp.functionCalls) {
        const args = normalizeArgs(call.name, call.args, query);
        const key = `${call.name}:${JSON.stringify(args)}`;
        if (seen.has(key)) {
          contents.push(fnResponse(call.name, { error: "duplicate_instrument_call" }));
          continue;
        }
        seen.add(key);

        yield { type: "step", instrument: call.name, args };
        yield { type: "status", text: statusLine(call.name, args) };
        const result = await execInstrument(call.name, args, retrievedIds);
        yield { type: "tool_result", instrument: call.name, ok: result.ok, resultIds: result.resultIds, response: result.response };
        contents.push(fnResponse(call.name, result.response));
      }
    }

    if (finalText === null) {
      const resp = await generateFn({ model, system: HARNESS_PROMPT, contents, temperature: 0.2 });
      finalText = resp.text ?? "I could not complete the harness task.";
    }

    const validated = validateCitations(finalText, retrievedIds);
    yield { type: "answer", answer: validated.answer, cited: validated.cited, invalid: validated.invalid };
    yield { type: "done", ms: Date.now() - started, steps, model };
  } catch (e) {
    yield { type: "error", message: (e as Error).message };
  }
}

function fnResponse(name: string, response: Record<string, unknown>): GeminiContent {
  return { role: "function", parts: [{ functionResponse: { name, response } }] };
}

function normalizeArgs(name: string, args: Record<string, unknown>, userQuery: string): Record<string, unknown> {
  if (name !== "read_memory") return args;
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (query) return args;
  return { ...args, query: userQuery };
}

function statusLine(name: string, args: Record<string, unknown>): string {
  if (name === "read_memory") return `reading memory · ${String((args as any).query ?? "").slice(0, 60)}`;
  if (name === "get_item") return `reading item · ${String((args as any).item_id ?? "").slice(0, 8)}`;
  if (name === "write_memory") return `writing memory · ${String((args as any).title ?? "").slice(0, 60)}`;
  if (name === "web_search") return `checking web · ${String((args as any).query_or_url ?? "").slice(0, 60)}`;
  return `running ${name}`;
}
