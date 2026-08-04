# Deduped Harness Memory Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render harness saved memory as one rich card per saved item, with collection preview chips, while preserving raw chunk results for citations.

**Architecture:** Add a small backend helper that groups `SearchResult[]` by `item_id` and hydrates item, asset, and collection display data. `read_memory` returns both existing `results` and new `items`. The frontend prefers `items` when present and falls back to chunk cards for compatibility.

**Tech Stack:** Bun, TypeScript, Postgres SQL via `q`, existing Never Forget harness SSE, Vite frontend.

## Global Constraints

- Do not change citation validation. Answers still cite raw retrieved chunk ids.
- Do not remove the existing chunk-level `results` payload.
- Do not introduce a separate storage or retrieval path.
- Do not redesign the whole chat surface.
- Do not build a full collection management UI inside the chat.
- No schema changes.

---

## File Structure

- Create `server/src/harness/memory-cards.ts`
  - Owns `MemoryItemCard`, `MemoryCollectionPreview`, and `buildMemoryItemCards(results)`.
  - Keeps grouping and hydration out of `instruments.ts`.
- Modify `server/src/harness/instruments.ts`
  - Calls `buildMemoryItemCards(results)` from `readMemory`.
  - Falls back to `items: []` if grouping fails.
- Modify `server/harness-instruments.test.ts`
  - Adds mocks and assertions for grouped item cards and collections.
- Modify `src/main.ts`
  - Adds `MemoryItemCard` types.
  - Renders grouped item cards when `response.items` exists.
  - Keeps old chunk-card fallback.
- Modify `src/style.css`
  - Adds compact styles for item cards, thumbnails, match snippets, and collection chips.

---

### Task 1: Backend memory-card helper

**Files:**
- Create: `server/src/harness/memory-cards.ts`
- Test: `server/harness-instruments.test.ts`

**Interfaces:**
- Consumes: `SearchResult` from `server/src/search/types.ts`, `q` from `server/src/db/pool.ts`, `summarizeAssets` and `ItemAssetSummary` from `server/src/items/list.ts`.
- Produces:
  - `type MemoryCollectionPreview`
  - `type MemoryItemCard`
  - `buildMemoryItemCards(results: SearchResult[]): Promise<MemoryItemCard[]>`

- [ ] **Step 1: Create the helper file with the public types and implementation**

Create `server/src/harness/memory-cards.ts`:

