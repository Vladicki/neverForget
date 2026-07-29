# Workspace Detail Parity Design

## Goal

Workspace cards should render saved videos and markdown documents as usable mini viewers, matching the item detail page behavior where practical.

## Scope

- Workspace video cards render real playable media when available.
- Workspace markdown item cards render the full captured markdown document, not only the first preview chunk.
- Pasted markdown cards remain editable.
- Existing workspace drag, resize, selection, transcript, and provider-link behavior must continue to work.

## Backend data

`GET /v1/workspaces/:id` will continue returning `item.preview` as the first chunk for compact summaries. It will also return ordered `item.chunks` for workspace cards. Chunks include `chunk_id`, `ord`, `text`, `t_start`, `t_end`, and `anchor`.

For markdown cards, the frontend joins ordered chunk text to reconstruct the full document. For video cards, transcript rendering can keep using timestamped transcript cues.

## Frontend rendering

Video cards choose player source in this order:

1. YouTube embed URL from `source_url`.
2. Native playable video asset from `item.assets` where `content_type` starts with `video/`.
3. Native playable direct URL from `source_url` when it points to a known browser-playable video file.
4. Poster or thumbnail with “open provider” link.

Markdown cards split by origin:

- Imported markdown item: scrollable rendered markdown reader from all item chunks.
- Local pasted markdown: existing editable source plus preview.

## Tests

- Backend workspace repo test proves full chunks are exposed and ordered.
- Frontend utility tests prove playable video assets and direct video URLs are selected.
- Frontend markdown test proves full markdown source is assembled from chunks while pasted markdown remains editable.
- Existing server and frontend tests must pass, then build must pass.

## Non-goals

- No new markdown dependency.
- No full rich text editor.
- No provider-specific video API beyond current YouTube iframe support.
- No changes to item detail page.
