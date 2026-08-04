// item.ts — the "idea" detail view. Renders one saved item in a per-kind layout
// (video / image / text / link / markdown), ported from docs/never-forget-item-v11.html.
// Data source: GET /v1/items/:id when ?id= is present; otherwise a demo item keyed
// by ?kind= so every format is viewable without a live DB.
import './style.css'
import { realTranscriptChunks, renderStructuredContext, videoContextChunks, videoPlaybackUrl, videoStartSeconds, visualAssetUrl, youtubeEmbedUrl, type UiAsset } from './workspace-utils'
import { mountTheme } from './theme'

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

// ---------- data model ----------
type Chunk = { chunk_id: string; ord: number; text: string; t_start: number | null; t_end: number | null; anchor: string | null }
type Item = {
  id: string
  kind: string
  connector: string | null
  title: string
  source_url: string | null
  created_at: string
  metadata: Record<string, any>
  chunks: Chunk[]
  assets?: UiAsset[]
}

// connector glyphs for coord/inspector
const CONN_GLYPH: Record<string, string> = {
  youtube: '▶', instagram: '◎', tiktok: '♪', telegram: '➤', notion: '◱',
  obsidian: '◆', chrome: '⌘', pinterest: '⬡', notes: '✳', arena: '◫',
}
const KIND_GLYPH: Record<string, string> = { video: '▶', image: '◻', text: '≡', link: '⌘', markdown: '#', md: '#' }

// ---------- helpers ----------
function fmtTc(sec: number | null): string {
  if (sec == null) return ''
  const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`
}
function coordDate(iso: string): string {
  const d = new Date(iso)
  if (isNaN(+d)) return '( — )'
  return `( ${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} )`
}
function hostOf(url: string | null): string {
  if (!url) return '—'
  try { return new URL(url).host.replace(/^www\./, '') } catch { return url }
}

// ---------- per-kind renderers ----------
// Each returns the innerHTML for #kind-slot and may register handlers via a return fn.
function videoContextLabel(anchor: string | null): string {
  if (!anchor) return 'Saved context'
  if (anchor.startsWith('song:')) return 'Lyrics'
  return anchor.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

function renderVideoContextBlock(c: Chunk): string {
  return `<div class="block"><h3>${esc(videoContextLabel(c.anchor))}</h3><p>${esc(c.text).replace(/\n/g, '<br>')}</p></div>`
}

function renderVideo(it: Item): string {
  const cues = realTranscriptChunks(it.chunks)
  const context = videoContextChunks(it.chunks)
  const chapters: { start: number; title: string }[] = it.metadata.chapters ?? []
  const dur = it.metadata.duration_sec ? fmtTc(it.metadata.duration_sec) : ''
  const chaptersHtml = chapters.length
    ? `<div class="chapters">${chapters.map((c) => `<button class="chapter" data-t="${c.start}">${fmtTc(c.start)} ${esc(c.title)}</button>`).join('')}</div>`
    : ''
  const lines = cues.length
    ? cues.map((c) => `<div class="t-line" data-t="${c.t_start ?? 0}" data-tc="${fmtTc(c.t_start)}"><span class="tc">${fmtTc(c.t_start)}</span><span>${esc(c.text)}</span></div>`).join('')
    : `<div class="t-line"><span class="tc"></span><span>No speech transcript captured.</span></div>`
  const contextHtml = context.length
    ? `<div class="notion video-context" aria-label="Video saved context">${context.map(renderVideoContextBlock).join('')}</div>`
    : ''
  const poster = visualAssetUrl(it.assets, ['thumbnail', 'frame', 'screenshot'])
  const embed = youtubeEmbedUrl(it.source_url)
  const playback = videoPlaybackUrl(it.source_url)
  const structured = renderStructuredContext(it.metadata.enrichment)
  const player = embed
    ? `<div class="detail-video-player" data-embed="${esc(embed)}">` +
      `<button class="detail-poster" id="video-play" aria-label="Play video">` +
      (poster ? `<img src="${esc(poster)}" alt="${esc(it.title)} thumbnail">` : '<span class="poster-glyph">▶</span>') +
      `<span class="play">▶</span><span class="timecode">${dur || 'play'}</span></button></div>`
    : `<div class="detail-video-player">` +
      (poster ? `<img class="detail-poster-img" src="${esc(poster)}" alt="${esc(it.title)} thumbnail">` : `<div class="player" role="button" tabindex="0" aria-label="Video thumbnail unavailable"><div class="play">▶</div><span class="timecode">${dur || '▶'}</span></div>`) +
      (playback ? `<a class="chipbtn" href="${esc(playback)}" target="_blank" rel="noopener">open provider ↗</a>` : '') +
      `</div>`
  return (
    `<div class="kind-view on" data-kind="video">` +
    player +
    chaptersHtml +
    `<div class="transcript" id="transcript"><div class="t-head"><span>Transcript</span><span id="t-matches"></span></div>${lines}</div>` +
    contextHtml +
    structured +
    `</div>`
  )
}

function renderImage(it: Item): string {
  const summary = it.chunks[0]?.text ?? 'No summary yet.'
  const dims = it.metadata.width && it.metadata.height ? `${it.metadata.width} × ${it.metadata.height}` : ''
  const ocr = it.metadata.ocr as string | undefined
  return (
    `<div class="kind-view on" data-kind="image">` +
    `<figure class="figure"><div class="img-ph">◻</div>` +
    `<figcaption><span>${esc(it.title)}</span><span>${dims}</span></figcaption></figure>` +
    `<div class="summary"><div class="eyebrow">What's in this image · generated</div><p>${esc(summary)}</p>` +
    `<span class="src">${it.connector ? `via <b>${esc(it.connector)}</b>` : ''}</span></div>` +
    (ocr ? `<details class="ocr"><summary>Extracted text ( OCR )</summary><pre>${esc(ocr)}</pre></details>` : '') +
    `</div>`
  )
}

