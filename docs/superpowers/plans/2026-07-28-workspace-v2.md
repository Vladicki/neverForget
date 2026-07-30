# Workspace v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement persisted Workspace v2 parity from `/home/vla/Downloads/never-forget-workspace-v2.html`.

**Architecture:** Extend the existing REST and Postgres workspace model. Rework the vanilla TypeScript workspace canvas to render cards, shapes, tools, import modes, clipboard nodes, transcript interactions, shortcut settings, and management controls.

**Tech Stack:** Bun, Vite, TypeScript, Postgres SQL migrations, no frontend framework.

## Global Constraints
- Vanilla TypeScript + Vite + Bun; no new frontend framework.
- Preserve Never Forget visual language.
- Cards reference existing `items.id` when imported.
- Pasted workspace-only nodes store content in card metadata.
- Writes only on explicit user actions.

---

### Task 1: Persist v2 workspace state
- [ ] Add failing repo tests for shapes, settings, rename/delete, card mode/z-index.
- [ ] Add migration `server/migrations/005_workspace_v2.sql`.
- [ ] Extend `server/src/workspaces/repo.ts`.
- [ ] Extend `server/src/routes/server.ts`.
- [ ] Run `bun test server/workspaces.test.ts`.

### Task 2: Add frontend helper tests
- [ ] Add tests for markdown detection, markdown rendering, shortcut clash validation, mode mapping.
- [ ] Add `src/workspace-utils.ts`.
- [ ] Run helper tests.

### Task 3: Port reference canvas UI
- [ ] Rewrite `workspace.html` to reference-compatible containers.
- [ ] Rewrite `src/workspace.ts` to support tools, cards, shapes, paste, video transcript UI, settings, and management.
- [ ] Replace workspace CSS in `src/style.css` with v2 workspace section.
- [ ] Run `bun run build`.

### Task 4: Live smoke
- [ ] Run migrations.
- [ ] Start backend.
- [ ] Exercise workspace API via curl.
- [ ] Build frontend.
