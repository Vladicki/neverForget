# Workspaces Whiteboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a persisted Miro-like workspace board for Never Forget ideas.

**Architecture:** Postgres stores boards and cards. A small repo module owns workspace CRUD. Existing Bun routes expose REST endpoints. Vite serves a new `/workspace.html` route with a direct-DOM pan/zoom/drag canvas.

**Tech Stack:** Bun, TypeScript, Vite, Postgres, existing CSS theme tokens.

## Global Constraints

- No new frontend framework.
- No websocket or collaboration layer.
- Cards reference `items.id` and do not duplicate source content.
- Deleting workspace cards must not delete source items.
- Markdown/text rendering must escape raw HTML.
- Use TDD for backend behavior.

---

## File Structure

- Create `server/migrations/004_workspaces.sql`: workspace tables and indexes.
- Create `server/src/workspaces/repo.ts`: typed workspace CRUD functions.
- Create `server/workspaces.test.ts`: mocked SQL tests for repo behavior.
- Modify `server/src/routes/server.ts`: mount workspace REST routes.
- Create `workspace.html`: new route shell with top nav.
- Create `src/workspace.ts`: board load, picker, pan/zoom/drag/delete.
- Modify `src/style.css`: workspace-specific layout/card styles.
- Modify `vite.config.ts`: include workspace entry.
- Modify nav links in `index.html`, `item.html`, `collections.html`, `connectors.html`.
- Modify `docs/PHASE_STATUS.yaml`: update task progress.

### Task 1: Workspace repo and migration

**Files:**
- Create: `server/migrations/004_workspaces.sql`
- Create: `server/src/workspaces/repo.ts`
- Test: `server/workspaces.test.ts`

**Interfaces:**
- Produces: `listWorkspaces(): Promise<WorkspaceSummary[]>`
- Produces: `createWorkspace(name: string): Promise<WorkspaceSummary>`
- Produces: `getWorkspace(id: string): Promise<WorkspaceDetail | null>`
- Produces: `addCard(workspaceId: string, input: AddCardInput): Promise<WorkspaceCard | null>`
- Produces: `updateCard(workspaceId: string, cardId: string, patch: CardPatch): Promise<WorkspaceCard | null>`
- Produces: `deleteCard(workspaceId: string, cardId: string): Promise<boolean>`

- [ ] Write failing tests for list/create/get/add/update/delete in `server/workspaces.test.ts`.
- [ ] Run `bun test server/workspaces.test.ts` and verify import fails because repo does not exist.
- [ ] Add migration and repo implementation.
- [ ] Run `bun test server/workspaces.test.ts` and verify pass.

### Task 2: Workspace REST routes

**Files:**
- Modify: `server/src/routes/server.ts`
- Test: `bun run build` after route compile

**Interfaces:**
- Consumes repo functions from Task 1.
- Produces HTTP routes under `/v1/workspaces`.

- [ ] Import workspace repo functions.
- [ ] Add routes for list, create, detail, add card, patch card, delete card.
- [ ] Return 400 for missing name/card data, 404 for missing workspace/card.
- [ ] Run `bun run build` and fix TypeScript errors.

### Task 3: Workspace route shell and build entry

**Files:**
- Create: `workspace.html`
- Create: `src/workspace.ts`
- Modify: `vite.config.ts`
- Modify nav links in all existing HTML files.

**Interfaces:**
- Consumes `/v1/workspaces` and `/v1/items`.
- Produces visible `/workspace.html` route.

- [ ] Add static route shell and topbar.
- [ ] Add minimal TypeScript that mounts theme and fetches or creates default board.
- [ ] Include `workspace` in Vite rollup input.
- [ ] Replace `href="#"` workspace nav links with `/workspace.html`.
- [ ] Run `bun run build`.

### Task 4: Canvas interactions and card rendering

**Files:**
- Modify: `src/workspace.ts`
- Modify: `src/style.css`

**Interfaces:**
- Consumes card objects from route.
- Produces pan/zoom/drag/select/delete UI.

- [ ] Add board state, pan/zoom state, and transform math.
- [ ] Render cards by kind: video, markdown, link, image, text.
- [ ] Add idea picker using `/v1/items?limit=100`.
- [ ] Add selected delete behavior.
- [ ] Persist card x/y on drag end via `PATCH`.
- [ ] Delete card via `DELETE` only.
- [ ] Run `bun run build`.

### Task 5: Phase status and verification

**Files:**
- Modify: `docs/PHASE_STATUS.yaml`

**Interfaces:**
- Consumes all prior tasks.
- Produces phase state ready for review.

- [ ] Run `bun test server/workspaces.test.ts`.
- [ ] Run `bun run build`.
- [ ] Update status gates for ADR, design, implementation, tests.
- [ ] Note manual acceptance steps in final response.

## Self Review

Spec coverage: data model, API, route, interactions, formats, theme, tests covered.
Placeholder scan: no TBD/TODO placeholders.
Type consistency: repo function names match route plan.