function renderText(it: Item): string {
  const blocks = it.chunks.map((c) => `<div class="block"><p>${esc(c.text)}</p></div>`).join('')
  const structured = renderStructuredContext(it.metadata.enrichment)
  const pending = structured ? '' :
    `<div class="summary pending" id="enrich-pending"><div class="eyebrow">Context · not fetched yet</div>` +
    `<p>I can search the web to identify what this note refers to. This note stays private — nothing runs without your say-so.</p>` +
    `<div class="consent"><button class="btn btn-signal" style="width:auto" id="enrich-go">✳ Find context</button>` +
    `<button class="btn btn-ghost" style="width:auto; margin:0">Keep private</button></div></div>`
  return (
    `<div class="kind-view on" data-kind="text">` +
    pending +
    structured +
    `<div class="notion" spellcheck="false" aria-label="Note content">${blocks || '<div class="block"><p>(empty)</p></div>'}</div>` +
    `</div>`
  )
}

function renderLink(it: Item): string {
  const host = hostOf(it.source_url)
  const summary = it.chunks[0]?.text ?? ''
  const rest = it.chunks.slice(1).map((c) => `<div class="block"><p>${esc(c.text)}</p></div>`).join('')
  const structured = renderStructuredContext(it.metadata.enrichment)
  return (
    `<div class="kind-view on" data-kind="link">` +
    `<div class="linkcard"><div class="shot">⌘</div><div class="meta"><b>${esc(it.title)}</b>` +
    `<span class="url">${esc(it.source_url ?? '')}</span>` +
    `<p>Snapshot saved ${coordDate(it.created_at)} — full text captured and indexed.</p>` +
    `<div class="actions"><button class="chipbtn" id="preview-open"><span class="glyph">✳</span> preview</button>` +
    `<a class="chipbtn" href="${esc(it.source_url ?? '#')}" target="_blank" rel="noopener">open in new tab ↗</a></div></div></div>` +
    (summary ? `<div class="summary"><div class="eyebrow">Page summary · from ${esc(host)}</div><p>${esc(summary)}</p></div>` : '') +
    structured +
    (rest ? `<div class="notion"><div class="block"><h2>Captured text</h2></div>${rest}</div>` : '') +
    `</div>`
  )
}

