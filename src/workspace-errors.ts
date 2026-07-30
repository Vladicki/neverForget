export function workspaceLoadErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "workspaces 500") {
    return "Workspace API returned 500. Check backend: run `bun run migrate` then `bun run serve`.";
  }
  return `Could not load workspace: ${message}`;
}
