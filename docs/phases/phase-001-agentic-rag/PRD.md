# PRD — Phase 001: Embedded Agentic RAG

Owner: PM (Creator Loop) · Status: DRAFT → for ADR
Source: `docs/agentic-rag.md` + approved `docs/spec/agentic-rag.md`

## 1. Problem

Never Forget stores a user's saved content (videos, images, text, links,
markdown) but has no way to *ask questions* of that memory. Plain one-shot RAG
(embed → retrieve → generate) is brittle: it can't reformulate a weak query,
can't decide when it has enough context, and hallucinates on gaps. We need an
agentic answer mode that decides *how* to search, *when* it has enough, and
answers **only** from retrieved content with traceable citations.

## 2. Goal (this phase)

Ship a working vertical slice: a user types a question in ⌘K, an agent loops over
retrieval tools, and returns an answer where **every claim deep-links to the
source chunk** (video timestamp / block anchor). Prove it beats a one-shot
baseline on an eval harness. Behind a toggle next to plain search.

## 3. Users & primary story

Single user (owner of the vault). Story:
> "What did that Raft video say about split-brain?" → agent searches, reformulates
> if weak, cites `youtube · 02:11` with a working deep-link, or says "nothing
> found" when the vault has no answer.

## 4. Scope (in)

1. **Ingestion (seed):** embed a small real seed set (~10–20 items across
   video/text/link/markdown) into Qdrant with provenance metadata + Garage
   pointer + content hash. Chunking with timestamps for transcripts.
2. **`GET /v1/items/:id`** — full item with transcript/blocks, windowed & capped
   (~6k tokens around matched chunks).
3. **`POST /v1/search`** — hybrid retrieval (vector + keyword) over Qdrant,
   filters: kind, connector, collection_id, after/before, limit (≤20).
   Returns provenance-first chunks. This is the `search_memory` tool.
4. **`agent-svc` loop** — TS/Bun in-process loop: call Gemini (tool-calling),
   exec tool, append result, repeat. Tools: `search_memory`, `get_item`.
   maxSteps 4. Budget: 10s p90 wallclock, token cap. SSE stream of tool-call
   status + final answer with citations.
5. **`agent_traces`** — one Postgres row per run (query, steps, tokens, cited
   chunks, verdict, latency).
6. **Eval harness** — 40–60 queries (single-hop / multi-hop / negative). Scores:
   faithfulness, context recall, citation-validity, abstention accuracy. Records
   baseline one-shot RAG number the agent must beat.
7. **⌘K UI** — minimal answer panel: streams status lines, renders answer,
   citations as coordinate deep-links; hover shows chunk text.

## 5. Scope (out — Phase 2+)

Connector sync (Notion/Instagram/YouTube/etc), `web_search` enrichment,
`get_neighbors`/graph, workspace write tools, canvas dashboard, song recognition.

## 6. Functional requirements

- FR1: Agent answers **only** from tool results; unverifiable → explicit "can't
  verify" / "nothing found". No fabrication.
- FR2: Every claim carries `[chunk_id]`; renderer converts to coordinate
  deep-link (video `&t=`, block anchor).
- FR3: Search strategy: start narrow → reformulate (synonyms/entities) → broaden
  filters. No identical query twice (server dedupes, returns "duplicate query").
- FR4: Stop when ≥2 independent sources cited OR reformulations exhausted OR
  budget hit. On budget exhaustion, answer with what's available + state gaps.
- FR5: `sensitive`-flagged items never appear in tool results (server-side).
- FR6: `search_memory` filters all function; results provenance-complete
  (chunk_id, item_id, title, connector, t_start/t_end, text, deeplink, score).
- FR7: `get_item` output windowed around matched chunks, hard-capped.
- FR8: Every run persists an `agent_traces` row.

## 7. Non-functional

- Latency: ⌘K p90 < 10s; first status line streamed < 1s.
- Correctness gate (harness exit): 100% citation validity, ≥90% abstention on
  negatives, beats baseline on multi-hop recall, single-hop latency ≤2× baseline.
- Security: API key server-side only; tool results wrapped as data (prompt-
  injection containment); no write tools this phase.
- Portability: tools are thin HTTP adapters (Go rewrite seam preserved).

## 8. Acceptance criteria (Definition of Done)

1. `docker compose up` brings up Postgres + Qdrant + Garage; migrations apply.
2. `bun run seed` ingests the seed set; Qdrant reports N chunks.
3. `POST /v1/search` returns correct filtered, provenance-complete results.
4. `GET /v1/items/:id` returns capped windowed content.
5. ⌘K query returns a streamed, cited answer with working deep-links.
6. Negative query ("Kubernetes ingress" with nothing saved) → correct abstention.
7. `bun run eval` runs the harness, prints baseline vs agentic scores, all
   correctness gates pass.
8. Each run writes an `agent_traces` row; replayable.

## 9. Risks / open questions for ADR

- Hybrid search in Qdrant: use built-in sparse vectors, or Postgres FTS for
  keyword + Qdrant for dense, fused (RRF)? ADR decides.
- Chunking strategy for transcripts vs markdown vs plain text.
- Seed data source: which real items? (may need a tiny fixture set to start.)
- Embedding dim 1536 truncation vs full 3072 — recall impact.