```ts
import { q } from "../db/pool.ts";
import { summarizeAssets, type ItemAssetSummary } from "../items/list.ts";
import type { SearchResult } from "../search/types.ts";

export type MemoryCollectionPreview = {
  id: string;
  name: string;
  blurb: string;
  count: number;
};

export type MemoryItemCard = {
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
};

type AssetRow = {
  id: string;
  kind: string;
  content_type: string;
  width: number | null;
  height: number | null;
};

type ItemRow = {
  id: string;
  kind: string;
  connector: string | null;
  title: string;
  source_url: string | null;
  created_at: string;
  preview: string | null;
  assets: AssetRow[] | null;
};

type CollectionRow = {
  item_id: string;
  id: string;
  name: string;
  blurb: string;
  count: string | number;
};

export async function buildMemoryItemCards(results: SearchResult[]): Promise<MemoryItemCard[]> {
  const itemIds = uniqueItemIds(results);
  if (itemIds.length === 0) return [];

  const [items, collections] = await Promise.all([loadItems(itemIds), loadCollections(itemIds).catch(() => new Map<string, MemoryCollectionPreview[]>())]);
  return itemIds.flatMap((itemId) => {
    const item = items.get(itemId);
    if (!item) return [];
    return [{
      item_id: item.id,
      title: item.title,
      kind: item.kind,
      connector: item.connector,
      source_url: item.source_url,
      created_at: item.created_at,
      preview: item.preview,
      assets: summarizeAssets(item.assets),
      collections: collections.get(itemId) ?? [],
      matches: results.filter((r) => r.item_id === itemId).map((r) => ({
        chunk_id: r.chunk_id,
        text: r.text,
        t_start: r.t_start,
        t_end: r.t_end,
        anchor: r.anchor,
        deeplink: r.deeplink,
        score: r.score,
      })),
    }];
  });
}

function uniqueItemIds(results: SearchResult[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const result of results) {
    if (seen.has(result.item_id)) continue;
    seen.add(result.item_id);
    ids.push(result.item_id);
  }
  return ids;
}

async function loadItems(itemIds: string[]): Promise<Map<string, ItemRow>> {
  const rows = await q<ItemRow>(
    `SELECT
       i.id,
       i.kind,
       i.connector,
       i.title,
       i.source_url,
       i.created_at,
       c.text AS preview,
       COALESCE(a.assets, '[]'::jsonb) AS assets
     FROM items i
     LEFT JOIN LATERAL (
       SELECT text FROM chunks c
       WHERE c.item_id = i.id
       ORDER BY ord
       LIMIT 1
     ) c ON true
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object(
         'id', ia.id,
         'kind', ia.kind,
         'content_type', ia.content_type,
         'width', ia.width,
         'height', ia.height
       ) ORDER BY ia.created_at) AS assets
       FROM item_assets ia
       WHERE ia.item_id = i.id
     ) a ON true
     WHERE i.sensitive = false AND i.id = ANY($1::uuid[])`,
    [itemIds],
  );
  return new Map(rows.map((row) => [row.id, row]));
}

async function loadCollections(itemIds: string[]): Promise<Map<string, MemoryCollectionPreview[]>> {
  const rows = await q<CollectionRow>(
    `SELECT
       ci.item_id,
       c.id,
       c.name,
       c.blurb,
       COUNT(ci2.item_id) FILTER (WHERE i2.sensitive = false) AS count
     FROM collection_items ci
     JOIN collections c ON c.id = ci.collection_id
     LEFT JOIN collection_items ci2 ON ci2.collection_id = c.id
     LEFT JOIN items i2 ON i2.id = ci2.item_id
     JOIN items i ON i.id = ci.item_id AND i.sensitive = false
     WHERE ci.item_id = ANY($1::uuid[])
     GROUP BY ci.item_id, c.id
     ORDER BY c.created_at DESC`,
    [itemIds],
  );
  const byItem = new Map<string, MemoryCollectionPreview[]>();
  for (const row of rows) {
    const list = byItem.get(row.item_id) ?? [];
    list.push({ id: row.id, name: row.name, blurb: row.blurb, count: Number(row.count) });
    byItem.set(row.item_id, list);
  }
  return byItem;
}
```

- [ ] **Step 2: Add a focused unit test for the helper by mocking the database**

Append this test to `server/harness-instruments.test.ts`. It uses a dynamic import and the existing mock style in this file is not enough because `memory-cards.ts` imports `q` directly. If Bun module mocking is awkward in this file due to import order, create a new `server/harness-memory-cards.test.ts` with the same code.

```ts
test("buildMemoryItemCards groups chunks by item and includes collection previews", async () => {
  const { buildMemoryItemCards } = await import("./src/harness/memory-cards.ts");

  const results: any[] = [
    {
      chunk_id: "11111111-1111-1111-1111-111111111111",
      item_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      title: "CREAM SODA | STVOL.TV X CREAM SODA",
      connector: "youtube",
      kind: "video",
      t_start: null,
      t_end: null,
      anchor: null,
      text: "Music in this video (8 songs).",
      deeplink: "https://youtube.com/watch?v=cream",
      score: 0.9,
    },
    {
      chunk_id: "22222222-2222-2222-2222-222222222222",
      item_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      title: "CREAM SODA | STVOL.TV X CREAM SODA",
      connector: "youtube",
      kind: "video",
      t_start: 12,
      t_end: 40,
      anchor: null,
      text: "Video metadata and channel details.",
      deeplink: "https://youtube.com/watch?v=cream&t=12",
      score: 0.8,
    },
  ];

  const cards = await buildMemoryItemCards(results);

  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({
    item_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    title: "CREAM SODA | STVOL.TV X CREAM SODA",
    connector: "youtube",
    kind: "video",
  });
  expect(cards[0].matches.map((m) => m.chunk_id)).toEqual([
    "11111111-1111-1111-1111-111111111111",
    "22222222-2222-2222-2222-222222222222",
  ]);
  expect(cards[0].collections[0]).toMatchObject({ name: "Music videos", count: 3 });
});
```

- [ ] **Step 3: If creating `server/harness-memory-cards.test.ts`, include this mock at the top**

