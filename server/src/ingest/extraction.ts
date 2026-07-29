import { config } from "../config.ts";
import { generate } from "../llm/gemini.ts";
import { chunkText, type RawChunk } from "./chunk.ts";

export const EXTRACT_MAX_CHUNK_CALLS = 8;
export const EXTRACT_MAX_ENTITIES = 50;
export const EXTRACT_MAX_RELATIONSHIPS = 80;

export type ExtractedEntity = {
  name: string;
  type: string;
  description?: string;
};

export type ExtractedClaim = {
  text: string;
  quote?: string;
};

export type UsefulLink = {
  url: string;
  label: string;
  reason: string;
};

export type ExtractedRelationship = {
  subject: string;
  predicate: string;
  object: string;
  quote: string;
  confidence?: number;
};

export type ItemExtraction = {
  status: "ok" | "fallback" | "failed";
  confidence: number;
  content_type: string;
  audience: string | null;
  what_it_is: string;
  summary: string;
  key_points: string[];
  topics: string[];
  entities: ExtractedEntity[];
  claims: ExtractedClaim[];
  useful_links: UsefulLink[];
  relationships: ExtractedRelationship[];
};

const JUNK_LINE = /^(home|pricing|login|log in|sign up|subscribe(?: to our newsletter)?|accept cookies|cookie settings|privacy policy|terms of service|about|contact|rss)$/i;
const JUNK_LINK = /(privacy|terms|cookie|login|signup|sign-up|subscribe|newsletter|twitter\.com|x\.com|facebook\.com|instagram\.com|linkedin\.com|youtube\.com\/(@|channel|user)|\/about\/?$|\/contact\/?$)/i;
const USEFUL_LINK = /(docs?|documentation|github\.com|gitlab\.com|source|reference|paper|article|guide|api|repo|repository|product|download|spec|manual)/i;

export function cleanContentForExtraction(input: string): string {
  const lines = input
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => stripMarkdownLink(line).trimEnd());

  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (kept.length && kept[kept.length - 1] !== "") kept.push("");
      continue;
    }
    if (JUNK_LINE.test(trimmed)) continue;
    if (isDenseNavLine(trimmed)) continue;
    kept.push(line.trimEnd());
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function filterRawChunksForSearch(chunks: RawChunk[]): RawChunk[] {
  const cleaned = chunks.map((chunk) => ({ ...chunk, text: cleanContentForExtraction(chunk.text) }));
  return cleaned.filter((chunk) => {
    const text = chunk.text.trim();
    if (!text) return false;
    if (text.length < 60 && isDenseNavLine(text)) return false;
    if (JUNK_LINE.test(text)) return false;
    const words = text.split(/\s+/).filter(Boolean);
    return words.length >= 8 || text.length >= 80;
  });
}

export function filterUsefulLinks(links: UsefulLink[]): UsefulLink[] {
  const seen = new Set<string>();
  const out: UsefulLink[] = [];
  for (const link of links) {
    const url = String(link.url ?? "").trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const haystack = `${url} ${link.label ?? ""} ${link.reason ?? ""}`;
    if (JUNK_LINK.test(haystack) && !USEFUL_LINK.test(haystack)) continue;
    if (!USEFUL_LINK.test(haystack)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, label: textOf(link.label).slice(0, 120), reason: textOf(link.reason).slice(0, 160) });
  }
  return out.slice(0, 20);
}

export function validateExtraction(raw: unknown): ItemExtraction {
  const obj = isRecord(raw) ? raw : {};
  const status = obj.status === "ok" || obj.status === "failed" || obj.status === "fallback" ? obj.status : "ok";
  return {
    status,
    confidence: clampNumber(obj.confidence, 0, 1, status === "ok" ? 0.7 : 0.35),
    content_type: textOf(obj.content_type || "unknown").slice(0, 80) || "unknown",
    audience: obj.audience == null ? null : textOf(obj.audience).slice(0, 120) || null,
    what_it_is: textOf(obj.what_it_is).slice(0, 500),
    summary: textOf(obj.summary).slice(0, 2400),
    key_points: stringArray(obj.key_points, 20, 300),
    topics: stringArray(obj.topics, 30, 80),
    entities: entityArray(obj.entities).slice(0, EXTRACT_MAX_ENTITIES),
    claims: claimArray(obj.claims).slice(0, 40),
    useful_links: filterUsefulLinks(linkArray(obj.useful_links)),
    relationships: relationshipArray(obj.relationships).slice(0, EXTRACT_MAX_RELATIONSHIPS),
  };
}

