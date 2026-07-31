const FIRECRAWL_API = "https://api.firecrawl.dev/v1";

export type WebSearchResult = {
  title: string;
  url: string;
  snippet: string | null;
  markdown?: string;
  provider: "firecrawl";
};

export type WebScrapeResult = {
  title: string;
  url: string;
  markdown: string;
  description: string | null;
  provider: "firecrawl";
};

export function hasFirecrawlConfig(): boolean {
  return !!process.env.FIRECRAWL_API_KEY?.trim();
}

export async function searchWeb(query: string, limit = 5): Promise<WebSearchResult[]> {
  const apiKey = requireApiKey();
  const capped = Math.max(1, Math.min(10, Math.floor(Number.isFinite(limit) ? limit : 5)));
  const data = await postFirecrawl("/search", apiKey, { query, limit: capped }, "search");
  const rows = Array.isArray(data.data) ? data.data : [];

  return rows
    .map((row: any) => ({
      title: String(row.title ?? row.url ?? "Untitled"),
      url: String(row.url ?? row.sourceURL ?? ""),
      snippet: typeof row.description === "string" ? row.description : typeof row.content === "string" ? row.content : null,
      ...(typeof row.markdown === "string" ? { markdown: row.markdown.slice(0, 12_000) } : {}),
      provider: "firecrawl" as const,
    }))
    .filter((row: WebSearchResult) => row.url);
}

export async function scrapeWeb(url: string): Promise<WebScrapeResult> {
  const apiKey = requireApiKey();
  const data = await postFirecrawl(
    "/scrape",
    apiKey,
    { url, formats: ["markdown"], onlyMainContent: true },
    "scrape",
  );
  const page = data.data ?? {};
  const meta = page.metadata ?? {};
  const normalizedUrl = String(meta.sourceURL ?? meta.url ?? url);

  return {
    title: String(meta.title ?? page.title ?? normalizedUrl),
    url: normalizedUrl,
    markdown: String(page.markdown ?? "").slice(0, 12_000),
    description: typeof meta.description === "string" ? meta.description : null,
    provider: "firecrawl",
  };
}

async function postFirecrawl(path: string, apiKey: string, body: Record<string, unknown>, label: string): Promise<any> {
  const res = await fetch(`${FIRECRAWL_API}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error(`firecrawl ${label} ${res.status}: ${(await res.text()).slice(0, 160)}`);

  const data = await res.json();
  if (data?.success === false) throw new Error(`firecrawl ${label} failed: ${String(data.error ?? "unknown error")}`);
  return data;
}

function requireApiKey(): string {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY missing");
  return apiKey;
}