// Markdown chunks are pre-split by heading; render each with a tiny md → html pass.
function mdBlock(text: string): string {
  return text.split('\n').map((line) => {
    const h = line.match(/^(#{1,6})\s+(.*)/)
    if (h) { const lvl = Math.min(h[1].length, 3); return `<h${lvl === 1 ? 2 : 3}>${esc(h[2])}</h${lvl === 1 ? 2 : 3}>` }
    if (/^\s*[-*]\s+/.test(line)) return `<li>${esc(line.replace(/^\s*[-*]\s+/, ''))}</li>`
    if (/^>\s?/.test(line)) return `<blockquote>${esc(line.replace(/^>\s?/, ''))}</blockquote>`
    if (/^---+$/.test(line.trim())) return '<hr class="divider">'
    return line.trim() ? `<p>${esc(line)}</p>` : ''
  }).join('')
}
function renderMarkdown(it: Item): string {
  const body = it.chunks.map((c) => `<div class="block">${mdBlock(c.text)}</div>`).join('')
  return (
    `<div class="kind-view on" data-kind="md">` +
    `<div class="notion" spellcheck="false" aria-label="Markdown content">${body || '<div class="block"><p>(empty)</p></div>'}</div>` +
    `</div>`
  )
}

const RENDERERS: Record<string, (it: Item) => string> = {
  video: renderVideo, image: renderImage, text: renderText, link: renderLink, markdown: renderMarkdown, md: renderMarkdown,
}

// ---------- mount ----------
function fillInspector(it: Item) {
  $('#crumb-kind').textContent = it.kind
  $('#item-title').textContent = it.title
  const conn = it.connector ?? hostOf(it.source_url)
  const cg = it.connector ? CONN_GLYPH[it.connector] ?? '✳' : ''
  const extra = it.kind === 'video' && it.metadata.duration_sec ? ` · <b>${fmtTc(it.metadata.duration_sec)}</b>` : ''
  $('#item-coord').innerHTML = `${coordDate(it.created_at)} · ${cg ? cg + ' ' : ''}${esc(conn)}${extra}`
  $('#m-month').textContent = coordDate(it.created_at).slice(0, -2).trim() + ' )'
  $('#m-kind').innerHTML = `<b>${esc(it.kind)}</b>`
  $('#m-saved').textContent = new Date(it.created_at).toLocaleString()
  $('#m-src').textContent = conn
  $('#m-via').textContent = it.connector ? `${it.connector} connector` : 'manual'
  $('#m-size').textContent = it.kind === 'video' && it.metadata.duration_sec ? fmtTc(it.metadata.duration_sec) : `${it.chunks.length} block${it.chunks.length === 1 ? '' : 's'}`
  const src = $<HTMLAnchorElement>('#open-src')
  if (it.source_url) src.href = it.source_url; else src.style.display = 'none'
  // in-video search only for video
  $('#vsearch').hidden = it.kind !== 'video'
}

function mountVideoInteractions() {
  const player = document.querySelector<HTMLElement>('.detail-video-player')
  const embed = player?.dataset.embed
  const mountIframe = (start?: string) => {
    if (!player || !embed) return
    const params = `autoplay=1${start ? `&start=${encodeURIComponent(start)}` : ''}`
    const src = `${embed}${embed.includes('?') ? '&' : '?'}${params}`
    player.innerHTML = `<iframe class="detail-yt-player" src="${esc(src)}" title="Video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`
  }
  document.querySelector<HTMLElement>('#video-play')?.addEventListener('click', () => mountIframe())
  document.querySelectorAll<HTMLElement>('.chapter, .t-line').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('.t-line.active').forEach((l) => l.classList.remove('active'))
      const tc = el.dataset.tc
      if (tc) el.classList.add('active')
      const t = videoStartSeconds(el.dataset.t)
      if (t) mountIframe(t)
    })
  })
  // in-video transcript search
  const btn = $<HTMLButtonElement>('#vsearch-btn')
  const pop = $('#vsearch-pop')
  const input = $<HTMLInputElement>('#vsearch-input')
  const out = $('#vresults')
  const lines = [...document.querySelectorAll<HTMLElement>('#transcript .t-line')].filter((l) => l.dataset.tc)
  btn?.addEventListener('click', (e) => { e.stopPropagation(); const o = pop.classList.toggle('open'); btn.setAttribute('aria-expanded', String(o)); if (o) input.focus() })
  pop?.addEventListener('click', (e) => e.stopPropagation())
  input?.addEventListener('input', () => {
    const term = input.value.trim().toLowerCase()
    if (!term) { out.innerHTML = `<div class="vempty">Type to search the transcript — results jump to their timestamp.</div>`; return }
    const hits = lines.filter((l) => (l.textContent ?? '').toLowerCase().includes(term))
    out.innerHTML = hits.length
      ? hits.map((l) => { const tc = l.dataset.tc!; const txt = l.querySelector('span:last-child')!.textContent!; const re = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'); return `<button class="vresult" data-tc="${tc}"><span class="tc">${tc}</span><span>${esc(txt).replace(re, '<mark>$1</mark>')}</span></button>` }).join('')
      : `<div class="vempty">No matches.</div>`
    out.querySelectorAll<HTMLButtonElement>('.vresult').forEach((b) => b.addEventListener('click', () => {
      const target = lines.find((l) => l.dataset.tc === b.dataset.tc)
      if (target) { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); document.querySelectorAll('.t-line.active').forEach((l) => l.classList.remove('active')); target.classList.add('active') }
      pop.classList.remove('open')
    }))
  })
}