```ts
import { expect, mock, test } from "bun:test";

mock.module("./src/db/pool.ts", () => ({
  q: async (sql: string) => {
    if (sql.includes("FROM items i") && sql.includes("i.id = ANY")) {
      return [{
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        kind: "video",
        connector: "youtube",
        title: "CREAM SODA | STVOL.TV X CREAM SODA",
        source_url: "https://youtube.com/watch?v=cream",
        created_at: "2026-07-13T00:00:00.000Z",
        preview: "Video: CREAM SODA",
        assets: [{ id: "asset1", kind: "thumbnail", content_type: "image/jpeg", width: 320, height: 180 }],
      }];
    }
    if (sql.includes("FROM collection_items ci") && sql.includes("JOIN collections")) {
      return [{
        item_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        name: "Music videos",
        blurb: "Live sets and music clips",
        count: "3",
      }];
    }
    return [];
  },
}));
```

- [ ] **Step 4: Run the new helper test and verify it passes**

Run one of these, depending on where the test was placed:

```bash
bun test server/harness-memory-cards.test.ts
```

or:

```bash
bun test server/harness-instruments.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add server/src/harness/memory-cards.ts server/harness-memory-cards.test.ts server/harness-instruments.test.ts
git commit -m "feat: build grouped harness memory cards"
```

---

### Task 2: Return grouped item cards from `read_memory`

**Files:**
- Modify: `server/src/harness/instruments.ts`
- Modify: `server/harness-instruments.test.ts`

**Interfaces:**
- Consumes: `buildMemoryItemCards(results: SearchResult[]): Promise<MemoryItemCard[]>`.
- Produces: `read_memory.response.items` while preserving `read_memory.response.results`.

- [ ] **Step 1: Add a failing integration-style test for `read_memory.response.items`**

Modify `searchMock` in `server/harness-instruments.test.ts` to return two rows with the same `item_id`. If changing the existing mock would disturb other tests, override it inside the new test with `searchMock.mockImplementationOnce`.

Append:

```ts
test("read_memory returns grouped item cards alongside chunk results", async () => {
  await installDeps();
  searchMock.mockImplementationOnce(async () => [
    {
      chunk_id: "11111111-1111-1111-1111-111111111111",
      item_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      title: "CREAM SODA | STVOL.TV X CREAM SODA",
      connector: "youtube",
      kind: "video",
      t_start: null,
      t_end: null,
      anchor: null,
      text: "Music in this video (8 songs).",
      deeplink: "https://youtube.com/watch?v=cream",
      score: 0.9,
    },
    {
      chunk_id: "22222222-2222-2222-2222-222222222222",
      item_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      title: "CREAM SODA | STVOL.TV X CREAM SODA",
      connector: "youtube",
      kind: "video",
      t_start: 12,
      t_end: 40,
      anchor: null,
      text: "Video metadata and channel details.",
      deeplink: "https://youtube.com/watch?v=cream&t=12",
      score: 0.8,
    },
  ] as any);
  const { execHarnessInstrument } = await import("./src/harness/instruments.ts");

  const result = await execHarnessInstrument("read_memory", { query: "last saved videos" }, new Set());

  expect(result.ok).toBe(true);
  expect((result.response.results as any[])).toHaveLength(2);
  expect((result.response.items as any[])).toHaveLength(1);
  expect((result.response.items as any[])[0].matches.map((m: any) => m.chunk_id)).toEqual([
    "11111111-1111-1111-1111-111111111111",
    "22222222-2222-2222-2222-222222222222",
  ]);
});
```

This test may need the database mock from Task 1 if `buildMemoryItemCards` is not dependency-injected. Prefer keeping `memory-cards.ts` tested separately and this test focused on whether `items` is present.

- [ ] **Step 2: Run the test to verify it fails**

```bash
bun test server/harness-instruments.test.ts --timeout 10000
```

Expected: FAIL because `response.items` is undefined.

- [ ] **Step 3: Import and call the helper in `server/src/harness/instruments.ts`**

Add import:

```ts
import { buildMemoryItemCards } from "./memory-cards.ts";
```

Replace the return block inside `readMemory` with:

```ts
  results.forEach((r) => retrievedIds.add(r.chunk_id));
  let items: unknown[] = [];
  try {
    items = await buildMemoryItemCards(results);
  } catch (e) {
    console.warn(`memory card hydration failed: ${(e as Error).message}`);
  }
  return {
    ok: true,
    name: "read_memory",
    resultIds: results.map((r) => r.chunk_id),
    response: { results: results.map(compactSearchResult), items },
  };
```

- [ ] **Step 4: Run focused tests**

