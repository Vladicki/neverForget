# Workspace Editing Shortcuts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add browser-style workspace editing shortcuts: Esc page back, Ctrl+Z undo, Ctrl+C copy, Ctrl+V paste, and editable imported markdown pages.

**Architecture:** Keep the implementation in the existing vanilla TypeScript workspace entrypoint. Add small pure helpers in `src/workspace-utils.ts` for markdown edit text and workspace clipboard payload classification, then wire browser events in `src/workspace.ts`.

**Tech Stack:** Vanilla TypeScript, Vite, Bun tests, existing REST workspace APIs.

## Global Constraints

- No new frontend framework.
- Persist edits server-side through existing workspace card and shape endpoints.
- Do not mutate source item content when editing imported markdown cards.
- Preserve existing item v11 visual language for markdown editing.
- Writes happen only after explicit user edits or shortcut actions.

---

### Task 1: Add pure helper coverage

**Files:**
- Modify: `src/workspace-utils.ts`
- Modify: `src/workspace-utils.test.ts`

**Interfaces:**
- Produces: `workspaceClipboardType(text: string): 'card' | 'shape' | null`
- Produces: `markdownEditText(input: { metadata?: Record<string, unknown>; preview?: string | null; title: string }): string`

- [ ] Write failing tests for helper behavior.
- [ ] Run `bun test src/workspace-utils.test.ts` and confirm failures.
- [ ] Implement helpers.
- [ ] Run `bun test src/workspace-utils.test.ts` and confirm pass.

### Task 2: Wire markdown editing and shortcuts

**Files:**
- Modify: `src/workspace.ts`
- Modify: `src/style.css`

**Interfaces:**
- Consumes: `workspaceClipboardType`, `markdownEditText`, `renderMarkdown`.
- Adds internal undo stack and clipboard helpers.

- [ ] Add editable markdown page HTML for markdown cards.
- [ ] Persist markdown edits to card metadata on blur.
- [ ] Add undo snapshots for card and shape create/delete/move/edit.
- [ ] Add Ctrl+C copy of selected workspace card or shape.
- [ ] Add Ctrl+V paste of copied workspace card or shape, with plain text fallback unchanged.
- [ ] Add Esc behavior that closes UI, blurs editors, clears selection/tool, then calls `history.back()` when nothing workspace-local handled it.
- [ ] Add CSS for the editable markdown page using item v11 notion-like styling.

### Task 3: Verify

**Commands:**
- `bun test server/workspaces.test.ts src/workspace-utils.test.ts src/workspace-errors.test.ts`
- `bun run build`
- `bunx --bun tsc -p server/tsconfig.json`

**Expected:**
- Targeted tests pass.
- Vite build succeeds.
- Server typecheck exits 0.
