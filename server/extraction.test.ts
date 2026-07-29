import { expect, test } from "bun:test";
import { buildExtractionChunks, cleanContentForExtraction, filterUsefulLinks, fallbackExtraction, filterRawChunksForSearch, validateExtraction } from "./src/ingest/extraction.ts";
import type { RawChunk } from "./src/ingest/chunk.ts";

test("cleanContentForExtraction removes common navigation, cookie, and footer junk", () => {
  const input = `Home | Pricing | Login

# Useful Tool

This tool converts markdown into structured notes for research teams.

Accept cookies
Privacy Policy
Terms of Service
Subscribe to our newsletter`;

  expect(cleanContentForExtraction(input)).toBe(`# Useful Tool

This tool converts markdown into structured notes for research teams.`);
});

test("filterUsefulLinks keeps contextual links and drops generic navigation", () => {
  const links = filterUsefulLinks([
    { url: "https://example.com/docs/api", label: "API docs", reason: "documentation" },
    { url: "https://github.com/acme/project", label: "Source", reason: "repository" },
    { url: "https://example.com/privacy", label: "Privacy", reason: "footer" },
    { url: "https://twitter.com/acme", label: "Twitter", reason: "social" },
  ]);

  expect(links.map((l) => l.url)).toEqual(["https://example.com/docs/api", "https://github.com/acme/project"]);
});

test("validateExtraction coerces valid JSON into capped structured extraction", () => {
  const extraction = validateExtraction({
    status: "ok",
    confidence: 0.9,
    content_type: "article",
    audience: "developers",
    what_it_is: "A technical article",
    summary: "Explains graph retrieval.",
    key_points: ["Dense search helps", "Graph search helps"],
    topics: ["search", "graphs"],
    entities: Array.from({ length: 60 }, (_, i) => ({ name: `Entity ${i}`, type: "concept" })),
    claims: [{ text: "Graph retrieval improves context", quote: "graph retrieval improves context" }],
    useful_links: [{ url: "https://example.com/docs", label: "Docs", reason: "documentation" }],
    relationships: Array.from({ length: 90 }, (_, i) => ({ subject: `Entity ${i}`, predicate: "relates_to", object: `Entity ${i + 1}`, quote: "evidence" })),
  });

  expect(extraction.status).toBe("ok");
  expect(extraction.entities).toHaveLength(50);
  expect(extraction.relationships).toHaveLength(80);
  expect(extraction.useful_links).toHaveLength(1);
});

test("fallbackExtraction creates searchable summary fields without throwing", () => {
  const extraction = fallbackExtraction({
    title: "Graph Notes",
    kind: "markdown",
    sourceUrl: "https://example.com/graph",
    text: "Graph retrieval connects entities to evidence-backed chunks. It improves recall for named concepts.",
  });

  expect(extraction.status).toBe("fallback");
  expect(extraction.what_it_is).toContain("Graph Notes");
  expect(extraction.summary).toContain("Graph retrieval connects entities");
  expect(extraction.topics).toContain("markdown");
});

test("buildExtractionChunks prepends summary, key facts, claims, and graph chunks", () => {
  const chunks = buildExtractionChunks({
    status: "ok",
    confidence: 0.8,
    content_type: "article",
    audience: "engineers",
    what_it_is: "A graph retrieval design",
    summary: "Adds graph search to hybrid retrieval.",
    key_points: ["Entity extraction runs at ingest"],
    topics: ["graph retrieval"],
    entities: [{ name: "GraphArm", type: "component", description: "Graph retrieval arm" }],
    claims: [{ text: "GraphArm returns chunk IDs", quote: "return chunk IDs" }],
    useful_links: [],
    relationships: [{ subject: "GraphArm", predicate: "returns", object: "chunk IDs", quote: "return chunk IDs" }],
  });

  expect(chunks.map((c) => c.anchor)).toEqual(["extraction-summary", "extraction-key-points", "extraction-claims", "extraction-graph"]);
  expect(chunks[0].text).toContain("A graph retrieval design");
  expect(chunks[3].text).toContain("GraphArm returns chunk IDs");
});

test("filterRawChunksForSearch drops junk chunks and keeps substantive chunks", () => {
  const raw: RawChunk[] = [
    { text: "Home Pricing Login Sign up Privacy Terms", anchor: "nav" },
    { text: "This article explains how label propagation clusters entity graphs using evidence-backed relationships.", anchor: "body" },
  ];

  expect(filterRawChunksForSearch(raw)).toEqual([raw[1]]);
});
