import type { Connector } from "./types.ts";
import { obsidian } from "./obsidian.ts";
import { notion } from "./notion.ts";
import { notes } from "./notes.ts";

export const CONNECTORS: Record<string, Connector> = {
  obsidian,
  notion,
  notes,
};

export function getConnector(id: string): Connector | null {
  return CONNECTORS[id] ?? null;
}