```bash
bun test server/harness-instruments.test.ts server/harness-memory-cards.test.ts server/harness-runner.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit Task 2**

```bash
git add server/src/harness/instruments.ts server/harness-instruments.test.ts server/harness-memory-cards.test.ts
git commit -m "feat: return harness memory item cards"
```

---

### Task 3: Render grouped item cards in the harness chat

**Files:**
- Modify: `src/main.ts`
- Modify: `src/style.css`

**Interfaces:**
- Consumes: `read_memory.response.items: MemoryItemCard[]` from Task 2.
- Produces: One DOM card per `item_id`, collection preview chips, old chunk-card fallback.

- [ ] **Step 1: Add frontend types in `src/main.ts`**

After `type MemoryResult`, add:

```ts
type MemoryAsset = {
  id: string
  kind: string
  url: string
  content_type: string
  width: number | null
  height: number | null
}

type MemoryCollectionPreview = {
  id: string
  name: string
  blurb: string
  count: number
}

type MemoryItemCard = {
  item_id: string
  title: string
  kind: string
  connector: string | null
  source_url: string | null
  created_at: string
  preview: string | null
  assets: MemoryAsset[]
  collections: MemoryCollectionPreview[]
  matches: Array<{
    chunk_id: string
    text: string
    t_start: number | null
    t_end: number | null
    anchor: string | null
    deeplink: string | null
    score: number
  }>
}
```

- [ ] **Step 2: Update `renderToolResult` to prefer item cards**

Replace the `read_memory` branch in `renderToolResult` with:

```ts
    if (event.instrument === 'read_memory') {
      const items = Array.isArray((response as any).items) ? (response as any).items : []
      if (items.length) items.forEach((item) => renderMemoryItemCard(item as MemoryItemCard, turn.memory))
      else results.forEach((r) => renderMemoryCard(r as MemoryResult, turn.memory))
    }
```

Keep the `web_search` branch unchanged.

- [ ] **Step 3: Add `renderMemoryItemCard` below `renderMemoryCard`**

```ts
  function renderMemoryItemCard(item: MemoryItemCard, memoryEl: HTMLElement) {
    if (memoryEl.querySelector(`[data-item-id="${cssEscape(item.item_id)}"]`)) return
    const card = document.createElement('article')
    card.className = 'result-card memory-item-card'
    card.dataset.itemId = item.item_id
    card.dataset.title = item.title
    if (item.source_url) card.dataset.sourceUrl = item.source_url
    const thumb = item.assets.find((asset) => asset.content_type.startsWith('image/'))
    const label = item.connector ?? item.kind
    const matches = item.matches.slice(0, 4)
    const more = Math.max(0, item.matches.length - matches.length)
    card.innerHTML = `
      <div class="memory-item-main">
        ${thumb ? `<img class="memory-thumb" src="${escapeAttr(thumb.url)}" alt="">` : '<div class="memory-thumb empty">✳</div>'}
        <div class="memory-item-body">
          <div class="card-kicker">${escapeHtml(label)} · ${item.matches.length} match${item.matches.length === 1 ? '' : 'es'}</div>
          <h3>${escapeHtml(item.title)}</h3>
          ${item.preview ? `<p class="memory-preview">${escapeHtml(item.preview)}</p>` : ''}
          <div class="card-actions">
            ${item.source_url ? `<a href="${escapeAttr(item.source_url)}" target="_blank" rel="noopener noreferrer">Open source</a>` : ''}
            <a href="/item.html?id=${escapeAttr(item.item_id)}">Open item</a>
          </div>
        </div>
      </div>
      <div class="memory-matches">
        ${matches.map((match) => `
          <a class="memory-match" href="${escapeAttr(match.deeplink || `/item.html?id=${item.item_id}`)}" target="${match.deeplink ? '_blank' : '_self'}" rel="noopener noreferrer">
            <span>${escapeHtml(match.chunk_id.slice(0, 8))}</span>
            ${escapeHtml(match.text)}
          </a>
        `).join('')}
        ${more ? `<div class="memory-more">+ ${more} more matching chunk${more === 1 ? '' : 's'}</div>` : ''}
      </div>
      ${item.collections.length ? `
        <div class="memory-collections" aria-label="Collections">
          ${item.collections.map((collection) => `
            <a class="collection-chip" href="/collections.html?collection=${escapeAttr(collection.id)}">
              <strong>${escapeHtml(collection.name)}</strong>
              <span>${collection.count} item${collection.count === 1 ? '' : 's'}</span>
              ${collection.blurb ? `<em>${escapeHtml(collection.blurb)}</em>` : ''}
            </a>
          `).join('')}
        </div>
      ` : ''}
    `
    memoryEl.appendChild(card)
  }
