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

mock.module("./src/search/hybrid.ts", () => ({ search: searchMock }));
mock.module("./src/ingest/ingest.ts", () => ({ ingestItem: ingestMock }));
mock.module("./src/ingest/fetch.ts", () => ({ fetchAsMarkdown: fetchMock }));

afterEach(() => {
  searchMock.mockClear();
  ingestMock.mockClear();
  fetchMock.mockClear();
});

test("rejects unknown harness instrument", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");
  const result = await execHarnessInstrument("missing", {}, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("unknown_instrument");
});

test("read_memory searches with allow-listed filters and tracks retrieved chunk ids", async () => {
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
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "https://example.com" }, new Set());

  expect(result.ok).toBe(true);
  expect(fetchMock).toHaveBeenCalledWith("https://example.com");
  expect((result.response.results as any[])[0].markdown).toContain("Useful page");
});

test("web_search returns unconfigured for query inputs", async () => {
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("web_search", { query_or_url: "best raft articles" }, new Set());

  expect(result.ok).toBe(false);
  expect(result.response.error).toBe("web_search_unconfigured");
});
