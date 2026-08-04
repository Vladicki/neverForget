# Automatic Adaptive Enrichment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically generate adaptive structured context for links, videos, and plain text notes during ingest, with web-backed enrichment for non-sensitive notes.

**Architecture:** Add a focused enrichment module beside the existing extraction module. Ingest prepares cleaned chunks, gathers optional web evidence for text notes, generates and validates `metadata.enrichment`, then prepends enrichment chunks before embedding. The item UI renders `metadata.enrichment` as a structured context block while preserving original media/content.

**Tech Stack:** Bun, TypeScript, existing Gemini LLM wrapper, existing Firecrawl harness utilities, Postgres JSON metadata, existing chunk/Qdrant ingest path, vanilla TypeScript UI.

## Global Constraints

- Automatic enrichment runs during ingest for links, videos, and plain text notes.
- Plain text notes use web research unless the item is sensitive or Firecrawl is unavailable.
- Ingest must succeed even when enrichment, Firecrawl, or the LLM fails.
- Sensitive items must not trigger web search and must use local-only fallback enrichment.
- Unsupported fields are omitted rather than hallucinated.
- `metadata.enrichment` is the UI source of truth.
- Generated enrichment chunks must be searchable.
- Avoid broad refactors; follow existing ingest/extraction patterns.
- No new runtime dependencies.

---

## File Structure

- Create `server/src/ingest/enrichment.ts`: enrichment types, JSON validation, profile classification, evidence gathering, LLM call, fallback, and chunk building.
- Modify `server/src/ingest/ingest.ts`: call enrichment after extraction and include enrichment metadata/chunks.
- Modify `server/ingest-extraction-integration.test.ts`: assert enrichment metadata and chunks are produced, including fallback for sensitive items.
- Create `server/enrichment.test.ts`: focused tests for validation, fallback, chunk building, and mocked web evidence.
- Modify `src/workspace-utils.ts`: add UI-safe enrichment types and `renderStructuredContext()` helper.
- Modify `src/workspace-utils.test.ts`: test structured context rendering and escaping.
- Modify `src/item.ts`: render the structured context block for videos, links, and text notes.
- Modify `src/style.css`: add minimal styling for structured context sections and source links.

---

### Task 1: Enrichment schema, validation, fallback, and chunk building

**Files:**
- Create: `server/src/ingest/enrichment.ts`
- Test: `server/enrichment.test.ts`

**Interfaces:**
- Produces: `type EnrichmentProfile = "technical" | "product" | "art_inspiration" | "general"`
- Produces: `type ItemEnrichment`
- Produces: `validateEnrichment(raw: unknown, fallback: EnrichmentFallbackInput): ItemEnrichment`
- Produces: `fallbackEnrichment(input: EnrichmentFallbackInput): ItemEnrichment`
- Produces: `buildEnrichmentChunks(enrichment: ItemEnrichment): RawChunk[]`

- [ ] **Step 1: Write failing tests for validation and fallback**

Create `server/enrichment.test.ts`:

```ts
import { expect, test } from "bun:test";
import { buildEnrichmentChunks, fallbackEnrichment, validateEnrichment } from "./src/ingest/enrichment.ts";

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
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `bun test server/enrichment.test.ts`

Expected: FAIL because `server/src/ingest/enrichment.ts` does not exist.

- [ ] **Step 3: Implement schema, validation, fallback, and chunk builder**

Create `server/src/ingest/enrichment.ts`:

```ts
import type { RawChunk } from "./chunk.ts";

export type EnrichmentProfile = "technical" | "product" | "art_inspiration" | "general";
export type EnrichmentLinkCategory = "official" | "github" | "docs" | "reviews" | "references" | "related";

export type EnrichmentLink = {
  category: EnrichmentLinkCategory;
  url: string;
  label: string;
  reason?: string;
};

export type EnrichmentSection = {
  title: string;
  body: string;
  confidence?: number;
  links?: { url: string; label: string; reason?: string }[];
};

export type ItemEnrichment = {
  profile: EnrichmentProfile;
  confidence: number;
  generated_at: string;
  source: {
    author?: string;
    publisher?: string;
    channel?: string;
    published_at?: string;
    source_url?: string;
  };
  summary: string;
  sections: EnrichmentSection[];
  links: EnrichmentLink[];
  evidence: { kind: "chunk" | "url"; ref: string; title?: string }[];
};