```

- [ ] **Step 4: Add styles to `src/style.css` near existing harness card styles**

Add:

```css
.memory-item-card {
  display: grid;
  gap: 10px;
}
.memory-item-main {
  display: grid;
  grid-template-columns: 112px 1fr;
  gap: 12px;
  align-items: start;
}
.memory-thumb {
  width: 112px;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border: 1px solid var(--line);
  background: var(--bg-sunken);
}
.memory-thumb.empty {
  display: grid;
  place-items: center;
  color: var(--signal);
  font-family: var(--font-display);
}
.memory-item-body h3 { margin-bottom: 6px; }
.memory-preview {
  color: var(--ink-dim);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.memory-matches {
  display: grid;
  gap: 6px;
}
.memory-match {
  display: block;
  color: var(--ink);
  text-decoration: none;
  border-left: 1px solid var(--line);
  padding-left: 8px;
  font-size: 12px;
}
.memory-match span {
  color: var(--signal);
  margin-right: 8px;
}
.memory-more {
  color: var(--ink-dim);
  font-size: 12px;
}
.memory-collections {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.collection-chip {
  display: grid;
  gap: 2px;
  min-width: 150px;
  color: var(--ink);
  text-decoration: none;
  border: 1px solid var(--line);
  background: var(--bg-sunken);
  padding: 7px 8px;
}
.collection-chip span,
.collection-chip em {
  color: var(--ink-dim);
  font-size: 11px;
  font-style: normal;
}
@media (max-width: 560px) {
  .memory-item-main { grid-template-columns: 1fr; }
  .memory-thumb { width: 100%; }
}
```

- [ ] **Step 5: Run frontend build**

```bash
bun run build
```

Expected: Vite build succeeds.

- [ ] **Step 6: Commit Task 3**

```bash
git add src/main.ts src/style.css
git commit -m "feat: render deduped harness memory cards"
```

---

### Task 4: Full verification and cleanup

**Files:**
- Verify: all changed files

**Interfaces:**
- Consumes: completed Tasks 1 through 3.
- Produces: verified feature ready for review.

- [ ] **Step 1: Run all server tests**

```bash
bun test server
```

Expected: all tests pass.

- [ ] **Step 2: Run frontend build**

```bash
bun run build
```

Expected: build succeeds.

- [ ] **Step 3: Manual smoke test the harness UI**

Run the app:

```bash
bun run serve
```

Open the frontend route served by Vite or the static app in the existing dev workflow, then ask:

```text
last saved videos
```

Expected:

- The answer still cites raw chunk ids.
- The saved memory section shows one card for repeated chunks from the same video.
- The card shows up to four matching snippets.
- Collection chips appear when the item belongs to collections.
- Old chunk cards still render if a test response omits `items`.

- [ ] **Step 4: Check diff for unrelated edits**

```bash
git diff --stat
```

Expected: only files listed in this plan changed, aside from pre-existing unrelated working tree modifications. Do not modify unrelated workspace files.

- [ ] **Step 5: Final commit if verification fixes were needed**

If Task 4 required fixes:

```bash
git add server/src/harness/memory-cards.ts server/src/harness/instruments.ts server/harness-instruments.test.ts server/harness-memory-cards.test.ts src/main.ts src/style.css
git commit -m "fix: verify deduped harness memory cards"
```

If no fixes were needed, do not create an empty commit.

---

## Self-Review

Spec coverage:

- Deduped item cards: Task 1 groups by `item_id`, Task 3 keys cards by `item_id`.
- Preserve `results`: Task 2 keeps `response.results` unchanged.
- Collection previews: Task 1 hydrates collections, Task 3 renders collection chips.
- Frontend fallback: Task 3 renders chunk cards when `items` is absent.
- No schema changes: all tasks query existing tables only.
- Error handling: Task 2 catches memory card hydration failure; Task 1 catches collection hydration failure through `loadCollections(...).catch(...)`.
- Testing: Tasks 1, 2, 3, and 4 cover backend, build, and manual UI checks.

Placeholder scan: no `TBD`, `TODO`, or unspecified implementation steps remain.

Type consistency: `MemoryItemCard`, `MemoryCollectionPreview`, `matches`, `assets`, and `collections` names match between backend and frontend plan steps.
