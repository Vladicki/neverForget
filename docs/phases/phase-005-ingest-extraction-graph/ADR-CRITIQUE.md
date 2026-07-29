# ADR Critique: Ingest Extraction and Graph Retrieval

## Weakness 1: Sensitive data could leak through graph rows

The initial design could have allowed graph extraction to run on all items and rely only on search-time filters. That creates risk if another graph query path is added later.

Resolution in final ADR:

- Sensitive items do not call the extractor.
- Sensitive items do not write graph rows.
- Graph search still joins `items` and enforces `items.sensitive = false`.

## Weakness 2: Extracted relationships can hallucinate edges

LLM relationship extraction can produce plausible but unsupported edges. If stored without evidence, the graph becomes hard to trust.

Resolution in final ADR:

- Every relationship must have `chunk_id + quote` evidence.
- Relationship writes skip edges with no matchable evidence.
- Graph arm returns chunk IDs from evidence, not standalone facts.

## Weakness 3: Community rebuild can block ingest

Running global clustering and LLM community summaries during each ingest would make saving items slow and fragile.

Resolution in final ADR:

- Ingest only writes item-level entities, relationships, and evidence.
- Community rebuild is a manual CLI for v1.
- Search uses latest available communities and degrades when none exist.

## Weakness 4: Extraction could make ingest brittle

Strict JSON extraction can fail because of LLM timeout, malformed JSON, or quota issues.

Resolution in final ADR:

- Extraction is best-effort.
- Invalid JSON gets a repair attempt through tolerant parsing where possible.
- Deterministic fallback writes a useful summary and `status = "fallback"`.
- Ingest continues.
