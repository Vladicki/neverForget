import { expect, test } from "bun:test";
import { workspaceLoadErrorMessage } from "./workspace-errors";

test("explains that workspace 500 usually means the backend API is offline", () => {
  expect(workspaceLoadErrorMessage(new Error("workspaces 500"))).toBe(
    "Workspace API returned 500. Check backend: run `bun run migrate` then `bun run serve`.",
  );
});

test("keeps non-workspace failures specific", () => {
  expect(workspaceLoadErrorMessage(new Error("items 404"))).toBe("Could not load workspace: items 404");
});
