import { test, expect } from "bun:test";
import { splitNotes } from "./src/connectors/notes.ts";

test("splits paragraphs on blank lines", () => {
  expect(splitNotes("idea one\n\nidea two\n\nidea three")).toEqual(["idea one", "idea two", "idea three"]);
});

test("keeps a multi-line paragraph as one idea", () => {
  expect(splitNotes("a plan:\nstep one\nstep two")).toEqual(["a plan:\nstep one\nstep two"]);
});

test("splits a bullet list into per-item ideas", () => {
  expect(splitNotes("- sauna\n- networking\n* granola ai")).toEqual(["sauna", "networking", "granola ai"]);
});

test("splits a numbered list into per-item ideas", () => {
  expect(splitNotes("1. first\n2) second")).toEqual(["first", "second"]);
});

test("trims and ignores empty input", () => {
  expect(splitNotes("   \n\n  ")).toEqual([]);
});
