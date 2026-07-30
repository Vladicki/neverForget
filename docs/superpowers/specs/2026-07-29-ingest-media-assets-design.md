# Ingest Media Assets Design

## Status

Approved for planning.

## Problem

Never Forget currently stores searchable item text and metadata, but media is not wired end-to-end. Garage/S3 is reachable, yet the media bucket is empty and items have no media asset pointers. Workspace and Ideas therefore show placeholders for videos, images, links, and screenshots.

We need media visuals without storing large provider videos. Images, screenshots, and thumbnails should be cached in S3/Garage. Video playback should use the original provider, such as YouTube, when a provider URL exists.

## Goals

- Store image originals in S3/Garage when ingest has or can fetch the image.
- Generate/store thumbnails during ingest.
- Generate/store link screenshots during ingest when possible.
- Store YouTube/provider thumbnails in S3/Garage during ingest.
- Do not store YouTube/provider video blobs in S3.
- Keep provider URLs for playback/opening.
- Expose media assets to Ideas and Workspace APIs.
- Render cached thumbnails/screenshots in Ideas and Workspace.
- For YouTube videos with transcript cues, sync the transcript UI to provider playback time.

## Non-goals

- Downloading and storing full YouTube/provider video files.
- Real-time live caption ingestion from YouTube livestreams.
- Browser-only/localStorage media caches.
- Agentic write tools.

## Media Rules

| Item kind | S3/Garage assets | Runtime source |
|---|---|---|
| `video` with provider URL | thumbnail, optional frame/screenshot | provider embed/source URL |
| `image` | original image, thumbnail | S3/Garage asset URL |
| `link` | screenshot thumbnail | original URL |
| `markdown` | none by default | app-rendered markdown |
| `text` | none by default | app-rendered text |

## YouTube Transcript Sync

For saved YouTube videos, the app can sync transcript display to video playback when transcript cues have timestamps.

Implementation model:

1. Ingest stores transcript cues as chunks with `t_start` / `t_end`.
2. Frontend embeds the YouTube player with the IFrame Player API.
3. While video plays, frontend polls or listens for player time via `getCurrentTime()`.
4. The transcript pane highlights the cue whose time range contains the current time.
5. The transcript pane auto-scrolls when the active cue changes, unless the user is manually scrolling.
6. Clicking a transcript cue seeks the YouTube player to that cue's start time.

Limitations:

- This works for normal YouTube videos and seekable DVR/live recordings when timestamped cues exist.
- Active livestream captions are not reliably available through public APIs in real time.
- If no transcript cues were ingested, the UI shows thumbnail/provider playback but no live transcript sync.

## Data Model

Add `item_assets`:

```sql
CREATE TABLE item_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  byte_size INTEGER,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX item_assets_item_kind_idx ON item_assets(item_id, kind);
```

`kind` values:

- `original`
- `thumbnail`
- `screenshot`
- `frame`

Keep `items.storage_key` for backward compatibility. New UI should prefer `item_assets`.

## Storage Keys

Use content-addressed keys to avoid duplicates:

```txt
assets/sha256/<hash>
```

Metadata can record source details, for example:

```json
{
  "source": "youtube",
  "source_url": "https://i.ytimg.com/vi/<id>/hqdefault.jpg"
}
```

## Backend Components

### Asset repository

New module owns `item_assets` reads/writes:

- `createItemAsset(...)`
- `listItemAssets(itemId)`
- `findItemAsset(itemId, kind)`
- `assetUrl(asset)`

### Media asset generation

New ingest-side helper derives assets from `IngestItem` and connector metadata:

- YouTube video: fetch thumbnail image, store as `thumbnail`.
- Image item: fetch source image or use provided blob, store `original`, generate `thumbnail`.
- Link item: generate or fetch screenshot thumbnail, store `screenshot`.

Minimal first implementation may fetch provider thumbnails and image originals before adding heavier screenshot generation.

### Asset serving

Add endpoint:

```txt
GET /v1/assets/:assetId
```

It streams the object from S3/Garage with the stored `content_type`.

Optionally add stable item-kind endpoint:

```txt
GET /v1/items/:id/assets/:kind
```

Useful for UI URLs without exposing storage keys.

## API Shape

`GET /v1/items` and `GET /v1/items/:id` should include lightweight assets:

```ts
type ItemAssetSummary = {
  id: string
  kind: 'original' | 'thumbnail' | 'screenshot' | 'frame'
  url: string
  content_type: string
  width: number | null
  height: number | null
}
```

Workspace card hydration should include item assets:

```ts
item: {
  connector: string | null
  source_url: string | null
  preview: string | null
  assets: ItemAssetSummary[]
}
```

## Frontend Behavior

### Ideas

- Image cards use S3 thumbnail or original asset.
- Video cards use S3 thumbnail with provider play affordance.
- Link cards use screenshot asset.
- Missing assets fall back to current placeholders.

### Workspace

- Card visuals use asset URLs from S3/Garage.
- Video card playback uses `source_url` provider embed, not S3.
- Transcript pane syncs to YouTube playback when timestamped cues exist.
- Deleting a workspace card does not delete source item or assets.

## Error Handling

- Asset generation failures do not fail ingest. They log a warning and ingest continues.
- Asset endpoint returns `404` for missing asset or sensitive item.
- UI gracefully falls back to existing placeholder visuals when no asset exists.
- Provider playback remains available even if thumbnail caching fails.

## Tests

TDD coverage:

- Ingest stores YouTube thumbnail asset and leaves video blob storage empty.
- Ingest stores image original plus thumbnail asset.
- Asset repository creates/lists/finds assets.
- Item API includes asset summaries with URL fields.
- Workspace API includes source URL and asset summaries.
- Frontend media helper chooses S3 thumbnail for card visual.
- Frontend media helper chooses provider URL for video playback.
- Transcript sync helper finds the active cue for a player time.
- Transcript sync helper handles missing/empty cues.

## Open Risks

- Screenshot generation may require a browser dependency. If too heavy for first pass, ship thumbnails/image originals first and add screenshots after.
- Some providers block thumbnail/image fetches. Asset generation must be best-effort.
- YouTube active livestream captions are not guaranteed through public APIs. Sync is scoped to ingested timestamped cues.

## Self-review

- No full video storage in S3.
- Images, screenshots, and thumbnails are stored in S3/Garage.
- Provider playback remains source of truth for videos.
- Transcript sync is explicit and limited to timestamped cues.
- Scope is suitable for one implementation plan with optional screenshot generation as a later slice if needed.
