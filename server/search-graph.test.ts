import { expect, test } from "bun:test";
import { rrf } from "./src/search/hybrid.ts";

test("rrf fuses dense, keyword, and graph arms", () => {
  const fused = rrf(["dense-only", "shared"], ["keyword-only", "shared"], ["graph-only", "shared"]);

  expect(fused[0].id).toBe("shared");
  expect(fused.map((r) => r.id)).toContain("graph-only");
});
