import { afterEach, expect, mock, test } from "bun:test";

async function* fakeRunHarness() {
  yield { type: "status", text: "starting" };
  yield {
    type: "tool_result",
    instrument: "read_memory",
    ok: true,
    resultIds: ["11111111-1111-1111-1111-111111111111"],
    response: { results: [{ title: "Raft notes" }] },
  };
  yield { type: "answer", answer: "done", cited: [], invalid: [] };
  yield { type: "done", ms: 1, steps: 0, model: "test" };
}

const ingestMock = mock(async () => ({ itemId: "item-imported", chunks: 3, skipped: false }));
const hasFirecrawlConfigMock = mock(() => true);
const scrapeWebMock = mock(async () => ({
  title: "Imported page",
  url: "https://example.com/page",
  markdown: "# Imported page\nUseful imported content",
  description: "Useful imported content",
  provider: "firecrawl" as const,
}));
const fetchAsMarkdownMock = mock(async () => ({
  title: "Fallback page",
  sourceUrl: "https://example.com/page",
  markdown: "# Fallback page\nFallback content",
  blocked: false,
}));

afterEach(async () => {
  const { setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({});
  ingestMock.mockClear();
  hasFirecrawlConfigMock.mockClear();
  scrapeWebMock.mockClear();
  fetchAsMarkdownMock.mockClear();
  hasFirecrawlConfigMock.mockImplementation(() => true);
});

test("handleHarnessRun requires query", async () => {
  const { handleHarnessRun, setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({ runHarness: fakeRunHarness });

  const res = await handleHarnessRun(new Request("http://local/v1/harness/run", { method: "POST", body: "{}" }));

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "query required" });
});

test("handleHarnessRun streams SSE events", async () => {
  const { handleHarnessRun, setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({ runHarness: fakeRunHarness });

  const res = await handleHarnessRun(
    new Request("http://local/v1/harness/run", {
      method: "POST",
      body: JSON.stringify({ query: "raft", surface: "test" }),
    }),
  );

  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const text = await res.text();
  expect(text).toContain('"type":"answer"');
  expect(text).toContain('"type":"done"');
  expect(text).toContain('"instrument":"read_memory"');
  expect(text).toContain('"title":"Raft notes"');
});

test("handleHarnessImportWeb validates URL", async () => {
  const { handleHarnessImportWeb, setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({
    ingestItem: ingestMock as any,
    hasFirecrawlConfig: hasFirecrawlConfigMock,
    scrapeWeb: scrapeWebMock,
    fetchAsMarkdown: fetchAsMarkdownMock,
  });

  const res = await handleHarnessImportWeb(
    new Request("http://local/v1/harness/import-web", { method: "POST", body: JSON.stringify({ url: "not a url" }) }),
  );

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "valid url required" });
});

test("handleHarnessImportWeb scrapes and ingests URL", async () => {
  const { handleHarnessImportWeb, setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({
    ingestItem: ingestMock as any,
    hasFirecrawlConfig: hasFirecrawlConfigMock,
    scrapeWeb: scrapeWebMock,
    fetchAsMarkdown: fetchAsMarkdownMock,
  });

  const res = await handleHarnessImportWeb(
    new Request("http://local/v1/harness/import-web", {
      method: "POST",
      body: JSON.stringify({ url: "https://example.com/page", title: "Search title", snippet: "Search snippet" }),
    }),
  );

  expect(res.status).toBe(200);
  expect(ingestMock).toHaveBeenCalledWith({
    kind: "link",
    connector: "harness",
    title: "Imported page",
    text: "# Imported page\nUseful imported content",
    source_url: "https://example.com/page",
    metadata: {
      harness: {
        written_by: "harness",
        source: "web_import",
        provider: "firecrawl",
      },
    },
  });
  expect(await res.json()).toEqual({ item_id: "item-imported", chunks: 3, skipped: false });
});

test("handleHarnessSaveSelection rejects empty text", async () => {
  const { handleHarnessSaveSelection, setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({ ingestItem: ingestMock as any });

  const res = await handleHarnessSaveSelection(
    new Request("http://local/v1/harness/save-selection", { method: "POST", body: JSON.stringify({ text: "   " }) }),
  );

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "text required" });
});

test("handleHarnessSaveSelection ingests selected text", async () => {
  const { handleHarnessSaveSelection, setHarnessRouteDepsForTest } = await import("./src/harness/route.ts");
  setHarnessRouteDepsForTest({ ingestItem: ingestMock as any });

  const res = await handleHarnessSaveSelection(
    new Request("http://local/v1/harness/save-selection", {
      method: "POST",
      body: JSON.stringify({
        title: "Selected passage",
        text: "Optimize your LinkedIn headline for the buyer outcome.",
        source_url: "https://example.com/page",
      }),
    }),
  );

  expect(res.status).toBe(200);
  expect(ingestMock).toHaveBeenCalledWith({
    kind: "link",
    connector: "harness",
    title: "Selected passage",
    text: "Optimize your LinkedIn headline for the buyer outcome.",
    source_url: "https://example.com/page",
    metadata: {
      harness: {
        written_by: "harness",
        source: "selection",
      },
    },
  });
  expect(await res.json()).toEqual({ item_id: "item-imported", chunks: 3, skipped: false });
});

test("parseHarnessCliArgs joins query args", async () => {
  const { parseHarnessCliArgs } = await import("./src/harness/cli.ts");

  expect(parseHarnessCliArgs(["bun", "cli", "hello", "memory"])).toBe("hello memory");
});

test("parseHarnessCliArgs returns null when query missing", async () => {
  const { parseHarnessCliArgs } = await import("./src/harness/cli.ts");

  expect(parseHarnessCliArgs(["bun", "cli"])).toBeNull();
});
