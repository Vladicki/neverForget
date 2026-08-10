import type { Connector } from "./types.ts";
import { apple } from "./apple.ts";
import { gkeep } from "./gkeep.ts";
import { instagram } from "./instagram.ts";
import { notion } from "./notion.ts";
import { notes } from "./notes.ts";
import { obsidian } from "./obsidian.ts";
import { pinterest } from "./pinterest.ts";
import { telegram } from "./telegram.ts";
import { tiktok } from "./tiktok.ts";
import { youtube } from "./youtube.ts";

export const CONNECTORS: Record<string, Connector> = {
  apple,
  gkeep,
  instagram,
  notes,
  notion,
  obsidian,
  pinterest,
  telegram,
  tiktok,
  youtube,
};

export function getConnector(id: string): Connector | null {
  return CONNECTORS[id] ?? null;
}
