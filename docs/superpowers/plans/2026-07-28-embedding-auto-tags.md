# Embedding Auto Tags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build auto-tags from embedded corpus data by combining user tags, discovered corpus tags, and system vocabulary tags.

**Architecture:** Keep the existing Qdrant item-centroid tagger. Add a focused discovery module that clusters non-sensitive item centroids, extracts labels from titles/chunks, persists discovered tag concepts, and retags items using user, discovered, then system sources.

**Tech Stack:** Bun/TypeScript, PostgreSQL, Qdrant, Gemini embeddings only, existing `server/src/tags/*` modules.

## Global Constraints

- No Gemini chat calls are used.
- Sensitive items are never used to discover tags.
- Sensitive items never receive auto tags.
- Manual tags on sensitive items remain disallowed until auth exists.
- Ordering for item output: `user-manual`, `user-auto`, `discovered-auto`, `system-auto`.
- Thresholds: bare user `0.80`, learned user `0.84`, discovered `0.90`, system `0.55`.
- Caps: user auto tags 5, discovered auto tags 5, system auto tags 5.

---

### Task 1: Tag source schema and ranking contract

**Files:**
- Modify: `server/migrations/003_user_tags.sql`
- Modify: `server/src/tags/model.ts`
- Modify: `server/src/tags/tagger.ts`
- Test: `server/tags.test.ts`

**Interfaces:**
- Produces: `TagSource = "system" | "user" | "discovered"`
- Produces: `ItemTagSource = "system-auto" | "user-auto" | "user-manual" | "discovered-auto"`
- Produces: `mergeRankedTags(user, discovered, system)`

Steps:
- [ ] Write failing tests that discovered tags sort after user tags and before system tags, and duplicate names suppress lower-priority sources.
- [ ] Run `bun test server/tags.test.ts` and verify failure.
- [ ] Extend source types and migration CHECK constraints.
- [ ] Update `mergeRankedTags` and item-tag deletion to include `discovered-auto`.
- [ ] Run `bun test server/tags.test.ts` and `bunx tsc --noEmit -p server/tsconfig.json`.

### Task 2: Pure discovery algorithms

**Files:**
- Create: `server/src/tags/discover.ts`
- Test: `server/tags-discover.test.ts`

**Interfaces:**
- Produces: `type DiscoverableItem = { id: string; title: string; text: string; vec: number[] }`
- Produces: `greedyClusters(items, minSimilarity, minSize)`
- Produces: `extractTagLabel(texts, existingNames?)`

Steps:
- [ ] Write failing tests for clustering close vectors, leaving distant vectors out, label bigram preference, stop-word filtering, and duplicate-name rejection.
- [ ] Run `bun test server/tags-discover.test.ts` and verify failure.
- [ ] Implement pure clustering and label extraction.
- [ ] Run `bun test server/tags-discover.test.ts`.

### Task 3: Persist discovered tags and include them in auto-tagging

**Files:**
- Modify: `server/src/tags/discover.ts`
- Modify: `server/src/tags/tagger.ts`
- Test: `server/tags.test.ts`, `server/tags-discover.test.ts`

**Interfaces:**
- Produces: `discoverTags(opts?: { maxTags?: number; minSimilarity?: number; minClusterSize?: number }): Promise<DiscoveredTag[]>` with default `minSimilarity = 0.90`
- Updates: `tagsForCentroid(center)` to rank user, discovered, then system tags.

Steps:
- [ ] Write failing pure test that discovered tag vectors receive `discovered-auto` source in merged output.
- [ ] Run tests and verify failure.
- [ ] Add DB/Qdrant-backed discovery: non-sensitive items only, chunk text only from non-sensitive items, delete old discovered rows and `discovered-auto` rows, insert new discovered tags.
- [ ] Add discovered-vector loader and `rankDiscoveredTags`.
- [ ] Run focused tests and typecheck.

### Task 4: CLI and live verification

**Files:**
- Create: `server/src/tags/discover-cli.ts`
- Modify: `package.json`
- Modify: `server/src/tags/cli.ts`
- Modify: `server/src/items/get.ts`

**Interfaces:**
- Adds: `bun run tag:discover`

Steps:
- [ ] Add `tag:discover` CLI script.
- [ ] Print discovered tags and retag summary.
- [ ] Ensure item/tag output orders `discovered-auto` before `system-auto`.
- [ ] Run `bun run migrate`.
- [ ] Run `bun run tag:discover`.
- [ ] Verify discovered rows exist, `discovered-auto` rows exist if matching, and sensitive tag count is zero.
- [ ] Run `bun test server/` and `bunx tsc --noEmit -p server/tsconfig.json`.
