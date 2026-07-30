// Notion connector. Official REST API (api.notion.com/v1). Uses an integration
// token (Bearer). `POST /search` lists pages the integration can see;
// `GET /blocks/{id}/children` walks each page's block tree, which we render to
// markdown and feed through the existing chunkMarkdown path.
import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

const BASE = "https://api.notion.com/v1";
const VERSION = "2022-06-28";

type NotionRT = { type: string; plain_text: string; text?: { link?: { url: string } | null } };
type Block = {
  id: string;
  type: string;
  has_children: boolean;
  [k: string]: unknown;
};
type Page = {
  id: string;
  url: string;
  properties: Record<string, { type: string; title?: NotionRT[] }>;
  last_edited_time: string;
};

async function api(token: string, path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(BASE + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": VERSION,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!r.ok) throw new Error(`notion ${r.status} ${path}: ${(await r.text()).slice(0, 160)}`);
  return r.json();
}

function rich(rts: NotionRT[] = []): string {
  return rts
    .map((t) => {
      const link = t.text?.link?.url;
      return link ? `[${t.plain_text}](${link})` : t.plain_text;
    })
    .join("");
}

function pageTitle(p: Page): string {
  const titleProp = Object.values(p.properties).find((v) => v.type === "title");
  return rich(titleProp?.title) || "Untitled";
}

// Render one block to a markdown line. Children handled by the caller (indented).
function blockToMd(b: Block): string {
  const d = (b as any)[b.type] ?? {};
  const txt = rich(d.rich_text);
  switch (b.type) {
    case "heading_1": return `# ${txt}`;
    case "heading_2": return `## ${txt}`;
    case "heading_3": return `### ${txt}`;
    case "bulleted_list_item": return `- ${txt}`;
    case "numbered_list_item": return `1. ${txt}`;
    case "to_do": return `- [${d.checked ? "x" : " "}] ${txt}`;
    case "quote": return `> ${txt}`;
    case "code": return "```" + (d.language ?? "") + "\n" + txt + "\n```";
    case "callout": return `> ${txt}`;
    case "divider": return "---";
    case "paragraph": return txt;
    default: return txt; // unknown blocks: best-effort text
  }
}

async function pageMarkdown(token: string, blockId: string, depth = 0): Promise<string> {
  const lines: string[] = [];
  let cursor: string | undefined;
  do {
    const qs = cursor ? `?start_cursor=${cursor}&page_size=100` : `?page_size=100`;
    const res = await api(token, `/blocks/${blockId}/children${qs}`);
    for (const b of res.results as Block[]) {
      const md = blockToMd(b);
      if (md) lines.push("  ".repeat(depth) + md);
      if (b.has_children) lines.push(await pageMarkdown(token, b.id, depth + 1));
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return lines.filter(Boolean).join("\n");
}

export const notion: Connector = {
  id: "notion",
  mode: "live",
  notesTier: false, // shared workspace pages, not personal notes; no scan by default
  async *sync(input): AsyncIterable<SyncEvent> {
    const token = String(input.token ?? "");
    if (!token) throw new Error("notion: token required");

    let cursor: string | undefined;
    do {
      const body: Record<string, unknown> = {
        filter: { property: "object", value: "page" },
        page_size: 50,
        ...(cursor ? { start_cursor: cursor } : {}),
      };
      const res = await api(token, `/search`, { method: "POST", body: JSON.stringify(body) });
      yield { type: "status", message: `found ${res.results.length} pages` };
      for (const p of res.results as Page[]) {
        const title = pageTitle(p);
        const markdown = await pageMarkdown(token, p.id);
        if (!markdown.trim()) continue;
        const item: IngestItem = {
          kind: "markdown",
          connector: "notion",
          title,
          source_url: p.url,
          markdown: `# ${title}\n\n${markdown}`,
          metadata: { page_id: p.id, last_edited: p.last_edited_time },
        };
        yield { type: "item", item };
      }
      cursor = res.has_more ? res.next_cursor : undefined;
    } while (cursor);
  },
};
