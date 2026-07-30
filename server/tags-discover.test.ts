import { test, expect } from "bun:test";
import { extractTagLabel, greedyClusters, type DiscoverableItem } from "./src/tags/discover.ts";

function unit(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

const item = (id: string, title: string, text: string, vec: number[]): DiscoverableItem => ({
  id,
  title,
  text,
  vec: unit(vec),
});

test("greedyClusters groups close vectors and leaves distant vectors out", () => {
  const clusters = greedyClusters(
    [
      item("a", "Alpha", "raft consensus", [1, 0]),
      item("b", "Beta", "raft logs", [0.98, 0.02]),
      item("c", "Gamma", "cream soda", [0, 1]),
    ],
    0.95,
    2,
  );

  expect(clusters.map((c) => c.items.map((i) => i.id))).toEqual([["a", "b"]]);
});

test("extractTagLabel prefers repeated bigrams", () => {
  expect(
    extractTagLabel([
      "Kitchen drainer walnut kitchen drainer hardware",
      "Modern kitchen drainer storage",
    ]),
  ).toBe("kitchen drainer");
});

test("extractTagLabel ignores stop words", () => {
  expect(extractTagLabel(["the and for kitchen the and for kitchen fixtures"])).toBe("kitchen fixtures");
});

test("extractTagLabel rejects duplicate normalized names", () => {
  expect(extractTagLabel(["kitchen drainer kitchen drainer"], new Set(["kitchen drainer"]))).toBeNull();
});

test("extractTagLabel ignores URL/domain noise", () => {
  expect(extractTagLabel(["cnn com cnn com article", "cnn com news article"])).toBe("article news");
});