function mountLinkPreview(it: Item) {
  const open = $<HTMLButtonElement>('#preview-open')
  const modal = $('#preview-modal')
  const frame = $<HTMLIFrameElement>('#preview-iframe')
  if (!open) return
  const close = () => { modal.classList.remove('open'); modal.setAttribute('aria-hidden', 'true'); frame.src = 'about:blank' }
  open.addEventListener('click', () => {
    $('#preview-url').textContent = it.source_url ?? ''
    if (it.source_url) frame.src = it.source_url
    modal.classList.add('open'); modal.setAttribute('aria-hidden', 'false')
  })
  $('#preview-close').addEventListener('click', close)
  $<HTMLButtonElement>('#preview-newtab').addEventListener('click', () => it.source_url && window.open(it.source_url, '_blank'))
  modal.addEventListener('click', (e) => { if (e.target === modal) close() })
}

function render(it: Item) {
  fillInspector(it)
  const r = RENDERERS[it.kind] ?? renderText
  $('#kind-slot').innerHTML = r(it)
  if (it.kind === 'video') mountVideoInteractions()
  if (it.kind === 'link') mountLinkPreview(it)
  // text-kind enrich consent (demo: reveals nothing live yet)
  $<HTMLButtonElement>('#enrich-go')?.addEventListener('click', (e) => {
    const p = (e.target as HTMLElement).closest('.summary')!
    p.classList.remove('pending')
    p.innerHTML = `<div class="eyebrow">Context · searching…</div><p>Looking this up across the web…</p>`
  })
}

