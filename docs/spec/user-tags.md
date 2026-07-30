# User-Created Semantic Tags

## Goal

User-created tags such as `DIY` or `Electrical` become first-class semantic concepts. Once a user creates a tag, future embedded-content tagging should consider that tag before generic system tags. If the user manually applies the tag to example items, the system should learn from those examples and improve future matches.

## Behavior

### Create tag

- User creates a tag by name, optionally with a description.
- Tag names are normalized case-insensitively, so `Electrical`, `electrical`, and `ELECTRICAL` refer to one tag.
- The tag label is embedded immediately.
- The tag becomes available for future auto-tagging and retagging.

### Manual examples

- User can manually apply a tag to a non-sensitive item.
- Manual applications are stored as `user-manual` item tags.
- Manual tags are never removed by auto-tagging.
- Manual examples improve the tag by blending the tag label embedding with the centroid of manually tagged example items.

### Auto-tagging priority

- Auto-tagging scores user-created tags first, then system vocabulary tags.
- User tags use a lower threshold than system tags because user-created tags reflect intent.
- System tags keep the existing threshold and cap.
- Auto-tagging skips sensitive items.

### Retagging existing items

- Creating a tag or adding manual examples can be followed by a retag run over existing non-sensitive items.
- The retag run can discover older items that match the new category.

## Data model

### `tags`

Stores tag concepts.

- `id uuid primary key`
- `name text not null`
- `normalized_name text unique not null`
- `source text not null` with values `system` or `user`
- `description text`
- `label_embedding jsonb not null`
- `learned_embedding jsonb`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`

System tags can continue to come from `TAG_VOCAB`, but user tags live in this table.

### `item_tags`

Existing table remains the item-to-tag assignment table. Source values become explicit:

- `system-auto`
- `user-auto`
- `user-manual`

Manual rows survive retagging. Auto rows may be deleted and recomputed.

## Ranking

For each non-sensitive item:

1. Build item centroid from Qdrant chunk vectors.
2. Score user tag vectors first.
3. Score system tag vectors second.
4. Keep manual tags regardless of score.
5. Keep label-only user-auto tags above `0.80`, up to 5.
6. Keep learned/example-backed user-auto tags above `0.84`, up to 5.
7. Keep system-auto tags above `0.55`, up to 5.

This avoids a bare or weakly learned user tag like `DIY` matching the whole corpus.

A user tag vector is:

- label embedding only, if no manual examples exist
- normalized blend of label embedding and example centroid, if examples exist

The initial blend is 50% label, 50% examples. This keeps the tag name meaningful while letting user examples shape the category.

## Interfaces

Backend functions:

- `createTag(name, description?)`
- `applyManualTag(itemId, tagName)`
- `removeManualTag(itemId, tagName)`
- `relearnUserTag(tagName)`
- `tagItem(itemId)`
- `tagAll()`

CLI scripts:

- `bun run tag:create "Electrical"`
- `bun run tag:apply <item-id> "Electrical"`
- `bun run tag:remove <item-id> "Electrical"`
- `bun run tag`

Later UI can call the same functions.

## Safety

- Auto-tagging never tags sensitive items.
- Manual tagging sensitive items is disallowed until auth exists.
- User-created tag names are normalized and de-duplicated.
- Empty names are rejected.

## Tests

- Duplicate tag names normalize to one row.
- User tags rank before system tags when both match.
- Manual tags survive retagging.
- Learned tag vectors change when examples are added.
- Sensitive items do not receive manual or auto user tags.
