# Decision Spec — Agentic RAG (Phase 001)

Status: APPROVED (user, 2026-07-27) · Companion to `docs/agentic-rag.md`

Approved direction for the embedded agentic RAG slice. Outlives the phase; gate
artifacts live in `docs/phases/phase-001-agentic-rag/`.

## Approved decisions

**D1 — Language: TypeScript + Bun.** `agent-svc` and backend API are TS/Bun, not
Go. One language across the stack, reuses existing Vite/Bun setup. The doc's Go
choice is deferred; keep a clean HTTP seam so a Go rewrite is possible later.

**D2 — Scope: full vertical slice.** This phase ships end-to-end, not agent-only:
1. `/v1/items/:id` — full item + transcript/blocks (windowed, capped ~6k tokens).
2. `/v1/search` — hybrid retrieval over Qdrant (vector + keyword), filterable by
   kind/connector/collection/date. This IS the `search_memory` tool.
3. Minimal ingestion path — embed a small seed set of real items (a handful of
   videos/text/links) into Qdrant with provenance metadata + Garage pointers.
4. Agent loop (`agent-svc`) with `search_memory` + `get_item` tools, ⌘K surface,
   SSE streaming, citations, `agent_traces` persistence.
5. Eval harness (Phase 0 of the doc): 40–60 queries, RAGAS-style faithfulness +
   citation-validity + abstention checks; baseline one-shot RAG number recorded.

**D3 — Models: Gemini (hosted).**
- Embeddings: `gemini-embedding-001`, output_dimensionality **1536** (native 3072
  truncated for Qdrant storage/latency; revisit if recall drops).
- Agent LLM: `gemini-2.5-flash` for ⌘K (4-step cap), `gemini-2.5-pro` reserved for
  workspace (later phase). temperature ≤0.3. Same prompt spine both.
- Key in `.env` as `GEMINI_API_KEY` (gitignored). Verified working: embed + list.

## Constraints carried from agentic-rag.md
- Tools are thin adapters over HTTP endpoints. Missing capability → add endpoint
  first, then expose as tool. No agent-only magic.
- Every claim cites a `[chunk_id]` that exists and was retrieved this run.
- `sensitive` items never leave the tool layer (server-side enforced).
- Budget: maxSteps 4 (⌘K), 10s p90 wallclock; answer-with-what-you-have on exhaustion.
- Every run writes an `agent_traces` row (query, steps, tokens, cited chunks).

## Infra (already scaffolded in dockerfile/docker-compose.yml)
Postgres 16 (:5433) · Qdrant v1.12 (:6333) · Garage S3 (:3900).

## Out of scope this phase
Connectors sync, web_search enrichment, get_neighbors/graph, workspace write
tools, canvas UI. These are Phase 2+ per the doc's build phases.
