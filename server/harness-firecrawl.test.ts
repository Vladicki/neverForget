import { afterEach, expect, mock, test } from "bun:test";

const originalKey = process.env.FIRECRAWL_API_KEY;
const originalFetch = globalThis.fetch;

afterEach(() => {
  process.env.FIRECRAWL_API_KEY = originalKey;
  globalThis.fetch = originalFetch;
});

test("hasFirecrawlConfig is false when FIRECRAWL_API_KEY is missing", async () => {
  delete process.env.FIRECRAWL_API_KEY;
  const { hasFirecrawlConfig } = await import("./src/harness/firecrawl.ts");

  expect(hasFirecrawlConfig()).toBe(false);
});

test("searchWeb posts a compact query search to Firecrawl", async () => {
  process.env.FIRECRAWL_API_KEY = "fc-test";
  const fetchMock = mock(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe("https://api.firecrawl.dev/v1/search");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer fc-test");
    expect(JSON.parse(String(init?.body))).toEqual({ query: "linkedin optimization", limit: 2 });
    return new Response(
      JSON.stringify({
        success: true,
        data: [
          {
            title: "LinkedIn Profile Optimization",
            url: "https://example.com/linkedin",
            description: "Improve headline and proof points",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  });
  globalThis.fetch = fetchMock as any;

  const { searchWeb } = await import("./src/harness/firecrawl.ts");
  const results = await searchWeb("linkedin optimization", 2);

  expect(results).toEqual([
    {
      title: "LinkedIn Profile Optimization",
      url: "https://example.com/linkedin",
      snippet: "Improve headline and proof points",
      provider: "firecrawl",
    },
  ]);
});

test("scrapeWeb normalizes Firecrawl markdown and metadata", async () => {
  process.env.FIRECRAWL_API_KEY = "fc-test";
  globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe("https://api.firecrawl.dev/v1/scrape");
    expect(JSON.parse(String(init?.body))).toEqual({
      url: "https://example.com/page",
      formats: ["markdown"],
      onlyMainContent: true,
    });
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          markdown: "# Page\nUseful content",
          metadata: {
            title: "Page title",
            description: "Page description",
            sourceURL: "https://example.com/page",
          },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as any;

  const { scrapeWeb } = await import("./src/harness/firecrawl.ts");
  const page = await scrapeWeb("https://example.com/page");

  expect(page).toEqual({
    title: "Page title",
    url: "https://example.com/page",
    markdown: "# Page\nUseful content",
    description: "Page description",
    provider: "firecrawl",
  });
});

test("searchWeb throws a clear error on Firecrawl failure", async () => {
  process.env.FIRECRAWL_API_KEY = "fc-test";
  globalThis.fetch = mock(async () => new Response("bad key", { status: 401 })) as any;

  const { searchWeb } = await import("./src/harness/firecrawl.ts");

  await expect(searchWeb("raft", 3)).rejects.toThrow("firecrawl search 401: bad key");
});
