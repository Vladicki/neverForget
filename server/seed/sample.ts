// Ingest docs/sample-data.md. Web links are rendered to markdown via r.jina.ai
// then chunked as markdown; a local notion export is read from disk; plain notes
// become text items. LLM quota is NOT touched — only embeddings + jina.
import { readFile } from "node:fs/promises";
import { bootstrap } from "../src/bootstrap.ts";
import { ingestItem, type IngestItem } from "../src/ingest/ingest.ts";
import { fetchAsMarkdown } from "../src/ingest/fetch.ts";
import { fetchYouTube, youtubeToItem } from "../src/ingest/youtube.ts";
import { closePool } from "../src/db/pool.ts";

type Source =
  | { via: "web"; url: string; kind: IngestItem["kind"]; connector: string }
  | { via: "youtube"; url: string; connector: string }
  | { via: "file"; path: string; title: string; connector: string }
  | { via: "note"; title: string; text: string; connector: string };

// Parsed from docs/sample-data.md.
const sources: Source[] = [
  { via: "web", url: "https://share.google/6B9o2cX4HnvOZTTwp", kind: "link", connector: "telegram" },
  { via: "web", url: "https://share.google/NcZTb1lJnrqhQDH91", kind: "link", connector: "telegram" },
  { via: "note", title: "Нетворкинг для разведчика", text: "Нетворкинг для разведчика", connector: "telegram" },
  { via: "note", title: "Klafs sauna", text: "Klafs sauna", connector: "telegram" },
  { via: "note", title: "Granola ai meeting?", text: "Granola ai meeting?", connector: "telegram" },
  { via: "web", url: "https://golang.guide/", kind: "link", connector: "telegram" },
  { via: "youtube", url: "https://www.youtube.com/watch?v=wO6WlnrjiyI", connector: "youtube" },
  {
    via: "file",
    path: "/home/vla/wiki/raw/notion-export/code/VIM 101 1c3cf9016700809092b6f6abc6b5b5bc.md",
    title: "VIM 101",
    connector: "notion",
  },
  { via: "web", url: "https://www.are.na/block/13346548", kind: "image", connector: "arena" },
  {
    via: "web",
    url: "https://edition.cnn.com/2026/07/23/tech/china-ai-moonshot-kimi-explainer-intl-hnk",
    kind: "link",
    connector: "chrome",
  },
];

async function toItem(s: Source): Promise<IngestItem | null> {
  if (s.via === "note") {
    return { kind: "text", connector: s.connector, title: s.title, text: s.text };
  }
  if (s.via === "youtube") {
    const rec = await fetchYouTube(s.url);
    return youtubeToItem(rec, s.connector);
  }
  if (s.via === "file") {
    const md = await readFile(s.path, "utf8");
    return { kind: "markdown", connector: s.connector, title: s.title, source_url: `file://${s.path}`, markdown: md };
  }
  // web: render via jina, chunk as markdown
  try {
    const page = await fetchAsMarkdown(s.url);
    if (page.blocked) {
      console.warn(`skip ${s.url}: blocked/login-walled upstream`);
      return null;
    }
    if (!page.markdown || page.markdown.length < 40) {
      console.warn(`thin content for ${s.url} (${page.markdown.length} chars) — ingesting as note`);
      return { kind: s.kind, connector: s.connector, title: page.title, source_url: s.url, text: page.markdown || page.title };
    }
    return { kind: s.kind, connector: s.connector, title: page.title, source_url: page.sourceUrl, markdown: page.markdown };
  } catch (e) {
    console.warn(`skip ${s.url}: ${(e as Error).message}`);
    return null;
  }
}

async function main() {
  await bootstrap();
  let items = 0;
  let chunks = 0;
  for (const s of sources) {
    const item = await toItem(s);
    if (!item) continue;
    const r = await ingestItem(item);
    console.log(`${r.skipped ? "skip" : "ok  "} [${item.kind}] ${item.title.slice(0, 50)} — ${r.chunks} chunks`);
    if (!r.skipped) {
      items++;
      chunks += r.chunks;
    }
  }
  console.log(`\nsample ingest complete: ${items} new items, ${chunks} chunks`);
}

main()
  .then(() => closePool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
