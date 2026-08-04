# Automatic Adaptive Enrichment Design

## Goal

Every saved item should become a useful structured memory automatically at ingest time. Links, videos, and plain text notes should get generated context sections that adapt to the item type and available evidence.

Plain text notes should also trigger web research. For example, a note like "Granola AI meeting" should save the original note, search the web, identify the likely product, then add a concise summary, what it does, reviews or reputation when evidenced, and official/source links.

## Scope

In scope:

- Automatic enrichment during ingest for links, videos, and plain text notes.
- Adaptive section profiles:
  - `technical`: concise, functionality-first, evidence-heavy.
  - `product`: what it does, features, platform, pricing if found, reviews, official links.
  - `art_inspiration`: mood, visual language, style markers, references, why it is inspirational.
  - `general`: compact summary, main ideas, useful links.
- Web search for plain text notes using the existing Firecrawl-backed search/scrape path.
- Structured metadata for rendering and generated chunks for search.
- Fallback enrichment from local content only when research fails or evidence is thin.

Out of scope:

- Manual enrichment controls or approval flow.
- Background job queues.
- Re-enrichment scheduling.
- Claiming facts not supported by captured text or fetched source URLs.

## Data model

Add `metadata.enrichment` to each item:

```ts
type ItemEnrichment = {
  profile: 'technical' | 'product' | 'art_inspiration' | 'general'
  confidence: number
  generated_at: string
  source: {
    author?: string
    publisher?: string
    channel?: string
    published_at?: string
    source_url?: string
  }
  summary: string
  sections: Array<{
    title: string
    body: string
    confidence?: number
    links?: Array<{ url: string; label: string; reason?: string }>
  }>
  links: Array<{
    category: 'official' | 'github' | 'docs' | 'reviews' | 'references' | 'related'
    url: string
    label: string
    reason?: string
  }>
  evidence: Array<{
    kind: 'chunk' | 'url'
    ref: string
    title?: string
  }>
}
```

The enrichment metadata is the UI source of truth. The same generated content is also stored as searchable chunks with anchors such as:

- `enrichment-summary`
- `enrichment-main-ideas`
- `enrichment-style`
- `enrichment-links`
- `enrichment-reviews`

## Ingest flow

1. Save the item normally first.
2. Build an evidence packet:
   - Links: captured page content, metadata, useful links, source URL.
   - Videos: YouTube metadata, description, chapters, transcript when present, music metadata when present.
   - Plain text notes: original note plus Firecrawl search results and scraped top relevant pages.
3. Classify the enrichment profile.
4. Generate enrichment JSON from the item and evidence.
5. Validate and normalize the JSON.
6. Store validated enrichment in `metadata.enrichment`.
7. Add generated enrichment chunks to the item before embedding/indexing.
8. If any step fails, save a local fallback enrichment and do not fail ingest.

## Evidence rules

The model must not invent dates, authors, GitHub links, reviews, or pricing. If evidence is missing, omit the section or mark it as limited evidence.

For ambiguous plain text notes, the generated summary should use language like "likely refers to" and include source links that justify the interpretation.

Reviews and reputation sections require explicit evidence from search results or scraped pages. GitHub/source links require a real URL.

## UI behavior

Item detail pages render a “Structured context” block from `metadata.enrichment`.

Videos:

- Player remains first.
- Transcript remains limited to real speech cues.
- Structured context appears below the transcript/context area and shows metadata, summary, tracklist or chapters, main ideas, style/inspiration or functionality, and links.

Links:

- Link preview remains first.
- Structured context shows summary, author/source, date, main ideas, useful links, and profile-specific sections.

Plain text notes:

- Original note remains visible.
- Structured context shows web-backed interpretation and grouped clickable source links.
- Low-confidence interpretations are clearly marked.

## Failure behavior

- Ingest must succeed even if enrichment fails.
- Firecrawl unavailable: use local-only fallback enrichment.
- LLM invalid JSON: validate into fallback shape.
- Thin evidence: omit unsupported sections.
- Sensitive items: skip web search and use local-only fallback enrichment.

## Testing plan

- Unit tests for enrichment schema validation.
- Unit tests for profile classification fallback.
- Ingest tests proving enrichment chunks are created and indexed.
- Mocked Firecrawl test for a note like "Granola AI meeting" producing official/review/source links when search evidence supports them.
- UI helper tests for adaptive section rendering.
- Regression test that music/video metadata chunks still render even when there is no speech transcript.

## Acceptance criteria

- Saving a link automatically produces structured context and searchable enrichment chunks.
- Saving a YouTube video automatically shows metadata, description-derived context, and profile-specific sections.
- Saving a plain text note automatically performs web research unless sensitive, then stores sourced structured context.
- Unsupported fields are omitted rather than hallucinated.
- Existing item save behavior remains reliable when enrichment services fail.
