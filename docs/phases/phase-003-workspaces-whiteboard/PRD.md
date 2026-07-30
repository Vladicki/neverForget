# PRD — Phase 003: Workspaces Whiteboard

Owner: PM (Creator Loop) · Status: DRAFT → for ADR
Source: user request + `docs/spec/workspaces-whiteboard.md` + scraped Claude artifact

## 1. Problem

Never Forget can ingest and inspect ideas, but it lacks a spatial thinking surface. The user wants a Miro-like workspace where saved ideas become movable canvas cards, so videos, markdown notes, links, and text snippets can be arranged, compared, and revisited together.

## 2. Goal

Ship a first working workspace: a route reachable from top nav where the user can create/open a board, place existing ideas on an infinite-feeling canvas, pan/zoom, drag/select/delete cards, and persist board state across reloads.

## 3. Users & primary story

Single user, local-first vault owner.

> "I open workspace, drop saved ideas onto a board, put a Raft video clip next to a markdown PRD and a web snapshot, then move/zoom around like a whiteboard."

## 4. Scope in

1. **Workspace data model**
   - `workspaces`: id, name, created_at, updated_at.
   - `workspace_cards`: workspace_id, item_id nullable for sample/manual cards, kind, x, y, w, h, metadata.
2. **API**
   - `GET /v1/workspaces`
   - `POST /v1/workspaces`
   - `GET /v1/workspaces/:id`
   - `POST /v1/workspaces/:id/cards`
   - `PATCH /v1/workspaces/:id/cards/:cardId`
   - `DELETE /v1/workspaces/:id/cards/:cardId`
3. **Frontend route**
   - `workspace.html` + `src/workspace.ts`.
   - Top nav links route to `/workspace.html`.
4. **Canvas interactions**
   - Pan empty space.
   - Wheel zoom.
   - Drag cards.
   - Click/select cards.
   - Delete/backspace removes selected card.
   - Reset/home view.
5. **Card rendering**
   - Video card with connector glyph, title, time range/transcript preview.
   - Markdown card with simple markdown rendering.
   - Link/text/image card summaries.
   - Cards deep-link to item detail/source when available.
6. **Ideas integration**
   - Add existing unfiled ideas to board from a small picker/search list.
   - Preserve `item_id` references instead of copying content.
7. **Visual system**
   - Match Never Forget themes and artifact style.
   - Include shortcut help modal similar to artifact.

## 5. Scope out

- Multiplayer collaboration.
- Freehand drawing.
- AI auto-grouping.
- Agent write tools.
- Realtime sync/websockets.
- Full rich markdown editor.
- Embedded YouTube player controls beyond first visual slice.

## 6. Functional requirements

- FR1: User can open workspace from nav.
- FR2: If no workspace exists, the app creates/loads a default `workspace 01`.
- FR3: Workspace cards persist position and size after drag/reload.
- FR4: User can add saved ideas to workspace from existing `/v1/items` data.
- FR5: Deleting selected card removes it from board but does not delete the source item.
- FR6: Markdown cards render headings/lists/quotes safely.
- FR7: Video cards display timestamp ranges and transcript snippet when metadata/chunks exist.
- FR8: Canvas supports mouse/touchpad pan and zoom without breaking card drag.
- FR9: API validates IDs and returns useful 4xx errors for missing workspaces/cards.

## 7. Non-functional requirements

- Local app, no auth changes.
- No new frontend framework.
- Build remains Vite + TypeScript + Bun.
- Smooth enough for 100 cards on a board.
- State writes debounce during drag to avoid excessive API calls.
- No raw HTML from markdown or item text.

## 8. Acceptance criteria

- `bun run build` succeeds.
- Server tests cover workspace CRUD and card mutations.
- Manual flow works:
  1. Start server.
  2. Open `/workspace.html`.
  3. Add idea.
  4. Drag card.
  5. Reload.
  6. Card remains at dragged position.
  7. Delete card.
  8. Source item still exists.
