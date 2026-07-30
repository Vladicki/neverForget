// Token-bucket-ish per-model rate limiters. Free-tier Gemini:
//   generate_content (gemini-2.5-flash) = 5 rpm  → the real bottleneck
//   embedContent (gemini-embedding-001) = high   → light pacing only
// A limiter serializes waits so concurrent callers queue instead of 429ing.
export class RateLimiter {
  private readonly intervalMs: number;
  private queue: Promise<void> = Promise.resolve();
  private last = 0;

  constructor(perMinute: number) {
    this.intervalMs = Math.ceil(60_000 / perMinute);
  }

  // Await a slot. Calls are serialized ≥ intervalMs apart.
  async take(): Promise<void> {
    const mine = this.queue.then(async () => {
      const now = Date.now();
      const wait = Math.max(0, this.last + this.intervalMs - now);
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
    });
    // swallow errors so one rejection can't wedge the chain
    this.queue = mine.catch(() => {});
    return mine;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Slightly under the documented caps to absorb clock skew / bursts.
export const chatLimiter = new RateLimiter(Number(process.env.GEMINI_CHAT_RPM ?? 5));
export const embedLimiter = new RateLimiter(Number(process.env.GEMINI_EMBED_RPM ?? 90));
