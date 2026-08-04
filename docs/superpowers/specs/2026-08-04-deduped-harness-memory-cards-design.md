# Deduped Harness Memory Cards Design

Date: 2026-08-04
Status: Draft, awaiting user review

## Goal

When the harness answers a memory request, the saved memory section should show one rich card per saved item instead of one card per matching chunk. If the matching item belongs to collections, the card should expose collection preview chips/cards so the user can jump into that collection context.

Example: a query for the last saved video may retrieve metadata, music list, description, and transcript chunks from the same YouTube item. The UI should render one `CREAM SODA | STVOL.TV X CREAM SODA` video card with matched snippets nested inside, not five duplicate cards.

## Non-Goals

- Do not change citation validation. Answers still cite raw retrieved chunk ids.
- Do not remove the existing chunk-level `results` payload, because the model and older UI code may still rely on it.
- Do not introduce a separate storage or retrieval path.
- Do not redesign the whole chat surface.
- Do not build a full collection management UI inside the chat.

## Recommended Approach

Use backend-enriched memory cards.

`read_memory` should keep returning chunk-level `results`, and additionally return an `items` array grouped by `item_id`. Each grouped item carries display data, matched chunks, assets, and collection memberships. The frontend renders `items` when present, and falls back to old chunk cards when `items` is missing.

This keeps retrieval and display grouping deterministic. It avoids asking the model to dedupe, and it lets the UI render collection context without extra client round trips.

## Backend Design

### `read_memory` output

Current output:

```ts
{
  results: SearchResult[]
}
```

New output:

```ts
{
  results: SearchResult[];
  items: MemoryItemCard[];
}
```

`results` remains unchanged and remains the source for citation ids.

### `MemoryItemCard`

```ts
type MemoryItemCard = {
  item_id: string;
  title: string;
  kind: string;
  connector: string | null;
  source_url: string | null;
  created_at: string;
  preview: string | null;
  assets: ItemAssetSummary[];
  collections: MemoryCollectionPreview[];
  matches: Array<{
    chunk_id: string;
    text: string;
    t_start: number | null;
    t_end: number | null;
    anchor: string | null;
    deeplink: string | null;
    score: number;
  }>;
}
```

### `MemoryCollectionPreview`

```ts
type MemoryCollectionPreview = {
  id: string;
  name: string;
  blurb: string;
  count: number;
}
```

### Data access

Add a focused helper near the harness or item layer, for example:

```ts
buildMemoryItemCards(results: SearchResult[]): Promise<MemoryItemCard[]>
```

Responsibilities:

1. Group search results by `item_id` in first-hit order.
2. Hydrate grouped item display fields from `items`.
3. Hydrate assets with the existing asset summary shape.
4. Hydrate collection memberships through `collection_items` and `collections`, excluding sensitive items through the item boundary.
5. Attach matched chunks from the original search results.

The helper should not run if there are no results.

## Frontend Design

### Rendering behavior

In `src/main.ts`, `renderToolResult` should prefer `response.items` for `read_memory`:

1. If `response.items` is a non-empty array, render item cards.
2. Else, render existing chunk cards from `response.results`.

### Item card layout

Each saved memory item card should show:

- connector/kind kicker
- title
- thumbnail if an image asset is available
- source/open action when `source_url` exists
- one compact preview
- match count
- collapsible or compact list of matched snippets
- collection chips/cards when present

A card should be keyed by `item_id`, not `chunk_id`, so duplicates from the same item are suppressed.

### Collection preview cards

Collections attached to an item should render below the item preview as compact chips/cards:

- collection name
- item count
- optional blurb

Click behavior:

- If `collections.html` supports query parameters, link to `collections.html?collection=<id>`.
- If it does not, still render the collection preview as non-destructive context and leave the link target ready for later wiring.

## Data Flow

1. User asks the harness a memory question.
2. Model calls `read_memory`.
3. `read_memory` retrieves chunk results as before.
4. Server groups results into item cards and collection previews.
5. SSE emits a `tool_result` containing both `results` and `items`.
6. Frontend renders one item card per item.
7. Answer citations continue to use retrieved chunk ids.

## Error Handling

- If grouped item hydration fails, `read_memory` should still return the original chunk-level `results` so the chat remains usable.
- If collection hydration fails, return item cards without collections rather than failing the whole tool.
- If an item has no assets, render a text-only card.
- If an item has no collections, omit the collection preview area.

## Testing

Backend tests:

- `read_memory` still returns `results` unchanged.
- `read_memory` returns one grouped item for multiple chunks with the same `item_id`.
- Grouped item preserves matched chunks in search-result order.
- Collection previews are included for matching items.
- Empty search results return `items: []`.

Frontend tests or DOM-level checks:

- Given `response.items`, renders one card per item.
- Does not render duplicate chunk cards for the same item.
- Falls back to old chunk card rendering when `items` is absent.
- Renders collection preview chips/cards when present.

## Scope

This is a small harness display improvement. It touches:

- `server/src/harness/instruments.ts` or a helper imported by it
- collection/item query helper code
- `server/harness-instruments.test.ts`
- `src/main.ts`
- `src/style.css`

It should not require schema changes.