export type EnrichmentFallbackInput = {
  title: string;
  kind: string;
  sourceUrl?: string | null;
  text: string;
  sensitive?: boolean;
};

const PROFILES = new Set<EnrichmentProfile>(["technical", "product", "art_inspiration", "general"]);
const LINK_CATEGORIES = new Set<EnrichmentLinkCategory>(["official", "github", "docs", "reviews", "references", "related"]);

export function validateEnrichment(raw: unknown, fallback: EnrichmentFallbackInput): ItemEnrichment {
  const obj = isRecord(raw) ? raw : {};
  const profile = PROFILES.has(obj.profile as EnrichmentProfile) ? obj.profile as EnrichmentProfile : inferProfile(fallback);
  const source = isRecord(obj.source) ? obj.source : {};
  const summary = textOf(obj.summary).slice(0, 1800) || fallbackSummary(fallback);
  const sections = arrayOf(obj.sections).map(sectionOf).filter((s): s is EnrichmentSection => !!s).slice(0, 10);
  const links = arrayOf(obj.links).map(linkOf).filter((l): l is EnrichmentLink => !!l).slice(0, 20);
  const evidence = arrayOf(obj.evidence).map(evidenceOf).filter((e): e is ItemEnrichment["evidence"][number] => !!e).slice(0, 20);

  return {
    profile,
    confidence: clampNumber(obj.confidence, 0, 1, sections.length ? 0.7 : 0.35),
    generated_at: validDateString(obj.generated_at) ?? new Date().toISOString(),
    source: {
      author: optionalText(source.author, 160),
      publisher: optionalText(source.publisher, 160),
      channel: optionalText(source.channel, 160),
      published_at: optionalText(source.published_at, 80),
      source_url: safeUrl(source.source_url) ?? fallback.sourceUrl ?? undefined,
    },
    summary,
    sections: sections.length ? sections : fallbackSections(fallback),
    links,
    evidence: evidence.length ? evidence : [{ kind: "chunk", ref: "local-content", title: fallback.title }],
  };
}

export function fallbackEnrichment(input: EnrichmentFallbackInput): ItemEnrichment {
  return validateEnrichment({
    profile: inferProfile(input),
    confidence: input.sensitive ? 0.25 : 0.35,
    summary: fallbackSummary(input),
    sections: fallbackSections(input),
    links: [],
    evidence: [{ kind: "chunk", ref: "local-content", title: input.title }],
  }, input);
}

export function buildEnrichmentChunks(enrichment: ItemEnrichment): RawChunk[] {
  const chunks: RawChunk[] = [];
  chunks.push({
    anchor: "enrichment-summary",
    text: [
      `Profile: ${enrichment.profile}`,
      `Summary: ${enrichment.summary}`,
      enrichment.source.author ? `Author: ${enrichment.source.author}` : "",
      enrichment.source.publisher ? `Source: ${enrichment.source.publisher}` : "",
      enrichment.source.channel ? `Channel: ${enrichment.source.channel}` : "",
      enrichment.source.published_at ? `Created or published: ${enrichment.source.published_at}` : "",
    ].filter(Boolean).join("\n"),
  });

  for (const section of enrichment.sections) {
    const anchor = `enrichment-${slug(section.title)}`;
    const links = (section.links ?? []).map((l) => `- ${l.label}: ${l.url}${l.reason ? ` (${l.reason})` : ""}`).join("\n");
    chunks.push({ text: `${section.title}:\n${section.body}${links ? `\nLinks:\n${links}` : ""}`, anchor });
  }

  if (enrichment.links.length) {
    chunks.push({
      anchor: "enrichment-links",
      text: `Useful links:\n${enrichment.links.map((l) => `- [${l.category}] ${l.label}: ${l.url}${l.reason ? ` - ${l.reason}` : ""}`).join("\n")}`,
    });
  }

  return chunks.filter((chunk) => chunk.text.trim().length > 0);
}

function inferProfile(input: EnrichmentFallbackInput): EnrichmentProfile {
  const text = `${input.title}\n${input.text}`.toLowerCase();
  if (/\b(api|github|code|database|server|model|rag|framework|library|docs?|technical|architecture)\b/.test(text)) return "technical";
  if (/\b(product|app|pricing|startup|saas|tool|meeting|ai)\b/.test(text)) return "product";
  if (/\b(art|artist|visual|style|mood|inspiration|design|photo|film|music|aesthetic)\b/.test(text)) return "art_inspiration";
  return "general";
}