// ---------- demo items (viewable without a DB) ----------
function demo(kind: string): Item {
  const now = new Date().toISOString()
  const base = { id: 'demo', connector: null as string | null, source_url: null as string | null, created_at: now, metadata: {} as Record<string, any> }
  switch (kind) {
    case 'video': return { ...base, kind: 'video', connector: 'youtube', title: 'Raft explained in 12 minutes', source_url: 'https://youtube.com/watch?v=uXEYuDwm7l4', metadata: { duration_sec: 724, chapters: [{ start: 0, title: 'the problem' }, { start: 131, title: 'leader election' }, { start: 348, title: 'log replication' }, { start: 570, title: 'safety' }] }, chunks: [
      { chunk_id: 'a', ord: 0, text: 'So you have five servers, and they all need to agree on the same sequence of commands.', t_start: 14, t_end: 30, anchor: null },
      { chunk_id: 'b', ord: 1, text: 'This is where leader election comes in. Every node starts as a follower with a randomized timeout.', t_start: 131, t_end: 150, anchor: null },
      { chunk_id: 'c', ord: 2, text: 'When the timeout fires, the follower becomes a candidate, increments its term, and requests votes.', t_start: 160, t_end: 180, anchor: null },
      { chunk_id: 'd', ord: 3, text: 'Once we have a leader, every write goes through it — that\'s log replication.', t_start: 348, t_end: 365, anchor: null },
      { chunk_id: 'e', ord: 4, text: 'The election restriction guarantees the new leader has all committed entries. That\'s the safety argument.', t_start: 570, t_end: 590, anchor: null },
    ] }
    case 'image': return { ...base, kind: 'image', connector: 'instagram', title: 'whiteboard-auth-flow.jpg', metadata: { width: 3024, height: 4032, ocr: 'client → /authorize?code_challenge=…\nauth server → login → consent\ncallback ?code=… + verifier\n??? rotate refresh @ 24h ???' }, chunks: [
      { chunk_id: 'a', ord: 0, text: 'A whiteboard sketch of an OAuth flow: browser → auth server → callback with PKCE verifier. Two open questions in the margin — token rotation interval, and where refresh tokens live.', t_start: null, t_end: null, anchor: null },
    ] }
    case 'text': return { ...base, kind: 'text', connector: 'telegram', title: 'CAS note', metadata: {}, chunks: [
      { chunk_id: 'a', ord: 0, text: 'content-addressable storage — the hash IS the address. dedup for free.', t_start: null, t_end: null, anchor: 'p0' },
      { chunk_id: 'b', ord: 1, text: 'what if saved items worked like this? same video saved twice = one blob, two contexts.', t_start: null, t_end: null, anchor: 'p1' },
      { chunk_id: 'c', ord: 2, text: 'look at: git objects, IPFS CIDs, restic chunking', t_start: null, t_end: null, anchor: 'p2' },
    ] }
    case 'link': return { ...base, kind: 'link', connector: 'chrome', title: 'Designing Data-Intensive Applications — notes', source_url: 'https://martin.kleppmann.com/notes/replication', metadata: {}, chunks: [
      { chunk_id: 'a', ord: 0, text: 'Kleppmann\'s chapter notes on replication: single-leader vs multi-leader trade-offs, and why "eventual consistency" is a weaker promise than most systems admit.', t_start: null, t_end: null, anchor: 'intro' },
      { chunk_id: 'b', ord: 1, text: 'Replication means keeping a copy of the same data on multiple machines connected via a network. The main reasons: latency, availability, read throughput.', t_start: null, t_end: null, anchor: 'why' },
    ] }
    default: return { ...base, kind: 'markdown', connector: 'obsidian', title: 'Auth system PRD', source_url: 'obsidian://open?vault=main&file=prd-auth.md', metadata: {}, chunks: [
      { chunk_id: 'a', ord: 0, text: '# Auth system PRD\nDeep-module Go architecture. MongoDB adapters behind a narrow port. PKCE for all public clients.', t_start: null, t_end: null, anchor: 'auth-system-prd' },
      { chunk_id: 'b', ord: 1, text: '## Session design\n- Opaque session tokens, server-side state\n- Refresh rotation on every use — reuse detection kills the family\n- 30d sliding TTL', t_start: null, t_end: null, anchor: 'session-design' },
      { chunk_id: 'c', ord: 2, text: '## Non-goals\nNo social login in v1. No SAML. No multi-tenant orgs.', t_start: null, t_end: null, anchor: 'non-goals' },
    ] }
  }
}

async function main() {
  mountTheme()
  const params = new URLSearchParams(location.search)
  const id = params.get('id')
  if (id) {
    try {
      const res = await fetch(`/v1/items/${encodeURIComponent(id)}`)
      if (!res.ok) throw new Error(`item ${res.status}`)
      render(await res.json())
      return
    } catch (e) {
      $('#item-coord').textContent = `couldn't load item: ${(e as Error).message}`
    }
  }
  // no id (or fetch failed) → demo by ?kind=
  render(demo(params.get('kind') ?? 'video'))
}

main()

// ⌘K + copy-link
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $<HTMLInputElement>('#q')?.focus() }
})
$('#copy-link').addEventListener('click', () => {
  const src = $<HTMLAnchorElement>('#open-src').href
  navigator.clipboard?.writeText(src).catch(() => {})
})
