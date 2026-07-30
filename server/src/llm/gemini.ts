import { config } from "../config.ts";
import { chatLimiter } from "./ratelimit.ts";

const { apiKey, base } = config.gemini;

// Minimal Gemini generateContent client with tool-calling (functionDeclarations).
export type GeminiPart =
  | { text: string }
  | { functionCall: { name: string; args: Record<string, unknown> } }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

export type GeminiContent = { role: "user" | "model" | "function"; parts: GeminiPart[] };

export type FunctionDecl = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type GeminiResponse = {
  text: string | null;
  functionCalls: { name: string; args: Record<string, unknown> }[];
  tokensIn: number;
  tokensOut: number;
};

export async function generate(opts: {
  model: string;
  system: string;
  contents: GeminiContent[];
  tools?: FunctionDecl[];
  temperature?: number;
}): Promise<GeminiResponse> {
  const url = `${base}/models/${opts.model}:generateContent`;
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: opts.contents,
    generationConfig: { temperature: opts.temperature ?? 0.2 },
  };
  if (opts.tools?.length) {
    body.tools = [{ functionDeclarations: opts.tools }];
  }

  const res = await withRetry(async () => {
    await chatLimiter.take();
    const r = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    // Retry rate-limits/overloads honoring the server's retryDelay hint.
    if (r.status === 429 || r.status === 503) throw new RateLimit(await r.text());
    return r;
  });
  if (!res.ok) throw new Error(`gemini failed ${res.status}: ${await res.text()}`);
  const json: any = await res.json();

  const cand = json.candidates?.[0];
  const parts: any[] = cand?.content?.parts ?? [];
  const functionCalls = parts
    .filter((p) => p.functionCall)
    .map((p) => ({ name: p.functionCall.name, args: p.functionCall.args ?? {} }));
  const text = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("") || null;

  return {
    text,
    functionCalls,
    tokensIn: json.usageMetadata?.promptTokenCount ?? 0,
    tokensOut: json.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

class RateLimit extends Error {}

// Pull "retryDelay": "42s" out of a Gemini 429/503 body, default 30s.
function retryDelayMs(msg: string): number {
  const m = msg.match(/"retryDelay":\s*"(\d+)s"/);
  const secs = m ? Number(m[1]) : 30;
  return Math.min(65_000, (secs + 1) * 1000);
}

async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const wait = e instanceof RateLimit ? retryDelayMs(String((e as Error).message)) : 400 * (i + 1);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw last;
}