export function fallbackExtraction(input: { title: string; kind: string; sourceUrl?: string | null; text: string }): ItemExtraction {
  const cleaned = cleanContentForExtraction(input.text);
  const summary = firstSentences(cleaned, 3) || input.title;
  return {
    status: "fallback",
    confidence: 0.35,
    content_type: input.kind,
    audience: null,
    what_it_is: `${input.title} (${input.kind})`,
    summary,
    key_points: firstSentences(cleaned, 5).split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 5),
    topics: [input.kind].filter(Boolean),
    entities: [],
    claims: [],
    useful_links: extractMarkdownLinks(input.text),
    relationships: [],
  };
}

export function buildExtractionChunks(extraction: ItemExtraction): RawChunk[] {
  const chunks: RawChunk[] = [];
  const summary = [
    `What it is: ${extraction.what_it_is}`,
    `Content type: ${extraction.content_type}`,
    extraction.audience ? `Audience: ${extraction.audience}` : "",
    `Summary: ${extraction.summary}`,
    extraction.topics.length ? `Topics: ${extraction.topics.join(", ")}` : "",
  ].filter(Boolean).join("\n");
  if (summary.trim()) chunks.push({ text: summary, anchor: "extraction-summary" });

  if (extraction.key_points.length) {
    chunks.push({ text: `Key points:\n${extraction.key_points.map((p) => `- ${p}`).join("\n")}`, anchor: "extraction-key-points" });
  }

  if (extraction.claims.length) {
    chunks.push({ text: `Claims:\n${extraction.claims.map((c) => `- ${c.text}${c.quote ? ` Evidence: ${c.quote}` : ""}`).join("\n")}`, anchor: "extraction-claims" });
  }

  const graphLines = [
    ...extraction.entities.map((e) => `Entity: ${e.name} (${e.type})${e.description ? ` - ${e.description}` : ""}`),
    ...extraction.relationships.map((r) => `${r.subject} ${r.predicate} ${r.object}. Evidence: ${r.quote}`),
  ];
  if (graphLines.length) chunks.push({ text: `Graph facts:\n${graphLines.join("\n")}`, anchor: "extraction-graph" });

  return chunks;
}

export async function extractItem(input: {
  title: string;
  kind: string;
  sourceUrl?: string | null;
  chunks: RawChunk[];
  sensitive?: boolean;
}): Promise<ItemExtraction> {
  const text = cleanContentForExtraction(input.chunks.map((c) => c.text).join("\n\n"));
  if (input.sensitive) return fallbackExtraction({ title: input.title, kind: input.kind, sourceUrl: input.sourceUrl, text });
  if (!text.trim()) return fallbackExtraction({ title: input.title, kind: input.kind, sourceUrl: input.sourceUrl, text });

  try {
    const windows = text.length <= 18_000 ? [text] : chunkText(text, Math.ceil(text.split(/\s+/).length / EXTRACT_MAX_CHUNK_CALLS)).map((c) => c.text).slice(0, EXTRACT_MAX_CHUNK_CALLS);
    const partials: ItemExtraction[] = [];
    for (const window of windows) {
      partials.push(validateExtraction(await callExtractor(input.title, input.kind, input.sourceUrl ?? null, window)));
    }
    return mergeExtractions(partials, input.title, input.kind, text);
  } catch (e) {
    console.warn(`extraction fallback for ${input.title}: ${(e as Error).message}`);
    return fallbackExtraction({ title: input.title, kind: input.kind, sourceUrl: input.sourceUrl, text });
  }
}

