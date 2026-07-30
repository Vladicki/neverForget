# ADR — Phase 003: Workspaces Whiteboard

Status: APPROVED-FOR-IMPLEMENTATION
PRD: `./PRD.md`
Decision spec: `docs/spec/workspaces-whiteboard.md`
Source artifact: `https://claude.ai/public/artifacts/8ef4e164-6a72-41df-8fd5-dad945e6e5a1`

## 1. Context

Never Forget can ingest, search, collect, and inspect saved ideas. The missing surface is spatial thinking: putting videos, markdown notes, links, images, and text onto a persistent canvas.

## 2. Decision

Build a first persisted whiteboard workspace as plain REST + Vite TypeScript.

- Backend keeps workspace state in Postgres.
- Cards reference existing `items.id` when they represent saved content.
- Frontend renders one board at `/workspace.html`.
- Canvas interactions are direct DOM transforms: pan, zoom, drag, select, delete.
- No frontend framework, no collaboration layer, no websocket.

## 3. Data model

```sql
CREATE TABLE workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspace_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  x DOUBLE PRECISION NOT NULL,
  y DOUBLE PRECISION NOT NULL,
  w DOUBLE PRECISION NOT NULL,
  h DOUBLE PRECISION NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

The card stores layout and denormalized display title/kind. Source item content remains in `items` + `chunks`.

## 4. API

- `GET /v1/workspaces`: list boards.
- `POST /v1/workspaces`: create board by name.
- `GET /v1/workspaces/:id`: return board plus cards.
- `POST /v1/workspaces/:id/cards`: add saved item or manual card.
- `PATCH /v1/workspaces/:id/cards/:cardId`: update position/size/metadata.
- `DELETE /v1/workspaces/:id/cards/:cardId`: remove card only.

`GET /v1/workspaces` creates no data. Frontend creates `workspace 01` if list is empty.

## 5. Frontend

Create `workspace.html` and `src/workspace.ts`.

The canvas uses CSS transform on an inner layer:

```ts
layer.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
```

Card positions remain in board coordinates. During drag, pointer deltas divide by zoom before updating card coordinates.

## 6. Safety

- Sensitive items remain excluded by existing `listItems` picker endpoint.
- Deleting a card never deletes the item.
- Markdown is rendered through escaped text only. No raw HTML.
- External/source links use existing safe URL checks on frontend.

## 7. Test strategy

- Unit tests for workspace repo SQL behavior using mocked `q`.
- Build check for frontend TypeScript and route inclusion.
- Manual acceptance: add card, drag, reload, delete, source item still exists.
