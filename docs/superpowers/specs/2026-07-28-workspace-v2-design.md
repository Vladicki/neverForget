# Workspace v2 Design

## Scope
Implement the reference workspace as a real app surface: tool rail, import modes, drawings, clipboard nodes, video transcript interactions, shortcut settings, and basic workspace management.

## Architecture
Backend stores workspace state in Postgres. Frontend keeps one in-memory canvas state and synchronizes after explicit create/update/delete actions. Cards are reused as canvas nodes; shapes use a separate table.

## Components
- `server/src/workspaces/repo.ts`: workspace/card/shape/settings persistence.
- `server/src/routes/server.ts`: REST routes under `/v1/workspaces`.
- `src/workspace-utils.ts`: markdown detection, escaping, keymap validation, transcript constants.
- `src/workspace.ts`: canvas state, rendering, pointer handling, API calls.
- `workspace.html`: reference-compatible chrome and canvas containers.
- `src/style.css`: workspace v2 styles.

## Error handling
APIs return 400 for invalid body, 404 for missing workspace/card/shape/item. Frontend shows toast/meta messages and does not silently persist invalid operations.

## Testing
Use Bun tests for repo behavior and pure frontend helpers. Use Vite build as browser compile verification. Use live curl smoke for API persistence.
