// Sensitivity check for Notes-tier connectors. Runs BEFORE embedding.
// Three tiers (see ADR phase-002):
//   excluded → deterministic regex match; chunk never embedded, never stored.
//   review   → uncertain PII; kept but flagged sensitive (agent layer hides it).
//   auto     → benign; ingested normally.
// Deterministic tier is offline (no LLM quota) and always runs.
import type { RawChunk } from "./chunk.ts";

export type Tier = "excluded" | "review" | "auto";

export type ScanHit = { tier: Tier; reason: string; excerpt: string };

export type ScanResult = {
  tier: Tier; // worst tier found in the text
  hits: ScanHit[];
};

// --- deterministic "excluded" detectors -------------------------------------
// Each returns a reason string when it fires. Order = specificity.
const PATTERNS: { reason: string; re: RegExp; luhn?: boolean }[] = [
  { reason: "api secret / access key", re: /\b(AWS_SECRET_ACCESS_KEY|SECRET_ACCESS_KEY|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key)\b\s*[:=]/i },
  { reason: "bearer / token literal", re: /\b(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/ },
  { reason: "password", re: /\b(pass(word|wd)?|passphrase)\b\s*[:=]?\s*\S{3,}/i },
  { reason: "2FA / backup codes", re: /\b(2fa|two[- ]?factor|backup|recovery)\b.{0,12}\bcodes?\b/i },
  { reason: "IBAN", re: /\b[A-Z]{2}\d{2}[ ]?(?:\d{4}[ ]?){2,7}\d{1,4}\b/ },
  { reason: "CVV / card security code", re: /\b(cvv|cvc|card\s?security\s?code)\b\s*[:=#]?\s*\d{3,4}\b/i },
  { reason: "PIN", re: /\bPIN\b\s*[:=#]?\s*\d{4,6}\b/ },
  { reason: "card number", re: /\b(?:\d[ -]?){13,19}\b/, luhn: true },
];

// --- "review" heuristics (offline; LLM tier refines these when available) ----
const REVIEW: { reason: string; re: RegExp }[] = [
  { reason: "phone number", re: /(?<!\d)(\+?\d[\d ()-]{7,}\d)(?!\d)/ },
  { reason: "street address", re: /\b\d{1,5}\s+([A-Z][a-z]+\s){1,3}(street|st|avenue|ave|road|rd|lane|ln|drive|dr|blvd|boulevard)\b/i },
  { reason: "email address", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ },
  { reason: "salary / money figure", re: /\b(salary|comp|compensation|\$)\s*[:=]?\s*\$?\s?\d{2,3}[,.]?\d{3}\b/i },
];

// Luhn check to cut false positives on any 13–19 digit run.
function luhnValid(s: string): boolean {
  const digits = s.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (alt) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function excerptAround(text: string, idx: number, len: number): string {
  const start = Math.max(0, idx - 12);
  const raw = text.slice(start, idx + len + 12).replace(/\s+/g, " ").trim();
  return raw.length > 80 ? raw.slice(0, 77) + "…" : raw;
}

// Scan one text blob. Deterministic only — no network, no quota.
export function scanText(text: string): ScanResult {
  const hits: ScanHit[] = [];
  for (const p of PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    if (p.luhn && !luhnValid(m[0])) continue;
    hits.push({ tier: "excluded", reason: p.reason, excerpt: excerptAround(text, m.index, m[0].length) });
  }
  if (hits.length === 0) {
    for (const p of REVIEW) {
      const m = p.re.exec(text);
      if (!m) continue;
      hits.push({ tier: "review", reason: p.reason, excerpt: excerptAround(text, m.index, m[0].length) });
    }
  }
  const tier: Tier = hits.some((h) => h.tier === "excluded")
    ? "excluded"
    : hits.some((h) => h.tier === "review")
      ? "review"
      : "auto";
  return { tier, hits };
}

export type ScannedChunks = {
  kept: RawChunk[]; // safe to embed
  excludedCount: number; // dropped, never stored
  reviewHits: ScanHit[]; // present in kept chunks; flag item sensitive
  sensitive: boolean; // any review-tier survivor
};

// Filter a chunk list: drop excluded chunks entirely, keep the rest, and report
// whether survivors carry review-tier PII (→ ingest with sensitive:true).
export function scanChunks(chunks: RawChunk[]): ScannedChunks {
  const kept: RawChunk[] = [];
  const reviewHits: ScanHit[] = [];
  let excludedCount = 0;
  for (const c of chunks) {
    const r = scanText(c.text);
    if (r.tier === "excluded") {
      excludedCount++;
      continue;
    }
    if (r.tier === "review") reviewHits.push(...r.hits);
    kept.push(c);
  }
  return { kept, excludedCount, reviewHits, sensitive: reviewHits.length > 0 };
}
