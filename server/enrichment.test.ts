import { expect, test } from "bun:test";
import { buildEnrichmentChunks, buildTextNoteWebQuery, enrichItem, fallbackEnrichment, validateEnrichment } from "./src/ingest/enrichment.ts";

test("validateEnrichment normalizes adaptive sections and useful links", () => {
  const enrichment = validateEnrichment({
    profile: "product",
    confidence: 0.91,
    generated_at: "2026-08-04T00:00:00.000Z",
    source: { author: "Team", publisher: "Granola", published_at: "2026-01-02", source_url: "https://granola.ai" },
    summary: "Granola is an AI meeting notes product.",
    sections: [
      { title: "What it does", body: "It transcribes meetings and turns notes into summaries.", links: [{ url: "https://granola.ai", label: "Official site", reason: "Primary source" }] },
      { title: "", body: "This section has no title and should be dropped." },
    ],
    links: [
      { category: "official", url: "https://granola.ai", label: "Granola" },
      { category: "github", url: "javascript:alert(1)", label: "Bad" },
    ],
    evidence: [{ kind: "url", ref: "https://granola.ai", title: "Granola" }],
  }, { title: "Granola AI meeting", kind: "text", sourceUrl: null, text: "Granola AI meeting", sensitive: false });

  expect(enrichment.profile).toBe("product");
  expect(enrichment.confidence).toBe(0.91);
  expect(enrichment.source.publisher).toBe("Granola");
  expect(enrichment.sections).toHaveLength(1);
  expect(enrichment.sections[0].title).toBe("What it does");
  expect(enrichment.links).toEqual([{ category: "official", url: "https://granola.ai", label: "Granola" }]);
  expect(enrichment.evidence).toEqual([{ kind: "url", ref: "https://granola.ai", title: "Granola" }]);
});

test("fallbackEnrichment creates a local-only general summary", () => {
  const enrichment = fallbackEnrichment({
    title: "Private note",
    kind: "text",
    sourceUrl: null,
    text: "Granola AI meeting. Check if it records calls and summarizes action items.",
    sensitive: false,
  });

  expect(enrichment.profile).toBe("general");
  expect(enrichment.confidence).toBe(0.35);
  expect(enrichment.summary).toContain("Granola AI meeting");
  expect(enrichment.sections.map((s) => s.title)).toContain("Main ideas");
  expect(enrichment.evidence).toEqual([{ kind: "chunk", ref: "local-content", title: "Private note" }]);
});

test("buildEnrichmentChunks emits searchable anchored chunks", () => {
  const enrichment = validateEnrichment({
    profile: "technical",
    confidence: 0.8,
    summary: "A concise technical summary.",
    sections: [{ title: "Main ideas", body: "Use retrieval, cite evidence, avoid guessing." }],
    links: [{ category: "docs", url: "https://example.com/docs", label: "Docs", reason: "Reference" }],
    evidence: [],
  }, { title: "RAG note", kind: "text", sourceUrl: null, text: "RAG note", sensitive: false });

  expect(buildEnrichmentChunks(enrichment).map((c) => c.anchor)).toEqual([
    "enrichment-summary",
    "enrichment-main-ideas",
    "enrichment-links",
  ]);
});

test("buildTextNoteWebQuery uses note title and concise text", () => {
  expect(buildTextNoteWebQuery("Granola AI meeting", "Find reviews and official source for the meeting notes app."))
    .toBe("Granola AI meeting Find reviews and official source for the meeting notes app.");
});

test("enrichItem researches non-sensitive text notes and validates model output", async () => {
  const enrichment = await enrichItem({
    title: "Granola AI meeting",
    kind: "text",
    sourceUrl: null,
    chunks: [{ text: "Granola AI meeting", anchor: "note" }],
    sensitive: false,
  }, {
    hasWeb: () => true,
    searchWeb: async () => [{ title: "Granola", url: "https://granola.ai", snippet: "AI meeting notes", provider: "firecrawl" }],
    scrapeWeb: async () => ({ title: "Granola", url: "https://granola.ai", markdown: "Granola is an AI meeting notes app.", description: "AI notes", provider: "firecrawl" }),
    generateJson: async () => ({
      profile: "product",
      confidence: 0.86,
      summary: "Granola is an AI meeting notes app.",
      sections: [{ title: "What it does", body: "It helps capture and summarize meetings." }],
      links: [{ category: "official", url: "https://granola.ai", label: "Official site" }],
      evidence: [{ kind: "url", ref: "https://granola.ai", title: "Granola" }],
    }),
  });

  expect(enrichment.profile).toBe("product");
  expect(enrichment.summary).toContain("AI meeting notes");
  expect(enrichment.links[0].url).toBe("https://granola.ai");
});

test("enrichItem skips web research for sensitive text notes", async () => {
  let searched = false;
  const enrichment = await enrichItem({
    title: "Private meeting",
    kind: "text",
    sourceUrl: null,
    chunks: [{ text: "private secret planning note", anchor: "note" }],
    sensitive: true,
  }, {
    hasWeb: () => true,
    searchWeb: async () => { searched = true; return []; },
    scrapeWeb: async () => { throw new Error("not called"); },
    generateJson: async () => { throw new Error("not called"); },
  });

  expect(searched).toBe(false);
  expect(enrichment.confidence).toBeLessThanOrEqual(0.35);
  expect(enrichment.evidence).toEqual([{ kind: "chunk", ref: "local-content", title: "Private meeting" }]);
});
