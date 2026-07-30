# User-Created Semantic Tags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make user-created tags semantic concepts that are prioritized during future embedding-based auto-tagging and improve from manual examples.

**Architecture:** Add persistent `tags` concepts with user/system source and stored vectors, extend `item_tags` sources, and update the tagger to score user tags first. Manual examples update learned embeddings and are preserved during retagging.

**Tech Stack:** Bun/TypeScript, PostgreSQL, Qdrant chunk vectors, Gemini embeddings, existing `server/src/tags/*` module.

## Global Constraints

- Auto-tagging never tags sensitive items.
- Manual tagging sensitive items is disallowed until auth exists.
- User-created tag names are normalized case-insensitively.
- Manual item tags are never deleted by auto-tagging.
- Label-only user tags use threshold `0.80`; learned user tags use threshold `0.84`; system tags use threshold `0.55`; each source is capped at 5.

---

### Task 1: Schema and tag model

**Files:**
- Create: `server/migrations/003_user_tags.sql`
- Create: `server/src/tags/model.ts`
- Test: `server/tags-model.test.ts`

**Interfaces:**
- Produces: `normalizeTagName(name: string): string`
- Produces: `blendVectors(label: number[], examples: number[], exampleWeight?: number): number[]`

Steps:
- [ ] Add migration with `tags` table and source CHECK constraints.
- [ ] Add pure helpers for tag normalization and vector blending.
- [ ] Test duplicate normalization and normalized blended vectors.
- [ ] Run `bunx tsc --noEmit -p server/tsconfig.json` and `bun test server/tags-model.test.ts`.

### Task 2: User tag service

**Files:**
- Create: `server/src/tags/user.ts`
- Modify: `server/src/tags/tagger.ts`
- Test: `server/tags-user.test.ts`

**Interfaces:**
- Produces: `createTag(name: string, description?: string): Promise<TagConcept>`
- Produces: `applyManualTag(itemId: string, tagName: string): Promise<void>`
- Produces: `removeManualTag(itemId: string, tagName: string): Promise<void>`
- Produces: `relearnUserTag(tagName: string): Promise<void>`

Steps:
- [ ] Create user-tag functions using existing `q` and `embed` helpers.
- [ ] Store label embeddings as JSON arrays.
- [ ] Reject empty tag names.
- [ ] Reject manual tags on sensitive items.
- [ ] Relearn user tag by blending label embedding with manual-example item centroids.
- [ ] Test create, duplicate normalization, manual preservation, sensitive rejection.

### Task 3: Priority ranking in auto-tagger

**Files:**
- Modify: `server/src/tags/tagger.ts`
- Test: `server/tags.test.ts`

**Interfaces:**
- Updates: `tagItem(itemId: string): Promise<TagAssignment[]>`
- Updates: `tagAll(opts?: { includeSensitive?: boolean }): Promise<{ items: number; tagged: number }>`

Steps:
- [ ] Load user tag vectors from `tags` table.
- [ ] Score label-only user tags with threshold `0.80`, learned user tags with threshold `0.84`, max 5.
- [ ] Score system tags with threshold `0.55`, max 5.
- [ ] Delete only `system-auto` and `user-auto` rows during retagging.
- [ ] Preserve `user-manual` rows.
- [ ] Test priority sorting and manual preservation.

### Task 4: CLI and verification

**Files:**
- Modify: `package.json`
- Create: `server/src/tags/create-cli.ts`
- Create: `server/src/tags/apply-cli.ts`
- Create: `server/src/tags/remove-cli.ts`

**Interfaces:**
- Adds: `bun run tag:create "Electrical"`
- Adds: `bun run tag:apply <item-id> "Electrical"`
- Adds: `bun run tag:remove <item-id> "Electrical"`

Steps:
- [ ] Wire scripts.
- [ ] Run migrations.
- [ ] Create `Electrical` and `DIY` tags.
- [ ] Apply one manual example if a matching item exists.
- [ ] Run `bun run tag`.
- [ ] Verify user tags appear before system tags and sensitive item remains untagged.
- [ ] Run full tests.
