import type { Connector, SyncEvent } from "./types.ts";
import type { IngestItem } from "../ingest/ingest.ts";

export async function* parseTelegramInput(input: Record<string, unknown>): AsyncIterable<IngestItem> {
  const messages = savedMessages(input);
  if (messages.length === 0) throw new Error("telegram: Saved Messages export required");

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const msg = raw as Record<string, any>;
    const text = messageText(msg.text);
    if (!text) continue;
    yield {
      kind: "text",
      connector: "telegram",
      title: titleOf(text),
      text,
      source_url: clean(msg.link) || null,
      metadata: { source: "telegram_export", date: msg.date ?? null, message_id: msg.id ?? null },
    };
  }
}

function savedMessages(input: Record<string, unknown>): any[] {
  const direct = Array.isArray(input.messages) ? input.messages : null;
  if (direct) return direct;
  const chats = (input.chats as any)?.list;
  if (!Array.isArray(chats)) return [];
  const saved = chats.find((chat: any) => /saved messages/i.test(clean(chat?.name)) || chat?.type === "saved_messages");
  return Array.isArray(saved?.messages) ? saved.messages : [];
}

function messageText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => typeof part === "string" ? part : clean((part as Record<string, unknown>)?.text))
    .join("")
    .trim();
}

function titleOf(text: string): string {
  const first = text.split("\n")[0].trim();
  return first.length > 80 ? first.slice(0, 77) + "…" : first;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const telegram: Connector = {
  id: "telegram",
  mode: "live",
  notesTier: true,
  async *sync(input): AsyncIterable<SyncEvent> {
    yield { type: "status", message: "parsing Telegram Saved Messages export" };
    for await (const item of parseTelegramInput(input)) yield { type: "item", item };
  },
};
