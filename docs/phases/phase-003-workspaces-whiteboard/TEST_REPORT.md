# TEST REPORT — Phase 003: Workspaces Whiteboard

Status: PASS
Tested: 2026-07-28

## Automated checks

```sh
bun test server/workspaces.test.ts
```

Result: 7 pass, 0 fail.

```sh
bun test server
```

Result: 51 pass, 0 fail.

```sh
bunx --bun tsc -p server/tsconfig.json
```

Result: exit 0.

```sh
bun run build
```

Result: Vite build succeeded, including `dist/workspace.html` and workspace bundle.

## Live API acceptance

Setup:

```sh
bun run migrate
PORT=8791 bun run serve
```

Checks run with `curl`:

1. `GET /health` returned `{"ok":true}`.
2. `POST /v1/workspaces` created a QA workspace.
3. `GET /v1/items?limit=1` returned an existing non-sensitive source item.
4. `POST /v1/workspaces/:id/cards` added that item as a workspace card.
5. `PATCH /v1/workspaces/:id/cards/:cardId` moved card to `42,84`.
6. `GET /v1/workspaces/:id` returned the card with persisted `x=42`, `y=84`.
7. `DELETE /v1/workspaces/:id/cards/:cardId` deleted the card.
8. `GET /v1/items/:itemId` still returned the original source item.

Observed output:

```txt
{"ok":true}
persisted:040366f6-0f39-48b1-8e9f-399e7863d99a:42,84
source-item-ok:257825d5-d8a5-47e6-80b6-078eb057a450
```

## Manual browser checklist

Not run in a visible browser in this session. Equivalent API path and frontend build were verified. Recommended smoke before user-facing demo:

- Open `http://localhost:5173/workspace.html`.
- Add an idea from picker.
- Drag card.
- Reload page and confirm position remains.
- Delete card.
- Open source item from search or collections and confirm it still exists.

## Known limits

- Frontend project-wide `tsc --noEmit` still reports unrelated pre-existing event typing issues in older files. Phase 003 changed `src/workspace.ts` to avoid adding another such error.
- Phase 003 intentionally does not include multi-workspace picker, rename, resize handles, linking, minimap, or intelligence features.
