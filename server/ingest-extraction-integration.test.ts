import { expect, test } from "bun:test";
import { prepareIngestChunksAndExtraction } from "./src/ingest/ingest.ts";

test("prepareIngestChunksAndExtraction stores extraction metadata and prepends extraction chunks before raw chunks", async () => {
  const item = {
    kind: "markdown" as const,
    title: "Graph Retrieval Notes",
    markdown: `# Graph Retrieval Notes

GraphArm returns chunk IDs from evidence rows.

Home Pricing Login Sign up Privacy Terms`,
  };
  const prepared = await prepareIngestChunksAndExtraction(item, {
    extractor: async ({ fallbackText }) => ({
      status: "fallback",
      confidence: 0.35,
      content_type: "markdown",
      audience: null,
      what_it_is: "Graph Retrieval Notes (markdown)",
      summary: fallbackText,
      key_points: [],
      topics: ["markdown"],
      entities: [],
      claims: [],
      useful_links: [],
      relationships: [],
    }),
  });

  expect(prepared.metadata.extraction.status).toBe("fallback");
  expect(prepared.chunks[0].anchor).toBe("extraction-summary");
  expect(prepared.chunks.some((c) => c.text.includes("GraphArm returns chunk IDs"))).toBe(true);
  expect(prepared.chunks.some((c) => c.text.includes("Home Pricing Login"))).toBe(false);
});

test("prepareIngestChunksAndExtraction avoids LLM and graph facts for sensitive items", async () => {
  const prepared = await prepareIngestChunksAndExtraction({
    kind: "text",
    title: "Private Secret",
    sensitive: true,
    text: "Bank routing number secret should never enter graph extraction.",
  });

  expect(prepared.metadata.extraction.status).toBe("fallback");
  expect(prepared.metadata.extraction.relationships).toEqual([]);
  expect(prepared.graphExtraction.relationships).toEqual([]);
});
