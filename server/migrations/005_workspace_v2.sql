-- Workspace v2: canvas modes, drawing shapes, and shortcut settings.
ALTER TABLE workspace_cards ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'card';
ALTER TABLE workspace_cards ADD COLUMN IF NOT EXISTS z_index DOUBLE PRECISION NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS workspace_shapes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('rect', 'ellipse', 'line', 'arrow')),
  attrs JSONB NOT NULL DEFAULT '{}',
  z_index DOUBLE PRECISION NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspace_settings (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  keymap JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workspace_shapes_workspace_idx ON workspace_shapes(workspace_id);