function fallbackSummary(input: EnrichmentFallbackInput): string {
  const text = input.text.replace(/\s+/g, " ").trim();
  return (text || input.title).slice(0, 500);
}

function fallbackSections(input: EnrichmentFallbackInput): EnrichmentSection[] {
  const title = inferProfile(input) === "technical" || inferProfile(input) === "product" ? "Main functionality" : "Main ideas";
  return [{ title, body: fallbackSummary(input), confidence: input.sensitive ? 0.25 : 0.35 }];
}

function sectionOf(value: unknown): EnrichmentSection | null {
  if (!isRecord(value)) return null;
  const title = textOf(value.title).slice(0, 120);
  const body = textOf(value.body).slice(0, 2400);
  if (!title || !body) return null;
  const links = arrayOf(value.links).map((link) => {
    if (!isRecord(link)) return null;
    const url = safeUrl(link.url);
    const label = textOf(link.label).slice(0, 120);
    if (!url || !label) return null;
    return { url, label, reason: optionalText(link.reason, 160) };
  }).filter((link): link is { url: string; label: string; reason?: string } => !!link).slice(0, 8);
  return { title, body, confidence: optionalNumber(value.confidence, 0, 1), ...(links.length ? { links } : {}) };
}

function linkOf(value: unknown): EnrichmentLink | null {
  if (!isRecord(value)) return null;
  const category = LINK_CATEGORIES.has(value.category as EnrichmentLinkCategory) ? value.category as EnrichmentLinkCategory : null;
  const url = safeUrl(value.url);
  const label = textOf(value.label).slice(0, 120);
  if (!category || !url || !label) return null;
  return { category, url, label, reason: optionalText(value.reason, 160) };
}

function evidenceOf(value: unknown): ItemEnrichment["evidence"][number] | null {
  if (!isRecord(value)) return null;
  const kind = value.kind === "chunk" || value.kind === "url" ? value.kind : null;
  const ref = kind === "url" ? safeUrl(value.ref) : textOf(value.ref).slice(0, 200);
  if (!kind || !ref) return null;
  return { kind, ref, title: optionalText(value.title, 160) };
}

function safeUrl(value: unknown): string | undefined {
  const raw = textOf(value);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return ["http:", "https:", "obsidian:"].includes(url.protocol) ? raw : undefined;
  } catch {
    return undefined;
  }
}

function optionalText(value: unknown, max: number): string | undefined {
  const text = textOf(value).slice(0, max);
  return text || undefined;
}

function validDateString(value: unknown): string | undefined {
  const text = textOf(value);
  if (!text) return undefined;
  const date = new Date(text);
  return Number.isNaN(+date) ? undefined : date.toISOString();
}

function optionalNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(min, Math.min(max, value));
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return optionalNumber(value, min, max) ?? fallback;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "section";
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run: `bun test server/enrichment.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/enrichment.test.ts server/src/ingest/enrichment.ts
git commit -m "feat: add enrichment schema"
```

---

### Task 2: Generate enrichment from local content and optional web evidence

**Files:**
- Modify: `server/src/ingest/enrichment.ts`
- Modify: `server/enrichment.test.ts`

**Interfaces:**
- Consumes: `ItemEnrichment`, `buildEnrichmentChunks`, `fallbackEnrichment`, `validateEnrichment`
- Produces: `type EnrichmentEvidenceSource`
- Produces: `enrichItem(input: EnrichItemInput, deps?: EnrichDeps): Promise<ItemEnrichment>`
- Produces: `buildTextNoteWebQuery(title: string, text: string): string`

- [ ] **Step 1: Add failing tests for web-backed note enrichment and sensitive fallback**

Append to `server/enrichment.test.ts`:

```ts
import { buildTextNoteWebQuery, enrichItem } from "./src/ingest/enrichment.ts";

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
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `bun test server/enrichment.test.ts`

Expected: FAIL because `enrichItem` and `buildTextNoteWebQuery` are not exported.

- [ ] **Step 3: Implement enrichment generation**

Modify `server/src/ingest/enrichment.ts` by adding these imports at the top:

```ts
import { config } from "../config.ts";
import { generate } from "../llm/gemini.ts";
import { hasFirecrawlConfig, scrapeWeb, searchWeb, type WebScrapeResult, type WebSearchResult } from "../harness/firecrawl.ts";
```

Add these exports after `EnrichmentFallbackInput`:

```ts
export type EnrichmentEvidenceSource = {
  title: string;
  url: string;
  snippet?: string | null;
  markdown?: string;
};

