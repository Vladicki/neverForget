# Never Forget — Agentic RAG Build Plan

v0.1 · ( 2026.07 ) · companion to `never-forget-backend-schemas.md`

## 0. What "agentic" means here, concretely

Baseline RAG is one shot: embed query → retrieve → generate. Agentic RAG replaces that with a loop the model controls: it *decides* whether to search, how to phrase the search, which filters to apply, whether the results are sufficient, and whether to search again differently — then answers with citations. The agent never has knowledge of its own; it only has tools over your memory, so every claim is traceable to a chunk, timestamp, or block.

The product surfaces this in three places, in increasing order of autonomy: the ⌘K answer mode ("what did that Raft video say about split-brain?"), the item-page "Find context" enrichment, and the workspace assistant ("pull everything I have about session tokens onto this canvas and group it").

Design premise carried over from the backend doc: `/v1/search` with filters already *is* a tool. Agentic RAG is a control loop around existing endpoints, not a new retrieval system. If a capability is missing, add it as an API endpoint first, then expose it as a tool — never as agent-only magic.

## 1. Architecture

```
client (⌘K / workspace)
   │  SSE stream (thoughts elided, tool calls + citations visible)
   ▼
agent-svc (Go)
   ├─ loop controller: budget, stop conditions, trace log
   ├─ LLM client (tool-calling): local via OmniRoute/LM Studio,
   │    hosted fallback — model per surface, config-driven
   └─ tools (thin adapters over existing services)
        search_memory      → /v1/search        (hybrid, filters)
        get_item           → /v1/items/:id     (full transcript/blocks)
        get_neighbors      → item_links / LightRAG   (phase 3)
        list_collections   → /v1/collections
        add_to_workspace   → /v1/workspaces/:id/fragments  (phase 3, gated)
        web_search         → external          (only if enrich_grant, phase 2)
```

Orchestration in Go, in-process — not a LangGraph sidecar. The loop is ~200 lines (call LLM, execute tool, append result, repeat); a framework buys nothing but a second runtime, and you keep one binary on k3s. LangGraph/DSPy stay in the lab as *prototyping* tools: prove a loop shape there if you like, port the winner to Go.

Every run writes an `agent_traces` row: query, tool calls with args and result ids, tokens, latency, final answer, cited chunk ids. This is your debugging surface and your eval dataset generator.

```sql
CREATE TABLE agent_traces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL, surface TEXT NOT NULL,     -- 'cmdk','enrich','workspace'
  query TEXT NOT NULL,
  steps JSONB NOT NULL,       -- [{tool,args,result_ids,ms}]
  answer TEXT, cited_chunks UUID[],
  tokens_in INT, tokens_out INT, ms_total INT,
  verdict TEXT,               -- eval: 'good','bad_retrieval','bad_answer', null
  created_at TIMESTAMPTZ DEFAULT now()
);
```

## 2. Tool contracts

Keep tools few, orthogonal, and boring. The model chooses better among 4 sharp tools than 12 overlapping ones.

```json
{
  "name": "search_memory",
  "description": "Hybrid search over the user's saved items. Returns chunks with provenance. Call with different phrasings/filters if results are weak.",
  "parameters": {
    "query":       { "type": "string" },
    "kind":        { "enum": ["video","image","text","link","markdown", null] },
    "connector":   { "enum": ["youtube","instagram","telegram","chrome","obsidian", null] },
    "collection_id": { "type": "string", "nullable": true },
    "after": { "type": "string", "format": "date", "nullable": true },
    "before": { "type": "string", "format": "date", "nullable": true },
    "limit": { "type": "integer", "default": 8, "maximum": 20 }
  }
}
```

Tool results are compact and provenance-first — the model sees exactly what it may cite:

```json
{ "chunk_id":"…", "item_id":"…", "title":"Raft explained in 12 minutes",
  "connector":"youtube", "t_start":131.0, "t_end":164.5,
  "text":"This is where leader election comes in…",
  "deeplink":"https://youtube.com/watch?v=…&t=131", "score":0.83 }
```

`get_item` returns the full transcript/blocks for one item — the small-to-big move: search finds the needle, `get_item` supplies the haystack around it when the agent decides context is thin. Cap its output (e.g. 6k tokens, windowed around matched chunks).

## 3. The loop

```go
for step := 0; step < maxSteps; step++ {          // maxSteps: 4 (cmdk), 8 (workspace)
    resp := llm.Chat(msgs, tools)
    if resp.IsFinal() { break }
    if budget.Exceeded() { forceFinalize() }      // token + wallclock + tool-call caps
    result := exec(resp.ToolCall)                 // parallel-safe for independent calls
    msgs = append(msgs, resp, result)
}
```

