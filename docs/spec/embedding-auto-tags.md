# Embedding-Based Auto Tags

## Goal

Use already embedded corpus data to create and apply useful automatic tags. The system should combine fixed vocabulary tags, user-created semantic tags, and corpus-discovered tags without using Gemini chat quota.

## Scope

This spec covers auto-tagging only. It does not add UI tag management, auth, workspace permissions, or LLM-generated labels.

## Tag Sources

### User tags

User-created tags such as `DIY` and `Electrical` are first-class concepts.

- Stored in `tags` with `source = 'user'`.
- Created manually by the user.
- Embedded immediately from label text and optional description.
- Can learn from manual examples.
- Ranked before all other auto tags.
- Manual item assignments are stored as `user-manual` and never deleted by retagging.

### Discovered tags

Discovered tags are created from non-sensitive embedded corpus data.

- Stored in `tags` with `source = 'discovered'`.
- Built from item centroids and representative item text.
- No Gemini chat model.
- No sensitive items.
- Recomputed by an explicit CLI command.

### System tags

System tags are the existing broad vocabulary.

- Stored in code in `TAG_VOCAB` for now.
- Used as generic fallback tags.
- Applied after user and discovered tags.

## Data Model

Extend `tags.source` values:

- `user`
- `discovered`
- `system`

Extend `item_tags.source` values:

- `user-manual`
- `user-auto`
- `discovered-auto`
- `system-auto`

Discovered tag rows should include:

- `name`: human-readable label
- `normalized_name`: case-insensitive unique key
- `description`: short representative context
- `label_embedding`: embedding of label and description
- `learned_embedding`: centroid of items/chunks that formed the tag

## Corpus Discovery Algorithm

1. Select all non-sensitive items that have chunk vectors.
2. Build one normalized item centroid per item from Qdrant chunk embeddings.
3. Cluster item centroids with deterministic greedy clustering:
   - Sort items by title then id for stable output.
   - Start a cluster with the first unassigned item.
   - Add remaining items whose cosine similarity to the seed is at least `0.90`.
   - Recompute cluster centroid after adding members.
   - Keep clusters with at least 2 items.
4. Generate candidate labels from titles and chunk text:
   - Lowercase text.
   - Strip punctuation.
   - Remove stop words and URL/domain noise such as `www`, `com`, and source hostnames.
   - Count unigrams and bigrams.
   - Prefer bigrams with frequency at least 2.
   - Fall back to top unigram plus context word.
5. Reject labels that duplicate existing user/system/discovered tags by normalized name.
6. Store up to 20 discovered tags.
7. Remove old discovered tags and `discovered-auto` assignments before inserting the new set.

## Auto-Tag Ranking

For each non-sensitive item:

1. Preserve existing `user-manual` tags.
2. Score user tags.
3. Score discovered tags.
4. Score system vocabulary tags.
5. Delete only auto rows before inserting new auto rows.
6. Skip any auto tag whose normalized name already exists as a manual tag on the item.

Thresholds:

- Bare user tags: `0.80`
- Learned user tags: `0.84`
- Discovered tags: `0.90`
- System tags: `0.55`

Caps:

- User auto tags: 5
- Discovered auto tags: 5
- System auto tags: 5

Ordering for item output:

1. `user-manual`
2. `user-auto`
3. `discovered-auto`
4. `system-auto`

## CLI

Add commands:

```bash
bun run tag:discover
bun run tag
```

`tag:discover` should:

1. Rebuild discovered tags from non-sensitive embedded data.
2. Retag all non-sensitive items.
3. Print discovered tags and item counts.

`tag` should continue recomputing item tag assignments and should include discovered tags.

## Safety

- Sensitive items are never used to discover tags.
- Sensitive items never receive auto tags.
- Manual tags on sensitive items remain disallowed until auth exists.
- Discovered labels are derived from stored text, so only non-sensitive chunks may be read.
- No LLM chat calls are used.

## Tests

Add deterministic tests for pure functions:

- Greedy clustering groups close vectors and leaves distant vectors out.
- Label extraction prefers repeated bigrams.
- Label extraction ignores stop words.
- Ranking puts discovered tags after user tags and before system tags.
- Source normalization prevents duplicate discovered tags.

Add integration checks where practical:

- `tag:discover` creates `discovered` tag rows from non-sensitive sample data.
- `tag` emits `discovered-auto` rows when discovered tags match.
- Sensitive item tag count remains zero.
