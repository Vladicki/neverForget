# ADR: Workspace v2 Parity

## Decision
Extend the existing workspace MVP rather than adding a framework or replacing the app shell. Persist new canvas concepts in Postgres tables and keep the frontend as a focused vanilla TypeScript canvas module.

## Data model
- `workspace_cards` remains the node table and gains `mode` plus `z_index`.
- `workspace_shapes` stores SVG-like shape attributes in world coordinates.
- `workspace_settings` stores per-workspace shortcut keymap and later user settings-compatible data.

## API
Keep REST endpoints under `/v1/workspaces`:
- existing card endpoints remain.
- add workspace rename/delete.
- add shape create/patch/delete.
- add settings get/put.

## Tradeoffs
- Text paste nodes are stored in `workspace_cards.metadata.text`, not copied into `items`, because the user explicitly pasted into the workspace.
- Screenshot/player rendering is progressive. It uses available saved item metadata and styled placeholders when source assets are absent.
- Collaborative editing, web sockets, and agentic write tools stay out of scope.