function mergeExtractions(parts: ItemExtraction[], title: string, kind: string, text: string): ItemExtraction {
  if (!parts.length) return fallbackExtraction({ title, kind, text });
  const entities = dedupeBy(parts.flatMap((p) => p.entities), (e) => `${normalizeName(e.name)}:${normalizeName(e.type)}`).slice(0, EXTRACT_MAX_ENTITIES);
  const relationships = dedupeBy(parts.flatMap((p) => p.relationships), (r) => `${normalizeName(r.subject)}:${normalizeName(r.predicate)}:${normalizeName(r.object)}`).slice(0, EXTRACT_MAX_RELATIONSHIPS);
  const merged = validateExtraction({
    status: parts.some((p) => p.status === "ok") ? "ok" : parts[0].status,
    confidence: Math.max(...parts.map((p) => p.confidence)),
    content_type: parts[0].content_type || kind,
    audience: parts.find((p) => p.audience)?.audience ?? null,
    what_it_is: parts.find((p) => p.what_it_is)?.what_it_is || `${title} (${kind})`,
    summary: parts.map((p) => p.summary).filter(Boolean).join("\n\n") || firstSentences(text, 3),
    key_points: dedupeStrings(parts.flatMap((p) => p.key_points)).slice(0, 20),
    topics: dedupeStrings(parts.flatMap((p) => p.topics)).slice(0, 30),
    entities,
    claims: dedupeBy(parts.flatMap((p) => p.claims), (c) => normalizeName(c.text)).slice(0, 40),
    useful_links: filterUsefulLinks(parts.flatMap((p) => p.useful_links)),
    relationships,
  });
  return merged.summary ? merged : fallbackExtraction({ title, kind, text });
}

async function callExtractor(title: string, kind: string, sourceUrl: string | null, text: string): Promise<unknown> {
  const response = await generate({
    model: config.gemini.chatModel,
    temperature: 0,
    system: `Extract clean structured memory from content. Return only valid JSON with fields: status, confidence, content_type, audience, what_it_is, summary, key_points, topics, entities, claims, useful_links, relationships. Relationships require exact quote evidence from the source. Drop nav, footer, cookie, social, signup, and SEO junk.`,
    contents: [{ role: "user", parts: [{ text: JSON.stringify({ title, kind, sourceUrl, text: text.slice(0, 24_000) }) }] }],
  });
  return parseJsonObject(response.text ?? "{}");
}

function parseJsonObject(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("extractor returned no JSON object");
    return JSON.parse(match[0]);
  }
}

function stripMarkdownLink(line: string): string {
  return line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
}

function isDenseNavLine(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 3 || words.length > 12) return false;
  const navWords = words.filter((w) => /^(home|pricing|login|log|in|sign|up|privacy|terms|about|contact|rss|subscribe)$/i.test(w));
  return navWords.length / words.length >= 0.55;
}

function extractMarkdownLinks(text: string): UsefulLink[] {
  const links: UsefulLink[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) links.push({ url: match[2], label: match[1], reason: "source link" });
  return filterUsefulLinks(links);
}

function firstSentences(text: string, count: number): string {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.slice(0, count).join(" ").slice(0, 1200);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function stringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  return Array.isArray(value) ? dedupeStrings(value.map(textOf).filter(Boolean)).map((s) => s.slice(0, maxLen)).slice(0, maxItems) : [];
}

function entityArray(value: unknown): ExtractedEntity[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (!isRecord(v)) return [];
    const name = textOf(v.name).slice(0, 160);
    if (!name) return [];
    return [{ name, type: textOf(v.type || "unknown").slice(0, 80) || "unknown", description: textOf(v.description).slice(0, 300) || undefined }];
  });
}

function claimArray(value: unknown): ExtractedClaim[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (!isRecord(v)) return [];
    const text = textOf(v.text).slice(0, 600);
    if (!text) return [];
    return [{ text, quote: textOf(v.quote).slice(0, 500) || undefined }];
  });
}

function linkArray(value: unknown): UsefulLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (!isRecord(v)) return [];
    return [{ url: textOf(v.url), label: textOf(v.label || v.url), reason: textOf(v.reason) }];
  });
}

function relationshipArray(value: unknown): ExtractedRelationship[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (!isRecord(v)) return [];
    const subject = textOf(v.subject).slice(0, 160);
    const predicate = textOf(v.predicate).slice(0, 120);
    const object = textOf(v.object).slice(0, 160);
    const quote = textOf(v.quote).slice(0, 700);
    if (!subject || !predicate || !object || !quote) return [];
    return [{ subject, predicate, object, quote, confidence: clampNumber(v.confidence, 0, 1, 0.6) }];
  });
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = normalizeName(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function dedupeBy<T>(values: T[], keyOf: (value: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const value of values) {
    const key = keyOf(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}
