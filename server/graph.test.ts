import { expect, test } from "bun:test";
import { findEvidenceChunk, labelPropagationCommunities, normalizeEntityName, rankGraphChunksFromRows } from "./src/graph/store.ts";
import type { RawChunk } from "./src/ingest/chunk.ts";

test("normalizeEntityName lowercases, trims punctuation, and collapses whitespace", () => {
  expect(normalizeEntityName("  GraphArm, Inc.  ")).toBe("grapharm inc");
});

test("findEvidenceChunk prefers a chunk containing the exact quote", () => {
  const chunks: Array<RawChunk & { id: string }> = [
    { id: "a", text: "GraphArm reads entity names and traverses edges.", anchor: "a" },
    { id: "b", text: "GraphArm returns chunk IDs from evidence rows.", anchor: "b" },
  ];

  expect(findEvidenceChunk(chunks, { subject: "GraphArm", object: "chunk IDs", quote: "returns chunk IDs" })).toEqual({ chunkId: "b", quote: "returns chunk IDs" });
});

test("findEvidenceChunk falls back to subject and object co-occurrence", () => {
  const chunks: Array<RawChunk & { id: string }> = [
    { id: "a", text: "GraphArm reads entity names and traverses edges.", anchor: "a" },
    { id: "b", text: "GraphArm returns chunk IDs from evidence rows.", anchor: "b" },
  ];

  expect(findEvidenceChunk(chunks, { subject: "GraphArm", object: "chunk IDs", quote: "not present" })).toEqual({ chunkId: "b", quote: "not present" });
});

test("findEvidenceChunk returns null when evidence cannot be grounded", () => {
  const chunks: Array<RawChunk & { id: string }> = [{ id: "a", text: "Unrelated content about recipes.", anchor: "a" }];

  expect(findEvidenceChunk(chunks, { subject: "GraphArm", object: "chunk IDs", quote: "returns chunk IDs" })).toBeNull();
});

test("rankGraphChunksFromRows ranks direct evidence before community-only hits", () => {
  const ranked = rankGraphChunksFromRows([
    { chunk_id: "community", distance: 2, evidence_hits: 0, community_hits: 1 },
    { chunk_id: "direct", distance: 0, evidence_hits: 1, community_hits: 0 },
    { chunk_id: "neighbor", distance: 1, evidence_hits: 1, community_hits: 0 },
  ]);

  expect(ranked).toEqual(["direct", "neighbor", "community"]);
});

test("labelPropagationCommunities groups connected entity components", () => {
  const communities = labelPropagationCommunities([
    { subject: "a", object: "b", weight: 1 },
    { subject: "b", object: "c", weight: 1 },
    { subject: "x", object: "y", weight: 1 },
  ]);

  expect(communities.map((c) => c.entityIds.sort())).toEqual([["a", "b", "c"], ["x", "y"]]);
});
