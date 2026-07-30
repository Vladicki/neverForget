// Web fetch adapter. Uses r.jina.ai to render any URL to clean markdown, which
// then flows through the markdown chunker. Jina returns a header block
// (Title/URL Source/Markdown Content:) we split off to keep title + body.
const JINA = "https://r.jina.ai/";

export type FetchedPage = { title: string; markdown: string; sourceUrl: string; blocked: boolean };

export async function fetchAsMarkdown(url: string, timeoutMs = 40_000): Promise<FetchedPage> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(JINA + url, {
      headers: { "x-respond-with": "markdown" },
      signal: ac.signal,
    });
    if (!res.ok) throw new Error(`jina ${res.status} for ${url}: ${(await res.text()).slice(0, 120)}`);
    const raw = await res.text();
    return parseJina(raw, url);
  } finally {
    clearTimeout(timer);
  }
}

function parseJina(raw: string, fallbackUrl: string): FetchedPage {
  // [^\n] so an empty "Title:" line can't swallow the next line.
  const titleM = raw.match(/^Title:[ \t]*([^\n]+?)[ \t]*$/m);
  const urlM = raw.match(/^URL Source:[ \t]*([^\n]+?)[ \t]*$/m);
  const marker = raw.indexOf("Markdown Content:");
  const markdown = cleanFetchedMarkdown(marker >= 0 ? raw.slice(marker + "Markdown Content:".length).trim() : raw.trim());

  // jina surfaces upstream failures as Warning lines / known block phrases. Only
  // treat as blocked when the returned body is thin — a full page that merely
  // contains "log in" somewhere (e.g. YouTube) is NOT blocked.
  const thin = markdown.length < 600;
  const blocked =
    thin &&
    (/Warning: Target URL returned error (401|403|429|5\d\d)/i.test(raw) ||
      /blocked by network security|log in to (your )?\w+ account|enable javascript|are you a robot|verify you are human/i.test(
        markdown,
      ));

  const title = titleM?.[1] && titleM[1] !== "URL Source:" ? titleM[1] : fallbackUrl;
  return { title: title.trim(), markdown, sourceUrl: (urlM?.[1] ?? fallbackUrl).trim(), blocked };
}

export function cleanFetchedMarkdown(markdown: string): string {
  let text = markdown.replace(/\r\n/g, "\n").trim();
  const firstHeading = text.search(/^#{1,6}\s+/m);
  if (firstHeading > 0) {
    const lead = text.slice(0, firstHeading);
    const linkCount = (lead.match(/\[[^\]]*\]\([^)]*\)/g) ?? []).length;
    if (linkCount >= 3 || /поиск⌘K|Палитра|GitHub Dark|Tokyo Night|Gruvbox|Nord/.test(lead)) {
      text = text.slice(firstHeading).trim();
    }
  }

  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => !/^\[?!?\[.*\]\([^)]*\)\]\([^)]*\)$/.test(line.trim()))
    .filter((line) => !/^!?\[[^\]]*\]\([^)]*\s+"RSS"\)$/.test(line.trim()))
    .filter((line) => !/^\[(читать→|read more|rss|о проекте|поддержать)\]\([^)]*\)$/i.test(line.trim()))
    .filter((line) => !/\[\/\/go:guides\]\([^)]*\).*\[(о проекте|поддержать|rss)\]/i.test(line))
    .map((line) => line.replace(/!\[[^\]]*\]\([^)]*\)/g, ""))
    .map((line) => line.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
