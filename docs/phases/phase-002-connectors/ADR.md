# ADR — Phase 002: Connectors

Status: DRAFT
Companion: `docs/agentic-rag.md`, `docs/docs.md`, Phase 001 ADR

## 1. Context & Goals

Phase 001 gave us ingestion (`ingestItem`) + agentic search. Content still enters
only via seed scripts. Connectors let a user pull what they already saved
elsewhere into their memory. Notes-tier sources run a **sensitivity check**
server-side before anything is embedded — bank/card/keys/passwords never stored.

Goal: a user connects (or imports) a source, its content flows through the
existing `ingestItem` pipeline as normalized `IngestItem[]`, and Notes sources
get a real (not mocked) sensitivity pass.

Non-goals this phase: OAuth token storage UI, incremental re-sync/webhooks,
per-user accounts (single-user local app for now).

## 2. API reality per source

Decides live-API vs import-file. Researched, not assumed.

| Source | Official API | Gets *saved* content? | Path |
| --- | --- | --- | --- |
| Notion | ✅ `api.notion.com/v1` | Yes — shared pages/DBs | **Live** |
| Obsidian | ❌ (local files) | Vault = folder of `.md` | **Live (filesystem)** |
| YouTube | ✅ Data API v3 | Playlists ✅, likes ✅, watch-later ❌ | **Live (API + yt-dlp)** |
| Telegram | ✅ MTProto | Saved Messages ✅ (full) | **Live** |
| Pinterest | ✅ API v5 | Boards + pins ✅ | **Live** |
| Instagram | ⚠️ Graph/Basic (deprecated) | Saved posts **not exposed** | **Import (Takeout ZIP)** |
| TikTok | ⚠️ | Bookmarks/likes **not exposed** | **Import (data export)** |
| Google Keep | ⚠️ Enterprise-only REST | Consumer accounts: none | **Import (Takeout JSON)** |
| Apple Notes | ❌ No API | Local only | **Import (export/AppleScript)** |

Honesty rule: the UI must not offer "Connect" (implying live OAuth) for sources
whose saved content no API returns. Those get "Import" instead.

## 3. Architecture

Two ingestion shapes cover all nine sources; we do not build nine bespoke flows.

```
LIVE   (API/filesystem)  Notion · Obsidian · YouTube · Telegram · Pinterest
IMPORT (user export file) Instagram · TikTok · Keep · Apple Notes

  adapter.sync(auth) ──▶ AsyncIterable<IngestItem>
                           │  (Notes-tier only)
                           ▼
                    scanSensitivity(item)   ── drops excluded chunks,
                           │                    sets sensitive flag
                           ▼
                       ingestItem()  ── existing PG + Qdrant pipeline
```

Files:
- `server/src/connectors/types.ts` — `Connector` interface: `id`, `mode`
  (`live`|`import`), `notesTier` (runs sensitivity), `sync(input) → AsyncIterable<IngestItem>`.
- `server/src/connectors/<id>.ts` — one adapter per source, mirroring the shape
  of the existing `youtube.ts` (`fetchX` → `xToItem`).
- `server/src/ingest/sensitivity.ts` — deterministic regex tier (excluded:
  card/IBAN/api-key/password/2FA) + optional Gemini classifier for the
  "review" tier. Runs before embed; excluded chunks dropped, item flagged.
- `POST /v1/ingest` — route accepting `{ connector, input }`, streams SSE
  progress (reuse the agent SSE pattern in `agent/route.ts`).

### Sensitivity check (the one real new algorithm)

Three tiers, matching the existing UI mock in `src/connectors.ts`:
- **excluded** — deterministic regex match (card numbers via Luhn, IBAN,
  `AWS_SECRET`, `api[_-]?key`, `password`, 2FA/backup codes) → chunk never
  embedded, not stored.
- **review** — LLM classifier flags uncertain PII (addresses, phone, salary,
  medical). Surfaced to the user; default-kept, user can uncheck. Kept items
  ingest with `sensitive:true` so the agent tool layer excludes them from
  results (Phase 001 already enforces the `sensitive` predicate server-side).
- **auto** — benign → ingest normally.

Deterministic tier runs always and offline (no quota). LLM tier is opt-in per
connect and degrades gracefully to "regex-only" when quota is exhausted.

## 4. Build order

1. `sensitivity.ts` + unit tests (deterministic tier, no quota) — foundation.
2. `POST /v1/ingest` + `connectors/types.ts` — the spine.
3. **Obsidian** adapter (folder → `chunkMarkdown`, zero auth) — proves import path.
4. **Notion** adapter (best official API, high value).
5. **YouTube playlists** (Data API list → existing `fetchYouTube` per video).
6. Telegram Saved, Pinterest.
7. Import parsers: Instagram/TikTok/Keep/Apple Takeout ZIPs.

## 5. Decisions

- Adapters are stateless generators; auth/paths passed in per call. Token
  storage deferred to a later phase (single-user local now).
- Sensitivity is server-side and mandatory for Notes-tier; the client modal is
  display/confirmation only — it cannot bypass the excluded tier.
- `IngestItem.sensitive` (already in schema) is the single enforcement point;
  no new column needed this phase.
- No new deps for Obsidian/Notion (fetch + fs). Telegram (gramjs) and Pinterest
  add deps only when their adapter lands.
