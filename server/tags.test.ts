import { test, expect } from "bun:test";
import { centroid, dot, mergeRankedTags, rankDiscoveredTags, rankTags, rankUserTags } from "./src/tags/tagger.ts";

function unit(v: number[]): number[] {
  let n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

test("centroid averages and renormalizes to unit length", () => {
  const c = centroid([unit([1, 0, 0]), unit([0, 1, 0])])!;
  expect(Math.hypot(...c)).toBeCloseTo(1, 6);
  // equidistant from both inputs
  expect(dot(c, unit([1, 0, 0]))).toBeCloseTo(dot(c, unit([0, 1, 0])), 6);
});

test("centroid returns null for an item with no vectors", () => {
  expect(centroid([])).toBeNull();
});

test("rankTags picks nearest labels above threshold, sorted, capped", () => {
  const center = unit([1, 0.2, 0]);
  const vocab = [
    { tag: "near", vec: unit([1, 0.1, 0]) },
    { tag: "mid", vec: unit([0.6, 0.6, 0]) },
    { tag: "far", vec: unit([0, 0, 1]) },
  ];
  const tags = rankTags(center, vocab, 0.5, 2);
  expect(tags.map((t) => t.tag)).toEqual(["near", "mid"]); // far excluded, capped at 2
  expect(tags[0].score).toBeGreaterThan(tags[1].score); // sorted desc
});

test("rankTags returns [] when nothing clears the threshold", () => {
  const center = unit([1, 0, 0]);
  const vocab = [{ tag: "orthogonal", vec: unit([0, 1, 0]) }];
  expect(rankTags(center, vocab, 0.5).length).toBe(0);
});

test("mergeRankedTags orders user, discovered, then system and removes lower-priority duplicates", () => {
  const tags = mergeRankedTags(
    [{ tag: "Electrical", score: 0.49 }],
    [
      { tag: "kitchen design", score: 0.81 },
      { tag: "home and interior", score: 0.8 },
    ],
    [
      { tag: "electrical", score: 0.9 },
      { tag: "Home And Interior", score: 0.83 },
      { tag: "design", score: 0.7 },
    ],
  );
  expect(tags.map((t) => `${t.tag}:${t.source}`)).toEqual([
    "Electrical:user-auto",
    "kitchen design:discovered-auto",
    "home and interior:discovered-auto",
    "design:system-auto",
  ]);
});

test("rankDiscoveredTags uses discovered threshold", () => {
  const center = unit([1, 0]);
  const tags = rankDiscoveredTags(center, [
    { tag: "near topic", vec: unit([0.91, 0.41]) },
    { tag: "far topic", vec: unit([0.86, 0.51]) },
  ]);
  expect(tags.map((t) => t.tag)).toEqual(["near topic"]);
});

test("rankUserTags requires strong confidence for user tags", () => {
  const center = unit([1, 0]);
  const weak = unit([0.79, 0.61]); // below both user thresholds
  const strong = unit([0.86, 0.51]); // above learned threshold
  const tags = rankUserTags(center, [
    { tag: "bare", vec: weak, learned: false },
    { tag: "learned", vec: strong, learned: true },
  ]);
  expect(tags.map((t) => t.tag)).toEqual(["learned"]);
});