export type EnrichItemInput = {
  title: string;
  kind: string;
  sourceUrl?: string | null;
  chunks: RawChunk[];
  sensitive?: boolean;
  metadata?: Record<string, unknown>;
};

export type EnrichDeps = {
  hasWeb?: () => boolean;
  searchWeb?: (query: string, limit?: number) => Promise<WebSearchResult[]>;
  scrapeWeb?: (url: string) => Promise<WebScrapeResult>;
  generateJson?: (prompt: EnrichmentPrompt) => Promise<unknown>;
};

export type EnrichmentPrompt = {
  title: string;
  kind: string;
  sourceUrl: string | null;
  localText: string;
  metadata: Record<string, unknown>;
  webEvidence: EnrichmentEvidenceSource[];
};
```

Add these functions before `inferProfile`:

```ts
export async function enrichItem(input: EnrichItemInput, deps: EnrichDeps = {}): Promise<ItemEnrichment> {
  const localText = input.chunks.map((c) => c.text).join("\n\n").slice(0, 18_000);
  const fallback = { title: input.title, kind: input.kind, sourceUrl: input.sourceUrl, text: localText, sensitive: input.sensitive };
  if (input.sensitive) return fallbackEnrichment(fallback);

  try {
    const webEvidence = input.kind === "text"
      ? await gatherTextNoteWebEvidence(input.title, localText, deps)
      : [];
    const raw = await (deps.generateJson ?? generateEnrichmentJson)({
      title: input.title,
      kind: input.kind,
      sourceUrl: input.sourceUrl ?? null,
      localText,
      metadata: input.metadata ?? {},
      webEvidence,
    });
    return validateEnrichment(raw, fallback);
  } catch (e) {
    console.warn(`enrichment fallback for ${input.title}: ${(e as Error).message}`);
    return fallbackEnrichment(fallback);
  }
}

export function buildTextNoteWebQuery(title: string, text: string): string {
  return `${title} ${text.replace(/\s+/g, " ").trim()}`.trim().slice(0, 180);
}

async function gatherTextNoteWebEvidence(inputTitle: string, localText: string, deps: EnrichDeps): Promise<EnrichmentEvidenceSource[]> {
  const hasWeb = deps.hasWeb ?? hasFirecrawlConfig;
  if (!hasWeb()) return [];
  const search = deps.searchWeb ?? searchWeb;
  const scrape = deps.scrapeWeb ?? scrapeWeb;
  const results = await search(buildTextNoteWebQuery(inputTitle, localText), 5);
  const evidence: EnrichmentEvidenceSource[] = [];
  for (const result of results.slice(0, 3)) {
    try {
      const scraped = result.markdown ? null : await scrape(result.url);
      evidence.push({
        title: scraped?.title ?? result.title,
        url: scraped?.url ?? result.url,
        snippet: result.snippet ?? scraped?.description ?? null,
        markdown: (result.markdown ?? scraped?.markdown ?? "").slice(0, 6000),
      });
    } catch {
      evidence.push({ title: result.title, url: result.url, snippet: result.snippet, markdown: result.markdown });
    }
  }
  return evidence;
}

async function generateEnrichmentJson(prompt: EnrichmentPrompt): Promise<unknown> {
  const response = await generate({
    model: config.gemini.chatModel,
    temperature: 0,
    system: `Generate adaptive structured memory enrichment. Return only valid JSON with fields: profile, confidence, generated_at, source, summary, sections, links, evidence. Profiles: technical, product, art_inspiration, general. Technical/product items must be concise and functionality-first. Art/inspiration items may describe mood, style, references, and why it matters. Do not invent authors, dates, reviews, GitHub links, docs, pricing, or source links. Omit unsupported sections. Every URL in links or evidence must come from sourceUrl or webEvidence.`,
    contents: [{ role: "user", parts: [{ text: JSON.stringify(prompt).slice(0, 28_000) }] }],
  });
  return parseJsonObject(response.text ?? "{}");
}

function parseJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try { return JSON.parse(trimmed); } catch {}
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  if (fenced) {
    try { return JSON.parse(fenced); } catch {}
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start, end + 1)); } catch {}
  }
  return {};
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run: `bun test server/enrichment.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/enrichment.test.ts server/src/ingest/enrichment.ts
git commit -m "feat: generate adaptive enrichment"
```

---

### Task 3: Integrate enrichment into ingest preparation

**Files:**
- Modify: `server/src/ingest/ingest.ts`
- Modify: `server/ingest-extraction-integration.test.ts`

**Interfaces:**
- Consumes: `enrichItem(input, deps?)`, `buildEnrichmentChunks(enrichment)`
- Produces: `prepareIngestChunksAndExtraction(item, opts?)` returns metadata with both `extraction` and `enrichment`.
- Produces: optional test injection `enricher?: (input: { fallbackText: string; chunks: RawChunk[] }) => Promise<ItemEnrichment>`.

- [ ] **Step 1: Add failing integration tests**

Modify the first import in `server/ingest-extraction-integration.test.ts`:

```ts
import { expect, test } from "bun:test";
import { prepareIngestChunksAndExtraction } from "./src/ingest/ingest.ts";
import type { ItemEnrichment } from "./src/ingest/enrichment.ts";
```

Append this helper and tests:

```ts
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
```

- [ ] **Step 2: Run the integration tests and verify they fail**

Run: `bun test server/ingest-extraction-integration.test.ts`

Expected: FAIL because `metadata.enrichment` is missing and `enricher` is not accepted.

- [ ] **Step 3: Wire enrichment into ingest preparation**

Modify imports in `server/src/ingest/ingest.ts`:

```ts
import { buildEnrichmentChunks, enrichItem, fallbackEnrichment, type ItemEnrichment } from "./enrichment.ts";
```

Modify the `prepareIngestChunksAndExtraction` opts type:

```ts
export async function prepareIngestChunksAndExtraction(item: IngestItem, opts: {
  extractor?: (input: { fallbackText: string; chunks: RawChunk[] }) => Promise<ItemExtraction>;
  enricher?: (input: { fallbackText: string; chunks: RawChunk[] }) => Promise<ItemEnrichment>;
} = {}): Promise<{
  chunks: RawChunk[];
  metadata: Record<string, unknown> & { extraction: ItemExtraction; enrichment: ItemEnrichment };
  graphExtraction: ItemExtraction;
}> {
```

After `const extractionChunks = buildExtractionChunks(extraction);`, add:

```ts
  const enrichment = item.sensitive
    ? fallbackEnrichment({ title: item.title, kind: item.kind, sourceUrl: item.source_url, text: fallbackText, sensitive: true })
    : opts.enricher
      ? await opts.enricher({ fallbackText, chunks: filteredRaw })
      : await enrichItem({ title: item.title, kind: item.kind, sourceUrl: item.source_url, chunks: filteredRaw, sensitive: item.sensitive, metadata: item.metadata });
  const enrichmentChunks = buildEnrichmentChunks(enrichment);
```

Replace the chunk assembly:

```ts
  const structuredOnly = item.kind === "link";
  const structuredChunks = [...extractionChunks, ...enrichmentChunks];
  const chunks = structuredOnly ? structuredChunks : [...structuredChunks, ...filteredRaw];
```

Add `enrichment` into returned metadata:

```ts
      enrichment,
```

- [ ] **Step 4: Run integration tests and server tests**

Run: `bun test server/enrichment.test.ts server/ingest-extraction-integration.test.ts server/youtube.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/ingest/ingest.ts server/ingest-extraction-integration.test.ts
git commit -m "feat: store enrichment during ingest"
```

---

### Task 4: Render structured context in the item UI

**Files:**
- Modify: `src/workspace-utils.ts`
- Modify: `src/workspace-utils.test.ts`
- Modify: `src/item.ts`
- Modify: `src/style.css`

**Interfaces:**
- Produces: `type UiEnrichment`
- Produces: `renderStructuredContext(enrichment: unknown): string`
- Consumes in `src/item.ts`: `renderStructuredContext(it.metadata.enrichment)`

- [ ] **Step 1: Add failing UI helper tests**

Modify imports in `src/workspace-utils.test.ts` to include:

```ts
  renderStructuredContext,
```

