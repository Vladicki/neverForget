import { config } from "../config.ts";
import { embedLimiter } from "../llm/ratelimit.ts";

const { apiKey, embedModel, embedDim, base } = config.gemini;

type EmbedResult = { values: number[] };

// Embed one text via gemini-embedding-001, truncated to embedDim (1536).
export async function embed(text: string, taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"): Promise<number[]> {
  const url = `${base}/models/${embedModel}:embedContent`;
  const body = {
    model: `models/${embedModel}`,
    content: { parts: [{ text }] },
    taskType,
    outputDimensionality: embedDim,
  };
  const res = await withRetry(async () => {
    await embedLimiter.take();
    return fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  });
  if (!res.ok) throw new Error(`embed failed ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { embedding: EmbedResult };
  return normalize(json.embedding.values);
}

// gemini truncated vectors need L2 renormalization for cosine to behave.
function normalize(v: number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

async function withRetry<T>(fn: () => Promise<T>, tries = 2): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw last;
}
