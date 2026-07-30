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

test("prepareIngestChunksAndExtraction stores only structured chunks for link captures", async () => {
  const item = {
    kind: "link" as const,
    connector: "chrome",
    title: "CNN article",
    source_url: "https://edition.cnn.com/example",
    text: `### CNN values your feedback
1. How relevant is this ad to you?
Cancel Submit Thank You!

# What is China’s Kimi K3 and why is the US so rattled by it?

Moonshot AI released Kimi K3 as an open-weight model.

Follow CNN World Africa Americas Markets Tech Media Calculators Videos`,
  };

  const prepared = await prepareIngestChunksAndExtraction(item, {
    extractor: async () => ({
      status: "ok",
      confidence: 0.9,
      content_type: "news article",
      audience: "technology readers",
      what_it_is: "CNN article about Moonshot AI's Kimi K3 model",
      summary: "Moonshot AI released Kimi K3, an open-weight Chinese AI model that intensified US-China AI competition.",
      key_points: ["Kimi K3 is open-weight", "US officials raised model-distillation concerns"],
      topics: ["AI", "China", "Moonshot AI"],
      entities: [],
      claims: [],
      useful_links: [],
      relationships: [],
    }),
  });

  expect(prepared.chunks.map((c) => c.anchor)).toEqual(["extraction-summary", "extraction-key-points"]);
  expect(prepared.chunks.some((c) => c.text.includes("CNN values your feedback"))).toBe(false);
  expect(prepared.chunks.some((c) => c.text.includes("Follow CNN World Africa"))).toBe(false);
  expect((prepared.metadata.raw_capture as { chunks?: unknown[] }).chunks?.length).toBeGreaterThan(0);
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
