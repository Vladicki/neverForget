import { expect, test } from "bun:test";
import { prepareIngestChunksAndExtraction } from "./src/ingest/ingest.ts";
import type { ItemEnrichment } from "./src/ingest/enrichment.ts";

function testEnrichment(summary = "Generated structured context"): ItemEnrichment {
  return {
    profile: "product",
    confidence: 0.8,
    generated_at: "2026-08-04T00:00:00.000Z",
    source: { publisher: "Example", source_url: "https://example.com" },
    summary,
    sections: [{ title: "Main functionality", body: "Explains what the saved item does." }],
    links: [{ category: "official", url: "https://example.com", label: "Official site" }],
    evidence: [{ kind: "url", ref: "https://example.com", title: "Example" }],
  };
}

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
    enricher: async () => testEnrichment(),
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
    enricher: async () => testEnrichment(),
  });

  expect(prepared.chunks.map((c) => c.anchor)).toEqual(["extraction-summary", "extraction-key-points", "enrichment-summary", "enrichment-main-functionality", "enrichment-links"]);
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

test("prepareIngestChunksAndExtraction stores enrichment metadata and searchable chunks", async () => {
  const prepared = await prepareIngestChunksAndExtraction({
    kind: "text",
    title: "Granola AI meeting",
    text: "Granola AI meeting",
  }, {
    extractor: async () => ({
      status: "fallback",
      confidence: 0.35,
      content_type: "text",
      audience: null,
      what_it_is: "Granola AI meeting",
      summary: "Granola AI meeting",
      key_points: [],
      topics: ["text"],
      entities: [],
      claims: [],
      useful_links: [],
      relationships: [],
    }),
    enricher: async () => testEnrichment("Granola is an AI meeting notes app."),
  });

  expect(prepared.metadata.enrichment.summary).toBe("Granola is an AI meeting notes app.");
  expect(prepared.chunks.map((c) => c.anchor)).toContain("enrichment-summary");
  expect(prepared.chunks.map((c) => c.anchor)).toContain("enrichment-main-functionality");
});

test("prepareIngestChunksAndExtraction uses local-only enrichment for sensitive items", async () => {
  const prepared = await prepareIngestChunksAndExtraction({
    kind: "text",
    title: "Sensitive note",
    sensitive: true,
    text: "private note",
  });

  expect(prepared.metadata.enrichment.confidence).toBeLessThanOrEqual(0.35);
  expect(prepared.metadata.enrichment.evidence).toEqual([{ kind: "chunk", ref: "local-content", title: "Sensitive note" }]);
});
