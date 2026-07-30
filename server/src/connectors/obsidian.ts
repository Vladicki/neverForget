// Obsidian connector. A vault is just a folder of markdown on disk — no API,
// no auth. Walk it, ingest each .md as a markdown item. Proves the live path
// with zero external dependencies.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, basename } from "node:path";
import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

async function* walk(dir: string): AsyncIterable<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue; // skip .obsidian, .git, etc.
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      yield full;
    }
  }
}

// First markdown heading, else filename without extension.
function titleOf(md: string, file: string): string {
  const h = md.match(/^#{1,6}\s+(.+)$/m);
  return h?.[1].trim() || basename(file, ".md");
}

export const obsidian: Connector = {
  id: "obsidian",
  mode: "live",
  notesTier: true, // personal vault → scan before embed
  async *sync(input): AsyncIterable<SyncEvent> {
    const vault = String(input.vaultPath ?? "");
    if (!vault) throw new Error("obsidian: vaultPath required");
    const s = await stat(vault).catch(() => null);
    if (!s?.isDirectory()) throw new Error(`obsidian: not a directory: ${vault}`);

    yield { type: "status", message: `scanning vault ${vault}` };
    for await (const file of walk(vault)) {
      const md = await readFile(file, "utf8");
      if (!md.trim()) continue;
      const rel = relative(vault, file);
      const item: IngestItem = {
        kind: "markdown",
        connector: "obsidian",
        title: titleOf(md, file),
        source_url: `obsidian://${rel}`,
        markdown: md,
        metadata: { vault, path: rel },
      };
      yield { type: "item", item };
    }
  },
};
