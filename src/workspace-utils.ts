export type Tool = 'select' | 'hand' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'text' | 'import'
export type Keymap = Record<Tool, string>
export type ModeChoice = { mode: string; label: string }

export const DEFAULT_KEYMAP: Keymap = {
  select: 'v',
  hand: 'h',
  rect: 'r',
  ellipse: 'o',
  line: 'l',
  arrow: 'a',
  text: 't',
  import: 'k',
}

export const TOOL_LABELS: Record<Tool, string> = {
  select: 'Select',
  hand: 'Pan / hand',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  arrow: 'Arrow',
  text: 'Text',
  import: 'Import idea (with ⌘)',
}

const MD_SIGNALS = [
  /```/,
  /^#{1,6}\s+\S/m,
  /^\s*[-*+]\s+\S/m,
  /^\s*\d+\.\s+\S/m,
  /^\s*>\s+\S/m,
  /\[[^\]]+\]\([^)]+\)/,
  /`[^`\n]+`/,
  /\*\*[^*\n]+\*\*/,
  /^\s*\|.*\|\s*$/m,
  /^(\s{4}|\t)\S/m,
]

export function looksMarkdown(text: string): boolean {
  return text.trim().length > 0 && MD_SIGNALS.some((re) => re.test(text))
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

export function renderMarkdown(src: string): string {
  const out: string[] = []
  const lines = src.split('\n')
  let inFence = false
  let fence: string[] = []
  let lang = ''
  let listOpen = false
  const closeList = () => { if (listOpen) { out.push('</ul>'); listOpen = false } }
  const inline = (s: string) => escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  const flushFence = () => {
    out.push(`<div class="cbk"><div class="cbk-h">${escapeHtml(lang || 'code')}</div><pre>${escapeHtml(fence.join('\n'))}</pre></div>`)
    fence = []
    lang = ''
  }
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '')
    const fenceMatch = line.match(/^```(\w*)/)
    if (fenceMatch) {
      if (inFence) { flushFence(); inFence = false } else { inFence = true; lang = fenceMatch[1] }
      continue
    }
    if (inFence) { fence.push(line); continue }
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) { closeList(); out.push(`<h4>${inline(heading[2])}</h4>`); continue }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/)
    if (bullet) { if (!listOpen) { out.push('<ul>'); listOpen = true } out.push(`<li>${inline(bullet[1])}</li>`); continue }
    const quote = line.match(/^\s*>\s+(.*)$/)
    if (quote) { closeList(); out.push(`<blockquote>${inline(quote[1])}</blockquote>`); continue }
    if (!line.trim()) { closeList(); continue }
    closeList(); out.push(`<p>${inline(line)}</p>`)
  }
  if (inFence) flushFence()
  closeList()
  return out.join('')
}

export function normalizeWorkspaceKind(kind: string): string {
  const lower = kind.toLowerCase()
  if (lower === 'url' || lower === 'web') return 'link'
  if (lower === 'md' || lower === 'markdown' || lower === 'text/markdown') return 'markdown'
  return lower
}

export function workspaceIdeaKind(idea: { kind: string; title: string; source_url: string | null; preview: string | null }): string {
  const kind = normalizeWorkspaceKind(idea.kind)
  if (kind === 'text' || kind === 'file' || kind === 'document') {
    const source = idea.source_url ?? ''
    if (/\.md($|[?#])|\.markdown($|[?#])/i.test(source) || /\.md$/i.test(idea.title) || looksMarkdown(idea.preview ?? '')) return 'markdown'
  }
  return kind
}

export function hasShortcutClash(keymap: Record<string, string>, tool: string, key: string): string | null {
  const normalized = key.toLowerCase()
  return Object.keys(keymap).find((name) => name !== tool && keymap[name] === normalized) ?? null
}

export function workspaceClipboardType(text: string): 'card' | 'shape' | null {
  try {
    const payload = JSON.parse(text) as { type?: unknown }
    if (payload.type === 'never-forget/workspace-card') return 'card'
    if (payload.type === 'never-forget/workspace-shape') return 'shape'
  } catch {
    return null
  }
  return null
}

export function markdownEditText(input: { metadata?: Record<string, unknown>; preview?: string | null; title: string }): string {
  const edited = input.metadata?.text
  if (typeof edited === 'string') return edited
  if (typeof input.preview === 'string' && input.preview.length > 0) return input.preview
  return input.title
}

export type UiChunk = {
  chunk_id: string
  ord: number
  text: string
  t_start: number | null
  t_end: number | null
  anchor: string | null
}

export function workspaceMarkdownText(input: { chunks?: UiChunk[]; metadata?: Record<string, unknown>; preview?: string | null; title: string }): string {
  const chunks = input.chunks ?? []
  if (chunks.length > 0) {
    return [...chunks]
      .sort((a, b) => a.ord - b.ord)
      .map((chunk) => chunk.text)
      .filter((text) => text.trim().length > 0)
      .join('\n\n')
  }
  return markdownEditText(input)
}

export type WorkspaceContentKeyInput = {
  kind: string
  mode?: string
  title: string
  item_id?: string | null
  metadata?: Record<string, unknown>
  item?: {
    connector?: string | null
    source_url?: string | null
    preview?: string | null
    assets?: UiAsset[]
    transcript?: unknown[]
    chunks?: UiChunk[]
  } | null
}

export function workspaceCardContentKey(card: WorkspaceContentKeyInput): string {
  return JSON.stringify({
    kind: card.kind,
    mode: card.mode,
    title: card.title,
    item_id: card.item_id ?? null,
    metadata: card.metadata ?? {},
    item: card.item ?? null,
  })
}

export type UiAsset = {
  id: string
  kind: string
  url: string
  content_type: string
  width: number | null
  height: number | null
}

export function visualAssetUrl(assets: UiAsset[] | null | undefined, preferred: string[] = ['thumbnail', 'screenshot', 'original', 'frame']): string | null {
  const list = (assets ?? []).filter((asset) => !asset.content_type.toLowerCase().startsWith('video/'))
  for (const kind of preferred) {
    const found = list.find((asset) => asset.kind === kind && asset.url)
    if (found) return found.url
  }
  return list[0]?.url ?? null
}

export type UiEnrichment = {
  profile?: string
  confidence?: number
  source?: { author?: string; publisher?: string; channel?: string; published_at?: string; source_url?: string }
  summary?: string
  sections?: Array<{ title?: string; body?: string; confidence?: number; links?: Array<{ url?: string; label?: string; reason?: string }> }>
  links?: Array<{ category?: string; url?: string; label?: string; reason?: string }>
}

export function renderStructuredContext(enrichment: unknown): string {
  if (!enrichment || typeof enrichment !== 'object') return ''
  const e = enrichment as UiEnrichment
  const summary = typeof e.summary === 'string' ? e.summary.trim() : ''
  const sections = Array.isArray(e.sections) ? e.sections.filter((s) => s.title && s.body) : []
  const links = Array.isArray(e.links) ? e.links.filter((l) => safeDisplayHref(l.url)) : []
  if (!summary && !sections.length && !links.length) return ''

  const sourceBits = [e.source?.author, e.source?.publisher, e.source?.channel, e.source?.published_at]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  const sourceUrl = safeDisplayHref(e.source?.source_url)
  const sourceHtml = sourceBits.length || sourceUrl
    ? `<div class="structured-source">${sourceBits.map(escapeHtml).join(' · ')}${sourceUrl ? ` · <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">source ↗</a>` : ''}</div>`
    : ''
  const confidence = typeof e.confidence === 'number' && e.confidence < 0.5 ? '<span class="structured-low">limited evidence</span>' : ''
  const sectionHtml = sections.map((section) => {
    const sectionLinks = Array.isArray(section.links) ? section.links.filter((l) => safeDisplayHref(l.url)) : []
    return `<section class="structured-section"><h3>${escapeHtml(String(section.title))}</h3><p>${escapeHtml(String(section.body)).replace(/\n/g, '<br>')}</p>${renderInlineLinks(sectionLinks)}</section>`
  }).join('')
  const linksHtml = links.length ? `<div class="structured-links"><h3>Links</h3>${renderInlineLinks(links)}</div>` : ''
  return `<aside class="structured-context"><div class="structured-head"><span>Structured context</span>${confidence}</div>${sourceHtml}${summary ? `<p class="structured-summary">${escapeHtml(summary)}</p>` : ''}${sectionHtml}${linksHtml}</aside>`
}

function renderInlineLinks(links: Array<{ url?: string; label?: string; reason?: string; category?: string }>): string {
  if (!links.length) return ''
  return `<ul>${links.map((link) => {
    const href = safeDisplayHref(link.url)!
    const prefix = link.category ? `[${link.category}] ` : ''
    const reason = link.reason ? ` - ${escapeHtml(link.reason)}` : ''
    return `<li><a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(prefix + (link.label || href))}</a>${reason}</li>`
  }).join('')}</ul>`
}

function safeDisplayHref(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    return ['http:', 'https:', 'obsidian:'].includes(url.protocol) ? raw : null
  } catch {
    return null
  }
}

export function videoPlaybackUrl(sourceUrl: string | null | undefined): string | null {
  return sourceUrl && /^https?:\/\//i.test(sourceUrl) ? sourceUrl : null
}

export function providerSourceLabel(connector: string | null | undefined): string {
  const name = connector?.trim().toLowerCase()
  return name ? `${name} source ↗` : 'source ↗'
}

export function nativeVideoUrl(assets: UiAsset[] | null | undefined, sourceUrl: string | null | undefined): string | null {
  const asset = (assets ?? []).find((item) => item.url && item.content_type.toLowerCase().startsWith('video/'))
  if (asset) return asset.url
  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) return null
  try {
    const path = new URL(sourceUrl).pathname.toLowerCase()
    return /\.(mp4|webm|ogg|ogv)$/.test(path) ? sourceUrl : null
  } catch {
    return null
  }
}

function youtubeId(sourceUrl: string | null | undefined): string | null {
  if (!sourceUrl) return null
  const direct = sourceUrl.match(/[?&]v=([^&]+)/)
  if (direct?.[1]) return direct[1]
  const short = sourceUrl.match(/youtu\.be\/([^?&/]+)/)
  if (short?.[1]) return short[1]
  return null
}

export function youtubeEmbedUrl(sourceUrl: string | null | undefined): string | null {
  const id = youtubeId(sourceUrl)
  return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}?enablejsapi=1` : null
}

export function videoStartSeconds(value: number | string | null | undefined): string | null {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  return String(Math.floor(seconds))
}

const WHEEL_ZOOM_STEP = 1.07

export function wheelZoomFactor(deltaY: number): number {
  return deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP
}

function closestElement(value: EventTarget | Element | null | undefined, selector: string): Element | null {
  return value && typeof (value as Element).closest === 'function' ? (value as Element).closest(selector) : null
}

function isEditableElement(value: EventTarget | Element | null | undefined): boolean {
  return Boolean(closestElement(value, 'input, textarea, [contenteditable="true"]'))
}

function isCanvasScrollElement(value: EventTarget | Element | null | undefined): boolean {
  return Boolean(closestElement(value, '[data-canvas-scroll="true"]'))
}

export function shouldWorkspaceWheelZoom(
  target: EventTarget | null,
  activeElement: Element | null = typeof document === 'undefined' ? null : document.activeElement,
): boolean {
  return !isEditableElement(target) && !isEditableElement(activeElement) && !isCanvasScrollElement(target)
}

export type ResizeEdge = 'e' | 's' | 'se'

export function resizeCardBox(
  box: { w: number; h: number },
  edge: ResizeEdge,
  deltaX: number,
  deltaY: number,
  zoom = 1,
  min = { w: 160, h: 90 },
): { w: number; h: number } {
  const scale = zoom > 0 ? zoom : 1
  return {
    w: edge.includes('e') ? Math.max(min.w, Math.round(box.w + deltaX / scale)) : box.w,
    h: edge.includes('s') ? Math.max(min.h, Math.round(box.h + deltaY / scale)) : box.h,
  }
}

export function activeTranscriptIndex(cues: { s: number; e?: number }[], time: number): number {
  if (!cues.length) return -1
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    const end = cue.e ?? cues[i + 1]?.s ?? Number.POSITIVE_INFINITY
    if (time >= cue.s && time < end) return i
  }
  return time >= cues[cues.length - 1].s ? cues.length - 1 : -1
}

export function realTranscriptChunks<T extends { t_start: number | null; anchor: string | null }>(chunks: T[]): T[] {
  return chunks.filter((chunk) => chunk.t_start != null && chunk.anchor == null)
}

export function videoContextChunks<T extends { text: string; t_start: number | null; anchor: string | null }>(chunks: T[]): T[] {
  return chunks.filter((chunk) => chunk.text.trim().length > 0 && !realTranscriptChunks([chunk]).length)
}

export function cardModeChoices(kind: string): ModeChoice[] {
  if (kind === 'video') return [{ mode: 'full', label: 'full video' }, { mode: 'clip', label: 'at timestamp' }, { mode: 'frame', label: 'current frame' }]
  if (kind === 'link') return [{ mode: 'site', label: 'site + screenshot' }, { mode: 'compact', label: 'link card' }]
  if (kind === 'image') return [{ mode: 'screenshot', label: 'screenshot' }]
  if (kind === 'markdown' || kind === 'md') return [{ mode: 'markdown', label: 'markdown' }]
  return [{ mode: 'text', label: 'text block' }]
}

export const VIDEO_DURATION = 724
export const SUB_LINES = [
  { s: 14, tc: '00:14', t: 'So you have five servers, and they all need to agree on the same sequence of commands.' },
  { s: 38, tc: '00:38', t: 'Consensus is the problem of getting them to agree even when some of them fail.' },
  { s: 71, tc: '01:11', t: 'Paxos is famously hard to understand, which is exactly why Raft exists.' },
  { s: 131, tc: '02:11', t: 'This is where leader election comes in.' },
  { s: 138, tc: '02:18', t: 'Every node starts as a follower with a randomized timeout.' },
  { s: 146, tc: '02:26', t: 'When the timeout fires, the follower becomes a candidate.' },
  { s: 153, tc: '02:33', t: 'It increments its term and requests votes from the others.' },
  { s: 160, tc: '02:40', t: 'A node can only vote once per term.' },
  { s: 225, tc: '03:45', t: 'Terms act as a logical clock, so split-brain cannot elect two leaders.' },
  { s: 348, tc: '05:48', t: 'Once we have a leader, every write goes through it.' },
  { s: 375, tc: '06:15', t: 'The leader considers an entry committed once a majority has written it.' },
  { s: 432, tc: '07:12', t: 'Followers that fall behind get the missing entries replayed to them.' },
  { s: 570, tc: '09:30', t: 'The election restriction guarantees the new leader has all committed entries.' },
  { s: 612, tc: '10:12', t: 'That is the safety argument, and it is the whole reason the protocol works.' },
]

export function formatTime(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}
