import { afterEach, expect, mock, test } from "bun:test";

const searchMock = mock(async () => [
  {
    chunk_id: "11111111-1111-1111-1111-111111111111",
    item_id: "item-1",
    title: "Raft notes",
    connector: "obsidian",
    kind: "text",
    t_start: null,
    t_end: null,
    anchor: null,
    text: "Raft elects leaders with randomized timeouts.",
    deeplink: null,
    score: 0.9,
  },
]);
const ingestMock = mock(async () => ({ itemId: "item-new", chunks: 2, skipped: false }));
const fetchMock = mock(async () => ({ title: "Example", markdown: "# Example\nUseful page", sourceUrl: "https://example.com", blocked: false }));
const getItemMock = mock(async () => ({
  id: "item-1",
  kind: "video",
  connector: "youtube",
  title: "LinkedIn optimization video",
  source_url: "https://youtube.com/watch?v=1",
  created_at: "2026-07-24T00:00:00Z",
  metadata: {},
  tags: [],
  assets: [],
  chunks: [
    {
      chunk_id: "22222222-2222-2222-2222-222222222222",
      ord: 0,
      text: "Optimize your LinkedIn headline for outcomes.",
      t_start: 12,
      t_end: 40,
      anchor: null,
    },
  ],
  windowed: false,
}));
const hasFirecrawlConfigMock = mock(() => false);
const searchWebMock = mock(async () => [
  {
    title: "LinkedIn optimization guide",
    url: "https://example.com/linkedin",
    snippet: "Improve headline, about section, and proof.",
    provider: "firecrawl" as const,
  },
]);
const scrapeWebMock = mock(async () => ({
  title: "Example firecrawl",
  url: "https://example.com",
  markdown: "# Example firecrawl\nUseful page",
  description: "Useful page",
  provider: "firecrawl" as const,
}));

async function installDeps() {
  const { setHarnessInstrumentDepsForTest } = await import("./src/harness/instruments.ts");
  setHarnessInstrumentDepsForTest({
    search: searchMock as any,
    ingestItem: ingestMock as any,
    fetchAsMarkdown: fetchMock as any,
    getItem: getItemMock as any,
    hasFirecrawlConfig: hasFirecrawlConfigMock,
    searchWeb: searchWebMock,
    scrapeWeb: scrapeWebMock,
  });
}

afterEach(async () => {
  const { setHarnessInstrumentDepsForTest } = await import("./src/harness/instruments.ts");
  setHarnessInstrumentDepsForTest({});
  searchMock.mockClear();
  ingestMock.mockClear();
  fetchMock.mockClear();
  getItemMock.mockClear();
  hasFirecrawlConfigMock.mockClear();
  searchWebMock.mockClear();
  scrapeWebMock.mockClear();
  hasFirecrawlConfigMock.mockImplementation(() => false);
});

test("rejects unknown harness instrument", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const result = await execHarnessInstrument("missing", {}, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("unknown_instrument");
});

test("read_memory searches with allow-listed filters and tracks retrieved chunk ids", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const retrieved = new Set<string>();

  const result = await execHarnessInstrument(
    "read_memory",
    { query: "raft", kind: "text", connector: "obsidian", limit: 3, bogus: "ignored" },
    retrieved,
  );

  expect(result.ok).toBe(true);
  expect(searchMock).toHaveBeenCalledWith("raft", {
    kind: "text",
    connector: "obsidian",
    after: null,
    before: null,
    limit: 3,
  });
  expect(retrieved.has("11111111-1111-1111-1111-111111111111")).toBe(true);
  expect((result.response.results as any[])[0].chunk_id).toBe("11111111-1111-1111-1111-111111111111");
});

test("read_memory ignores hallucinated filters", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  await execHarnessInstrument("read_memory", { query: "raft", kind: "bad", connector: "bad" }, new Set());

  expect(searchMock).toHaveBeenCalledWith("raft", {
    kind: null,
    connector: null,
    after: null,
    before: null,
    limit: 8,
  });
});

test("write_memory ingests text note with harness metadata", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument(
    "write_memory",
    { title: "Harness note", body: "Remember this", metadata: { user: "vla" } },
    new Set(),
  );

  expect(result.ok).toBe(true);
  expect(ingestMock).toHaveBeenCalledWith({
    kind: "text",
    connector: "harness",
    title: "Harness note",
    text: "Remember this",
    source_url: null,
    collection_id: null,
    metadata: { user: "vla", harness: { written_by: "harness" } },
  });
  expect(result.response.item_id).toBe("item-new");
});

test("write_memory ingests link when source_url is present", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  await execHarnessInstrument(
    "write_memory",
    { title: "Link note", body: "Body", source_url: "https://example.com" },
    new Set(),
  );

  expect((ingestMock.mock.calls[0] as any[])[0].kind).toBe("link");
  expect((ingestMock.mock.calls[0] as any[])[0].source_url).toBe("https://example.com");
});

test("web_search fetches URL inputs through fetchAsMarkdown", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "https://example.com" }, new Set());

  expect(result.ok).toBe(true);
  expect(fetchMock).toHaveBeenCalledWith("https://example.com");
  expect((result.response.results as any[])[0].markdown).toContain("Useful page");
});

test("web_search returns unconfigured for query inputs when Firecrawl is missing", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "best raft articles" }, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("web_search_unconfigured");
  expect(searchWebMock).not.toHaveBeenCalled();
});

test("web_search returns Firecrawl query results when configured", async () => {
  await installDeps();
  hasFirecrawlConfigMock.mockImplementation(() => true);
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "linkedin optimization", limit: 2 }, new Set());

  expect(result.ok).toBe(true);
  expect(searchWebMock).toHaveBeenCalledWith("linkedin optimization", 2);
  expect((result.response.results as any[])[0]).toMatchObject({
    title: "LinkedIn optimization guide",
    url: "https://example.com/linkedin",
    provider: "firecrawl",
  });
});

test("web_search scrapes URL inputs through Firecrawl when configured", async () => {
  await installDeps();
  hasFirecrawlConfigMock.mockImplementation(() => true);
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "https://example.com" }, new Set());

  expect(result.ok).toBe(true);
  expect(scrapeWebMock).toHaveBeenCalledWith("https://example.com");
  expect(fetchMock).not.toHaveBeenCalled();
  expect((result.response.results as any[])[0].markdown).toContain("Example firecrawl");
});

test("get_item reads a saved item and tracks returned chunk ids", async () => {
  await installDeps();
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const retrieved = new Set<string>();

  const result = await execHarnessInstrument("get_item", { item_id: "item-1", focus: ["chunk-a"] }, retrieved);

  expect(result.ok).toBe(true);
  expect(getItemMock).toHaveBeenCalledWith("item-1", ["chunk-a"]);
  expect(retrieved.has("22222222-2222-2222-2222-222222222222")).toBe(true);
  expect((result.response.item as any).title).toBe("LinkedIn optimization video");
});
