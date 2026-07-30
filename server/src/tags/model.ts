export type TagSource = "system" | "user" | "discovered";
export type ItemTagSource = "system-auto" | "user-auto" | "user-manual" | "discovered-auto";

export type TagConcept = {
  id: string;
  name: string;
  normalized_name: string;
  source: TagSource;
  description: string | null;
  label_embedding: number[];
  learned_embedding: number[] | null;
};

export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function assertValidTagName(name: string): string {
  const normalized = normalizeTagName(name);
  if (!normalized) throw new Error("tag name cannot be empty");
  return normalized;
}

export function normalizeVector(v: number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

export function blendVectors(label: number[], examples: number[], exampleWeight = 0.5): number[] {
  const w = Math.max(0, Math.min(1, exampleWeight));
  if (label.length !== examples.length) throw new Error("cannot blend vectors with different dimensions");
  return normalizeVector(label.map((x, i) => x * (1 - w) + examples[i] * w));
}

export function parseVector(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== "number")) throw new Error("invalid vector JSON");
  return raw as number[];
}
