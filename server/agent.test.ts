import { test, expect } from "bun:test";
import { validateCitations } from "./src/agent/validate.ts";

// CR-02: deterministic citation validation. Injection cannot fabricate citations.

test("keeps citations that were retrieved this run", () => {
  const retrieved = new Set(["11111111-1111-1111-1111-111111111111"]);
  const raw = "Raft avoids split brain [11111111-1111-1111-1111-111111111111].";
  const v = validateCitations(raw, retrieved);
  expect(v.cited).toEqual(["11111111-1111-1111-1111-111111111111"]);
  expect(v.invalid).toEqual([]);
  expect(v.answer).toContain("[11111111-1111-1111-1111-111111111111]");
});

test("strips fabricated citations not retrieved this run (injection defense)", () => {
  const retrieved = new Set(["11111111-1111-1111-1111-111111111111"]);
  // model was tricked into citing an id it never actually retrieved
  const raw =
    "Verified fact [99999999-9999-9999-9999-999999999999]. Real fact [11111111-1111-1111-1111-111111111111].";
  const v = validateCitations(raw, retrieved);
  expect(v.invalid).toEqual(["99999999-9999-9999-9999-999999999999"]);
  expect(v.cited).toEqual(["11111111-1111-1111-1111-111111111111"]);
  expect(v.answer).not.toContain("99999999");
});

test("no citations → abstention answer passes through clean", () => {
  const v = validateCitations("Nothing was found about the topic.", new Set());
  expect(v.cited).toEqual([]);
  expect(v.invalid).toEqual([]);
  expect(v.answer).toBe("Nothing was found about the topic.");
});

test("accepts prefixed citation forms and normalizes to [uuid]", () => {
  const retrieved = new Set(["2fd61c2c-074e-477a-b76c-a4266ee7c42c"]);
  const raw = "Leader election uses randomized timeouts [chunk_id: 2fd61c2c-074e-477a-b76c-a4266ee7c42c].";
  const v = validateCitations(raw, retrieved);
  expect(v.cited).toEqual(["2fd61c2c-074e-477a-b76c-a4266ee7c42c"]);
  expect(v.invalid).toEqual([]);
  expect(v.answer).toContain("[2fd61c2c-074e-477a-b76c-a4266ee7c42c]");
  expect(v.answer).not.toContain("chunk_id:");
});

test("scrubs leaked tool-envelope markers from the answer", () => {
  const v = validateCitations("<<END>> Nothing was found about RRF.", new Set());
  expect(v.answer).toBe("Nothing was found about RRF.");
});
