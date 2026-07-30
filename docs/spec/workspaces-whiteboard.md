# Decision Spec — Workspaces Whiteboard

Status: APPROVED (user, 2026-07-28)
Phase: `docs/phases/phase-003-workspaces-whiteboard/`
Source artifact: `https://claude.ai/public/artifacts/8ef4e164-6a72-41df-8fd5-dad945e6e5a1`

## Approved direction

Build a Miro-like workspace surface for Never Forget where the user can arrange saved ideas on an infinite canvas.

## Product shape

- A workspace is a board containing cards for saved ideas.
- Cards support core Never Forget formats: video, markdown, link, text, image.
- Video cards show playable/inspectable time ranges and transcript snippets.
- Markdown cards render headings, lists, quotes, and code-ish blocks using the existing item markdown style.
- The workspace supports pan, zoom, drag cards, select cards, and delete selected cards.
- The UI keeps the Never Forget visual language: Klein/archive/coordinate themes, glyphs, signal orange, mono/display fonts, 2px radius.
- Existing top nav `workspace` links should route to the new surface.

## Integration rules

- Reuse existing idea/item APIs when possible.
- Store workspace state server-side so boards survive reloads.
- Canvas cards reference existing `items.id`; do not duplicate saved content.
- New workspace APIs should be boring REST endpoints under `/v1/workspaces`.
- Writes are explicit user actions only. Agentic write tools remain out of scope unless rendered as confirmable ghost cards in a later phase.

## Out of scope for first slice

- Real-time collaboration.
- Multiplayer cursors.
- Freehand drawing.
- Auto-layout/AI grouping.
- Write-tool agent mutations.
- External sharing and permissions.