Append tests:

```ts
test("renders structured context sections and grouped links safely", () => {
  const html = renderStructuredContext({
    profile: "product",
    confidence: 0.82,
    source: { publisher: "Granola", published_at: "2026-01-02", source_url: "https://granola.ai" },
    summary: "Granola summarizes meetings.",
    sections: [{ title: "What it does", body: "Turns notes into summaries.", links: [{ url: "https://granola.ai", label: "Official" }] }],
    links: [{ category: "official", url: "https://granola.ai", label: "Granola" }],
  });

  expect(html).toContain("Structured context");
  expect(html).toContain("Granola summarizes meetings.");
  expect(html).toContain("What it does");
  expect(html).toContain("href=\"https://granola.ai\"");
});

test("renderStructuredContext escapes unsafe content and skips bad urls", () => {
  const html = renderStructuredContext({
    profile: "general",
    confidence: 0.4,
    summary: "<script>alert(1)</script>",
    sections: [{ title: "Main", body: "<b>safe text</b>" }],
    links: [{ category: "official", url: "javascript:alert(1)", label: "Bad" }],
  });

  expect(html).not.toContain("<script>");
  expect(html).not.toContain("javascript:alert");
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run: `bun test src/workspace-utils.test.ts`

Expected: FAIL because `renderStructuredContext` is missing.

- [ ] **Step 3: Implement UI helper**

Add to `src/workspace-utils.ts` after `visualAssetUrl`:

```ts
export type UiEnrichment = {
  profile?: string;
  confidence?: number;
  source?: { author?: string; publisher?: string; channel?: string; published_at?: string; source_url?: string };
  summary?: string;
  sections?: Array<{ title?: string; body?: string; confidence?: number; links?: Array<{ url?: string; label?: string; reason?: string }> }>;
  links?: Array<{ category?: string; url?: string; label?: string; reason?: string }>;
};

export function renderStructuredContext(enrichment: unknown): string {
  if (!enrichment || typeof enrichment !== 'object') return '';
  const e = enrichment as UiEnrichment;
  const summary = typeof e.summary === 'string' ? e.summary.trim() : '';
  const sections = Array.isArray(e.sections) ? e.sections.filter((s) => s.title && s.body) : [];
  const links = Array.isArray(e.links) ? e.links.filter((l) => safeDisplayHref(l.url)) : [];
  if (!summary && !sections.length && !links.length) return '';

  const sourceBits = [
    e.source?.author,
    e.source?.publisher,
    e.source?.channel,
    e.source?.published_at,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const sourceUrl = safeDisplayHref(e.source?.source_url);
  const sourceHtml = sourceBits.length || sourceUrl
    ? `<div class="structured-source">${sourceBits.map(escapeHtml).join(' · ')}${sourceUrl ? ` · <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">source ↗</a>` : ''}</div>`
    : '';
  const confidence = typeof e.confidence === 'number' && e.confidence < 0.5 ? '<span class="structured-low">limited evidence</span>' : '';
  const sectionHtml = sections.map((section) => {
    const sectionLinks = Array.isArray(section.links) ? section.links.filter((l) => safeDisplayHref(l.url)) : [];
    return `<section class="structured-section"><h3>${escapeHtml(String(section.title))}</h3><p>${escapeHtml(String(section.body)).replace(/\n/g, '<br>')}</p>${renderInlineLinks(sectionLinks)}</section>`;
  }).join('');
  const linksHtml = links.length ? `<div class="structured-links"><h3>Links</h3>${renderInlineLinks(links)}</div>` : '';
  return `<aside class="structured-context"><div class="structured-head"><span>Structured context</span>${confidence}</div>${sourceHtml}${summary ? `<p class="structured-summary">${escapeHtml(summary)}</p>` : ''}${sectionHtml}${linksHtml}</aside>`;
}

function renderInlineLinks(links: Array<{ url?: string; label?: string; reason?: string; category?: string }>): string {
  if (!links.length) return '';
  return `<ul>${links.map((link) => {
    const href = safeDisplayHref(link.url)!;
    const prefix = link.category ? `[${link.category}] ` : '';
    const reason = link.reason ? ` — ${escapeHtml(link.reason)}` : '';
    return `<li><a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(prefix + (link.label || href))}</a>${reason}</li>`;
  }).join('')}</ul>`;
}

function safeDisplayHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return ['http:', 'https:', 'obsidian:'].includes(url.protocol) ? raw : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Wire helper into item renderers**

Modify the import in `src/item.ts`:

```ts
import { realTranscriptChunks, renderStructuredContext, videoContextChunks, videoPlaybackUrl, videoStartSeconds, visualAssetUrl, youtubeEmbedUrl, type UiAsset } from './workspace-utils'
```

In `renderVideo`, before the return, add:

```ts
  const structured = renderStructuredContext(it.metadata.enrichment)
```

Then include `structured` after `contextHtml`:

```ts
    contextHtml +
    structured +
```

In `renderText`, before the return, add:

```ts
  const structured = renderStructuredContext(it.metadata.enrichment)
```

Then include `structured` after the consent summary and before the note body.

In `renderLink`, before the return, add:

```ts
  const structured = renderStructuredContext(it.metadata.enrichment)
```

Then include `structured` after the existing page summary and before captured text.

- [ ] **Step 5: Add minimal styles**

Append to the item detail section in `src/style.css` near `.summary` and `.transcript` styles:

```css
.structured-context {
  margin: 14px 0;
  padding: 14px;
  border: 1px solid var(--line);
  border-left: 2px solid var(--signal);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--bg-panel) 84%, transparent);
}
.structured-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ink-dim);
  margin-bottom: 8px;
}
.structured-low { color: var(--signal); }
.structured-source { font-size: 12px; color: var(--ink-dim); margin-bottom: 8px; }
.structured-source a, .structured-links a, .structured-section a { color: var(--ink); text-decoration: underline; text-decoration-thickness: 1px; }
.structured-summary { font-size: 14px; line-height: 1.65; margin-bottom: 10px; }
.structured-section { margin-top: 10px; }
.structured-section h3, .structured-links h3 { font-family: var(--font-display); font-size: 16px; margin: 0 0 4px; }
.structured-section p { font-size: 13px; line-height: 1.65; color: var(--ink); }
.structured-context ul { margin: 6px 0 0 18px; padding: 0; }
.structured-context li { font-size: 12px; line-height: 1.5; color: var(--ink-dim); }
```

- [ ] **Step 6: Run UI tests and build**

Run: `bun test src/workspace-utils.test.ts && bun run build`

Expected: PASS and Vite build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/workspace-utils.ts src/workspace-utils.test.ts src/item.ts src/style.css
git commit -m "feat: render structured enrichment"
```

---

### Task 5: Full regression pass and documentation check

**Files:**
- Modify only if needed: files changed by prior tasks

**Interfaces:**
- Consumes all prior task outputs.
- Produces a verified feature branch ready for review.

- [ ] **Step 1: Run targeted server tests**

Run:

```bash
bun test server/enrichment.test.ts server/ingest-extraction-integration.test.ts server/youtube.test.ts server/harness-firecrawl.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run targeted frontend tests and build**

Run:

```bash
bun test src/workspace-utils.test.ts && bun run build
```

Expected: PASS.

- [ ] **Step 3: Run all tests**

Run:

```bash
bun test
```

Expected: PASS, or only pre-existing environmental/time-sensitive failures unrelated to this feature. If the existing search timeout appears again, document it in the final handoff with the exact failing test name.

- [ ] **Step 4: Inspect changed files**

Run:

```bash
git diff --check
git status --short
```

Expected: `git diff --check` prints no whitespace errors. `git status --short` shows only intended files or is clean after committing.

- [ ] **Step 5: Commit any verification fixes**

If Step 3 or Step 4 required small fixes, commit them:

```bash
git add server/src/ingest/enrichment.ts server/src/ingest/ingest.ts server/enrichment.test.ts server/ingest-extraction-integration.test.ts src/workspace-utils.ts src/workspace-utils.test.ts src/item.ts src/style.css
git commit -m "fix: stabilize automatic enrichment"
```

If no fixes were needed, do not create an empty commit.

---

## Self-Review

- Spec coverage: Tasks cover schema, adaptive profiles, web-backed text note research, sensitive fallback, searchable chunks, item UI rendering, and failure behavior.
- Placeholder scan: no TBD/TODO/implement-later placeholders remain.
- Type consistency: `ItemEnrichment`, `enrichItem`, `buildEnrichmentChunks`, and `renderStructuredContext` are introduced before use and referenced consistently.
