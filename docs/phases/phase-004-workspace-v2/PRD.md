# Phase 004 PRD: Workspace v2 Parity

## Goal
Port `/home/vla/Downloads/never-forget-workspace-v2.html` into the real Never Forget app with server-side persistence.

## Requirements
- Keep vanilla TypeScript, Vite, Bun, and existing REST style.
- Preserve Never Forget visual language: Klein/archive/coordinate themes, signal orange, glyphs, mono/display fonts, 2px radius, faded dot paper.
- Workspace cards reference saved `items.id` when imported from ideas.
- Pasted text/markdown nodes may exist without an item reference.
- Writes happen only from explicit user actions.
- Persist cards, shapes, and shortcut settings through `/v1/workspaces` APIs.
- Implement tool rail: select, hand, rectangle, ellipse, line, arrow, text, import.
- Implement zoom HUD, pan, zoom-to-cursor, reset/fit.
- Implement import modes: video full/clip/frame, link site/compact, image screenshot, text block, markdown block.
- Implement clipboard import with markdown detection and no hijack inside inputs/editable nodes.
- Implement video node behaviors: play/pause mock, progress, transcript, line seek, copy transcript, clip expand/collapse.
- Implement shortcut remapping with clash refusal and persisted keymap.
- Implement basic workspace management: switch, create, rename, delete.

## Acceptance
- `bun test server/workspaces.test.ts` passes.
- Frontend helper tests pass.
- `bun run build` succeeds.
- Live API can create workspace, add/move/delete cards, create/move/delete shapes, persist keymap.
