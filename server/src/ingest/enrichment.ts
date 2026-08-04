import { config } from "../config.ts";
import { hasFirecrawlConfig, scrapeWeb, searchWeb, type WebScrapeResult, type WebSearchResult } from "../harness/firecrawl.ts";
import { generate } from "../llm/gemini.ts";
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
    sections: sections.length ? sections : fallbackSections(fallback, profile),
    links,
    evidence: evidence.length ? evidence : [{ kind: "chunk", ref: "local-content", title: fallback.title }],
  };
}

export function fallbackEnrichment(input: EnrichmentFallbackInput): ItemEnrichment {
  return validateEnrichment({
    profile: "general",
    confidence: input.sensitive ? 0.25 : 0.35,
    summary: fallbackSummary(input),
    sections: fallbackSections(input, "general"),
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

function fallbackSections(input: EnrichmentFallbackInput, profile: EnrichmentProfile): EnrichmentSection[] {
  const title = profile === "technical" || profile === "product" ? "Main functionality" : "Main ideas";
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