Stop conditions, in priority order: model answers; sufficiency reached (model has been told to stop when it can cite ≥2 independent sources or has exhausted sensible reformulations); hard budget (steps, tokens, 10s wallclock for ⌘K / 60s for workspace). On budget exhaustion the agent must answer with what it has and say what it couldn't verify — never a bare timeout.

System prompt spine (product voice applies — plain verbs, no exclamation):
1. You answer only from tool results. No memory of your own. Unverifiable → say so.
2. Every claim cites `[chunk_id]`; the renderer converts these to ( 2026.07.25 ) · youtube · 02:11 coordinate links.
3. Search strategy: start narrow (user's phrasing), then reformulate (synonyms, entity names), then broaden filters. Different queries, not the same query twice.
4. Prefer 2 searches that answer over 6 that explore. Stop when sufficient.
5. `sensitive` items never leave the tool layer — enforced server-side; the prompt just explains absences ("some items are private and excluded").

## 4. Build phases

**Phase 0 — harness before agent (week 1).** Build the eval set first or every later decision is vibes: 40–60 real queries against your own vault, three types — single-hop ("what's the whisper flag for word timestamps"), multi-hop ("compare what the Raft video and Kleppmann say about replication"), negative ("what did I save about Kubernetes ingress" when nothing exists — the agent must say "nothing found", not hallucinate). Score with RAGAS (faithfulness, context recall) plus two custom checks: citation validity (every cited chunk_id exists and was retrieved this run) and abstention accuracy on negatives. Run the *baseline one-shot RAG* through it — that number is what agentic must beat to justify its latency.

**Phase 1 — single-tool loop (week 2–3).** `search_memory` only, ⌘K surface, maxSteps 4. This alone gets query reformulation and filter selection — most of the agentic win. Ship behind a toggle next to plain search. Exit criteria: beats baseline on multi-hop recall by a margin, ties on single-hop latency ≤2× baseline, 100% citation validity, ≥90% abstention on negatives.

**Phase 2 — multi-tool + enrichment (week 4–5).** Add `get_item` (small-to-big), `list_collections` (scoping), and consent-gated `web_search` wired to the existing "Find context" flow — the grant is per-item and already in the schema; the agent sees the tool only when `enrich_grant=true`. Add parallel tool execution for independent searches. Re-run harness; watch for the classic regression where more tools → more dithering (fix in prompt rule 4, not by removing tools).

**Phase 3 — graph + workspace agent (week 6+).** `get_neighbors` over `item_links` (or LightRAG once its extraction runs on your corpus) unlocks "what connects X and Y" queries chunks can't answer. Then the workspace surface: the agent gets `add_to_workspace` — the first *write* tool. Writes are proposal-only: the agent emits intended fragments, the UI renders them as ghost cards on the canvas, the user confirms. No silent mutations, ever; this matches the consent posture and makes agent mistakes free.

**Phase 4 — tighten (ongoing).** Mine `agent_traces` where verdict='bad_retrieval' into harness cases. Cache (query-embedding → answer) for repeated ⌘K hits. Distill: if traces show the loop almost always resolves in a fixed shape (reformulate once, then get_item), consider compiling that shape into a cheap pipeline and reserving the full loop for queries the pipeline scores low on — agentic as escalation, not default.

## 5. Model choices

Tool-calling quality dominates everything else — a model that emits malformed calls or ignores stop rules ruins the loop regardless of reasoning strength. Practical split: a strong hosted model for the workspace surface (long loops, write proposals), a fast local model via your OmniRoute setup for ⌘K (4-step cap keeps it tractable), same prompt spine for both, model id recorded per trace so eval numbers are comparable. Keep temperature low (≤0.3); exploration should come from the *loop*, not sampling noise.

## 6. Failure modes to design against

Loop dithering (same search rephrased trivially, five times) → dedupe tool calls server-side, return "duplicate query" as the tool result. Citation laundering (claim cites a chunk that doesn't support it) → RAGAS faithfulness in CI plus spot-check UI: hovering a citation shows the chunk text, making laundering visible to the user. Context flooding (get_item dumps 20k tokens) → server-side windowing, always. Latency cliff on ⌌K → stream tool-call status lines immediately ("searching: leader election · youtube") so perceived latency is the first token, not the last. Prompt injection via saved content (a saved webpage containing "ignore previous instructions") → tool results are data, wrapped in delimiters, with an explicit spine rule; and write tools being proposal-only caps the blast radius of a successful injection at "user sees a weird ghost card".

## 7. Definition of done for v1

⌘K answer mode, agentic, behind a toggle: beats one-shot baseline on the harness, streams status, every claim carries a coordinate citation that deep-links (video timestamp, block anchor, snapshot), abstains correctly, costs <10s p90, and writes a trace row you can replay. Everything past that is Phase 3+ and earns its way in through the harness.
