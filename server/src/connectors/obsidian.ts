// Obsidian connector. A vault is just a folder of markdown on disk — no API,
// no auth. Walk it, ingest each .md as a markdown item. Proves the live path
// with zero external dependencies.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, basename, dirname } from "node:path";
import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

async function* walk(dir: string): AsyncIterable<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue; // skip .obsidian, .git, etc.
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (isMarkdown(entry.name)) {
      yield full;
    }
  }
}

function isMarkdown(path: string): boolean {
  return path.toLowerCase().endsWith(".md");
}

async function* itemsForFiles(files: Iterable<string> | AsyncIterable<string>, root: string): AsyncIterable<SyncEvent> {
  for await (const file of files) {
    const md = await readFile(file, "utf8");
    if (!md.trim()) continue;
    const rel = relative(root, file);
    const item: IngestItem = {
      kind: "markdown",
      connector: "obsidian",
      title: titleOf(md, file),
      source_url: `file://${rel.split("/").map(encodeURIComponent).join("/")}`,
      markdown: md,
      metadata: { root, path: rel },
    };
    yield { type: "item", item };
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
    const path = String(input.path ?? input.vaultPath ?? "");
    if (!path) throw new Error("obsidian: path or vaultPath required");
    const s = await stat(path).catch(() => null);
    if (!s) throw new Error(`obsidian: path not found: ${path}`);

    if (s.isFile()) {
      if (!isMarkdown(path)) throw new Error(`obsidian: not a markdown file: ${path}`);
      yield { type: "status", message: `scanning markdown file ${path}` };
      yield* itemsForFiles([path], dirname(path));
      return;
    }

    if (!s.isDirectory()) throw new Error(`obsidian: not a file or directory: ${path}`);
    yield { type: "status", message: `scanning markdown folder ${path}` };
    yield* itemsForFiles(walk(path), path);
  },
};
