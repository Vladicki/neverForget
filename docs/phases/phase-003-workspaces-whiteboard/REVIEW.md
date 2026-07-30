# REVIEW — Phase 003: Workspaces Whiteboard

Status: APPROVED
Reviewed: 2026-07-28
Scope: workspace schema, repository, REST routes, `/workspace.html`, `src/workspace.ts`, workspace styles, route registration, nav links.

## Findings

### CRITICAL

None.

### MAJOR

None open.

#### WR-001 — Sensitive item references could be attached by direct card API call

- Severity: Major
- Status: FIXED
- Area: `server/src/routes/server.ts`, `server/src/workspaces/repo.ts`
- Problem: The idea picker used `GET /v1/items`, which excludes sensitive items, but `POST /v1/workspaces/:id/cards` accepted arbitrary `item_id`. A caller who knew a sensitive item UUID could create a workspace card that references it. Hydration would hide source details later, but the reference itself would persist.
- Fix: Added `getWorkspaceItemRef(itemId)` with `i.sensitive = false`, and route validation rejects missing or sensitive items with 404 before adding a card. Route now canonicalizes saved-card `kind` and `title` from the existing item.
- Verification: `server/workspaces.test.ts` includes `getWorkspaceItemRef exposes only non-sensitive source items`.

#### WR-002 — Drag could lose pointer events due to re-render during pointer capture

- Severity: Major
- Status: FIXED
- Area: `src/workspace.ts`
- Problem: Card drag called `renderBoard()` on every pointer move. Because the selected card element was recreated while pointer capture was held by the old element, browsers could drop follow-up drag movement or pointer-up handling.
- Fix: During drag, update the live card element's `left`/`top` styles directly. Keep full re-render for selection and non-drag state changes.
- Verification: `bun run build` compiled the updated frontend bundle.

### MINOR

None blocking.

### INFO

- Frontend full `tsc --noEmit` has unrelated existing type errors in older files. Server typecheck and Vite build pass.
- Multi-workspace switching, board rename, resize handles, and card connector lines are out of scope for Phase 003 and good Phase 004 polish candidates.

## Decision

Approved. Critical open: 0. Major open: 0.
