import { test, expect } from "bun:test";
import { assertValidTagName, blendVectors, normalizeTagName, normalizeVector, parseVector } from "./src/tags/model.ts";

test("normalizeTagName is case-insensitive and collapses whitespace", () => {
  expect(normalizeTagName("  ELectrical   Work ")).toBe("electrical work");
  expect(normalizeTagName("DIY")).toBe("diy");
});

test("assertValidTagName rejects empty names", () => {
  expect(() => assertValidTagName("   ")).toThrow("tag name cannot be empty");
});

test("normalizeVector returns a unit vector", () => {
  const v = normalizeVector([3, 4]);
  expect(Math.hypot(...v)).toBeCloseTo(1, 6);
  expect(v[0]).toBeCloseTo(0.6, 6);
});

test("blendVectors blends then renormalizes", () => {
  const v = blendVectors([1, 0], [0, 1], 0.5);
  expect(Math.hypot(...v)).toBeCloseTo(1, 6);
  expect(v[0]).toBeCloseTo(v[1], 6);
});

test("blendVectors rejects dimension mismatch", () => {
  expect(() => blendVectors([1, 0], [1], 0.5)).toThrow("cannot blend vectors with different dimensions");
});

test("parseVector accepts numeric JSON arrays only", () => {
  expect(parseVector([1, 2])).toEqual([1, 2]);
  expect(() => parseVector([1, "x"])).toThrow("invalid vector JSON");
});
