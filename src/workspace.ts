import './style.css'
import { mountTheme } from './theme'
import { workspaceLoadErrorMessage } from './workspace-errors'
import {
  DEFAULT_KEYMAP,
  SUB_LINES,
  TOOL_LABELS,
  activeTranscriptIndex,
  VIDEO_DURATION,
  cardModeChoices,
  escapeHtml,
  formatTime,
  hasShortcutClash,
  markdownEditText,
  nativeVideoUrl,
  normalizeWorkspaceKind,
  providerSourceLabel,
  renderMarkdown,
  resizeCardBox,
  shouldWorkspaceWheelZoom,
  videoPlaybackUrl,
  videoStartSeconds,
  visualAssetUrl,
  wheelZoomFactor,
  workspaceCardContentKey,
  workspaceClipboardType,
  workspaceIdeaKind,
  workspaceMarkdownText,
  youtubeEmbedUrl,
  type Keymap,
  type ResizeEdge,
  type Tool,
  type UiAsset,
  type UiChunk,
} from './workspace-utils'

mountTheme()

type Idea = {
  id: string
  title: string
  kind: string
  connector: string | null
  source_url: string | null
  created_at: string
  metadata?: Record<string, unknown>
  preview: string | null
  assets?: UiAsset[]
}

type WorkspaceSummary = { id: string; name: string; created_at: string; updated_at: string; count: number }
type ItemDetail = {
  id: string
  kind: string
  connector: string | null
  title: string
  source_url: string | null
  assets?: UiAsset[]
  chunks?: UiChunk[]
}
type WorkspaceCard = {
  id: string
  workspace_id: string
  item_id: string | null
  kind: string
  mode: string
  title: string
  x: number
  y: number
  w: number
  h: number
  z_index: number
  metadata: Record<string, unknown>
  item: { connector: string | null; source_url: string | null; preview: string | null; assets?: UiAsset[]; transcript?: TranscriptLine[]; chunks?: UiChunk[] } | null
}
type TranscriptLine = { s: number; e?: number | null; tc?: string; t: string }
type WorkspaceShape = {
  id: string
  workspace_id: string
  kind: 'rect' | 'ellipse' | 'line' | 'arrow'
  attrs: Record<string, unknown>
  z_index: number
}
type Workspace = Omit<WorkspaceSummary, 'count'> & { cards: WorkspaceCard[]; shapes: WorkspaceShape[] }
type Selection = { type: 'card'; id: string } | { type: 'shape'; id: string } | null
type Point = { x: number; y: number }

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T
const viewport = $<HTMLElement>('#viewport')
const world = $<HTMLElement>('#world')
const nodeLayer = $<HTMLElement>('#node-layer')
const drawLayer = document.querySelector('#draw-layer') as SVGSVGElement
const importPop = $<HTMLElement>('#import-pop')
const importIn = $<HTMLInputElement>('#import-in')
const ipResults = $<HTMLElement>('#ip-results')
const settingsEl = $<HTMLElement>('#settings')
const settingsRows = $<HTMLElement>('#settings-rows')
const workspaceSelect = $<HTMLSelectElement>('#workspace-select')

const SVGNS = 'http://www.w3.org/2000/svg'
const OFF = 5000
const KIND_GLYPH: Record<string, string> = { video: '▶', image: '◎', text: '≡', link: '⌘', url: '⌘', markdown: '◆', md: '◆' }
const CONNECTOR_GLYPH: Record<string, string> = { youtube: '▶', instagram: '◎', tiktok: '♪', telegram: '➤', notion: '◱', obsidian: '◆', chrome: '⌘', pinterest: '⬡', notes: '✳', manual: '✳' }

let workspaces: WorkspaceSummary[] = []
let workspace: Workspace | null = null
let ideas: Idea[] = []
let keymap: Keymap = { ...DEFAULT_KEYMAP }
let pan: Point = { x: 0, y: 0 }
let zoom = 1
let tool: Tool = 'select'
let selected: Selection = null
let zCounter = 10
let dragCard: { id: string; start: Point; origin: Point; zIndex: number } | null = null
let resizeCard: { id: string; edge: ResizeEdge; start: Point; origin: { w: number; h: number } } | null = null
let dragShape: { id: string; start: Point; attrs: Record<string, unknown>; zIndex: number } | null = null
let dragPan: { start: Point; origin: Point } | null = null
let shapeDraft: { el: SVGElement; ox: number; oy: number; kind: WorkspaceShape['kind'] } | null = null
let lastPointer: Point | null = null
const videoTimers = new Map<string, number>()
const videoIndexes = new Map<string, number>()
const videoStarts = new Map<string, string>()
const videoPlaying = new Set<string>()
const undoStack: Array<{ label: string; run: () => Promise<void> }> = []
const hydratingMarkdownItems = new Set<string>()
let restoringUndo = false

type WorkspaceClipboardPayload =
  | { type: 'never-forget/workspace-card'; card: WorkspaceCard }
  | { type: 'never-forget/workspace-shape'; shape: WorkspaceShape }

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function toast(message: string) {
  const t = $('#toast')
  $('#toast-msg').textContent = message
  t.classList.add('open')
  const old = Number(t.dataset.timer || 0)
  if (old) clearTimeout(old)
  t.dataset.timer = String(window.setTimeout(() => t.classList.remove('open'), 1600))
}

function apiUrl(path: string): string {
  return `/v1/workspaces${path}`
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), init)
  if (!res.ok) throw new Error(`${path} ${res.status}`)
  return await res.json() as T
}

function toWorld(clientX: number, clientY: number): Point {
  const rect = viewport.getBoundingClientRect()
  return { x: (clientX - rect.left - pan.x) / zoom, y: (clientY - rect.top - pan.y) / zoom }
}

function applyTransform() {
  world.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
  $('#z-pct').textContent = `${Math.round(zoom * 100)}%`
}

function setTool(next: Tool) {
  if (next === 'import') { toggleImport(true); return }
  tool = next
  document.querySelectorAll<HTMLElement>('.toolrail [data-tool]').forEach((btn) => btn.classList.toggle('on', btn.dataset.tool === tool))
  viewport.className = `tool-${tool}${dragPan ? ' panning' : ''}`
  document.body.className = `workspace-page tool-${tool}`
}

function refreshKbdLabels() {
  document.querySelectorAll<HTMLElement>('[data-kbd]').forEach((el) => {
    const name = el.dataset.kbd as Tool
    el.textContent = keymap[name]
  })
}

function select(target: Selection) {
  selected = target
  renderAll()
}

function normalizeKind(kind: string): string {
  return normalizeWorkspaceKind(kind)
}

function ideaKind(idea: Idea): string {
  return workspaceIdeaKind(idea)
}

function connectorOf(card: WorkspaceCard): string {
  return card.item?.connector ?? String(card.metadata.connector ?? 'manual')
}

function previewOf(card: WorkspaceCard): string {
  if (typeof card.metadata.text === 'string') return card.metadata.text
  return card.item?.preview ?? String(card.metadata.preview ?? '')
}

function cloneCard(card: WorkspaceCard): WorkspaceCard {
  return JSON.parse(JSON.stringify(card)) as WorkspaceCard
}

function cloneShape(shape: WorkspaceShape): WorkspaceShape {
  return JSON.parse(JSON.stringify(shape)) as WorkspaceShape
}

function pushUndo(label: string, run: () => Promise<void>) {
  if (restoringUndo) return
  undoStack.push({ label, run })
  if (undoStack.length > 80) undoStack.shift()
}

async function undoLast() {
  const action = undoStack.pop()
  if (!action) { toast('nothing to undo'); return }
  restoringUndo = true
  try {
    await action.run()
    renderAll()
    toast(`undid ${action.label}`)
  } finally {
    restoringUndo = false
  }
}

function renderAll() {
  renderNodes()
  renderShapes()
  renderMeta()
  applyTransform()
}

function renderMeta() {
  if (!workspace) return
  $('#workspace-tab').textContent = `✳ ${workspace.name}`
  $('#workspace-meta').innerHTML = `<span class="g">✳</span> ${workspace.cards.length} nodes · ${workspace.shapes.length} shapes · drag empty space to pan · wheel to zoom`
}

function renderNodes() {
  if (!workspace) { nodeLayer.innerHTML = ''; return }
  const live = new Set<string>()
  for (const card of workspace.cards) {
    live.add(card.id)
    const key = workspaceCardContentKey(card)
    const existing = nodeLayer.querySelector<HTMLElement>(`.node[data-id="${CSS.escape(card.id)}"]`)
    const reuse = existing?.dataset.contentKey === key
    const el = reuse && existing ? existing : cardElement(card, key)
    syncCardShell(el, card)
    syncCardDynamicContent(el, card)
    if (!reuse && existing) existing.replaceWith(el)
    else if (!el.parentElement) nodeLayer.appendChild(el)
  }
  nodeLayer.querySelectorAll<HTMLElement>('.node').forEach((el) => {
    if (!el.dataset.id || !live.has(el.dataset.id)) el.remove()
  })
}

function syncCardShell(el: HTMLElement, card: WorkspaceCard) {
  const kind = normalizeKind(card.kind)
  const mode = card.mode || defaultMode(kind)
  el.className = `node ${nodeClass(kind, mode)}${selected?.type === 'card' && selected.id === card.id ? ' sel' : ''}`
  el.dataset.id = card.id
  el.style.left = `${card.x}px`
  el.style.top = `${card.y}px`
  el.style.width = `${card.w}px`
  el.style.height = `${card.h}px`
  el.style.zIndex = String(card.z_index)
}

function syncCardDynamicContent(el: HTMLElement, card: WorkspaceCard) {
  const playButton = el.querySelector<HTMLElement>('.player .pp')
  if (playButton) playButton.textContent = videoPlaying.has(card.id) ? '❚❚' : '▶'
  const time = el.querySelector<HTMLElement>('.player .tc')
  if (time) time.textContent = timecode(card.id)
  const bar = el.querySelector<HTMLElement>('.player .prog')
  if (bar) bar.style.width = `${progress(card.id)}%`
  const active = videoIndexes.get(card.id) ?? 0
  el.querySelectorAll<HTMLElement>('.subs .line').forEach((line) => line.classList.toggle('cur', Number(line.dataset.i || 0) === active))
}

function cardElement(card: WorkspaceCard, contentKey = workspaceCardContentKey(card)): HTMLElement {
  const el = document.createElement('article')
  const kind = normalizeKind(card.kind)
  const mode = card.mode || defaultMode(kind)
  el.dataset.contentKey = contentKey
  syncCardShell(el, card)
  el.innerHTML = `${nodeHtml(card, kind, mode)}${resizeHandlesHtml()}`
  el.addEventListener('pointerdown', (e) => startCardDrag(e, card))
  el.querySelector('.n-x')?.addEventListener('click', (e) => { e.stopPropagation(); void deleteCard(card.id) })
  el.querySelector('.n-act')?.addEventListener('click', (e) => { e.stopPropagation(); void toggleClipExpand(card) })
  el.querySelector('.player')?.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(card.id) })
  el.querySelector('.yt-player')?.addEventListener('pointerdown', (e) => e.stopPropagation())
  el.querySelector('.native-player')?.addEventListener('pointerdown', (e) => e.stopPropagation())
  el.querySelectorAll<HTMLElement>('.resize-handle').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => startCardResize(e, card, handle.dataset.edge as ResizeEdge))
  })
  el.querySelector('.clipbody .pp')?.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(card.id) })
  el.querySelector('.s-copy')?.addEventListener('click', (e) => { e.stopPropagation(); void copyTranscript(card.id) })
  el.querySelectorAll<HTMLElement>('.subs .line').forEach((line) => {
    line.addEventListener('pointerdown', (e) => e.stopPropagation())
    line.addEventListener('click', (e) => { e.stopPropagation(); seekTo(card.id, Number(line.dataset.i || 0)) })
  })
  const editable = el.querySelector<HTMLElement>('[data-edit="true"]')
  editable?.addEventListener('pointerdown', (e) => e.stopPropagation())
  editable?.addEventListener('blur', () => void saveEditable(card, editable))
  return el
}

function nodeClass(kind: string, mode: string): string {
  if (kind === 'video') {
    if (mode === 'clip') return 'clip'
    if (mode === 'frame') return 'frame'
    return 'video'
  }
  if (kind === 'link') return mode === 'compact' ? 'linkc' : 'site'
  if (kind === 'image') return 'shotn'
  if (kind === 'markdown') return 'mdpaste'
  return 'text'
}

function defaultMode(kind: string): string {
  if (kind === 'video') return 'full'
  if (kind === 'link') return 'site'
  if (kind === 'markdown') return 'markdown'
  if (kind === 'image') return 'screenshot'
  return 'text'
}

function head(glyph: string, label: string, actions = ''): string {
  return `<div class="n-head"><span class="g">${glyph}</span>${escapeHtml(label)}${actions}<button class="n-x" title="Remove">×</button></div>`
}

function sourceAction(card: WorkspaceCard, connector: string): string {
  const playback = videoPlaybackUrl(card.item?.source_url)
  return playback ? `<a class="n-src" href="${escapeHtml(playback)}" target="_blank" rel="noopener">${escapeHtml(providerSourceLabel(connector))}</a>` : ''
}

function resizeHandlesHtml(): string {
  return '<span class="resize-handle resize-e" data-edge="e"></span><span class="resize-handle resize-s" data-edge="s"></span><span class="resize-handle resize-se" data-edge="se"></span>'
}

function nodeHtml(card: WorkspaceCard, kind: string, mode: string): string {
  const connector = connectorOf(card)
  const glyph = KIND_GLYPH[kind] ?? CONNECTOR_GLYPH[connector] ?? '✳'
  const assets = card.item?.assets ?? []
  const visual = visualAssetUrl(assets, kind === 'link' ? ['screenshot', 'thumbnail'] : ['thumbnail', 'screenshot', 'original', 'frame'])
  if (kind === 'video') {
    if (mode === 'clip') return `${head('▶', `${connector} · clip`, `${sourceAction(card, connector)}<button class="n-act">⤢ expand</button>`)}<div class="clipbody">${clipBodyHtml(card)}</div>${subsHtml(card)}`
    if (mode === 'frame') return `${head('◻', 'frame · still', sourceAction(card, connector))}<div class="still">${visual ? `<img class="media-thumb" src="${escapeHtml(visual)}" alt="" />` : '▶'}<span class="tc">02:40</span></div>`
    const embed = youtubeEmbedUrl(card.item?.source_url)
    const native = nativeVideoUrl(assets, card.item?.source_url)
    const poster = visual ? `<img class="media-thumb" src="${escapeHtml(visual)}" alt="" />` : `<div class="pp">${videoPlaying.has(card.id) ? '❚❚' : '▶'}</div>`
    const posterAttr = visual ? ` poster="${escapeHtml(visual)}"` : ''
    const start = videoStarts.get(card.id)
    const embedSrc = embed && start ? `${embed}&start=${encodeURIComponent(start)}&autoplay=1` : embed
    const player = embedSrc
      ? `<iframe class="yt-player" src="${escapeHtml(embedSrc)}" title="${escapeHtml(card.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`
      : native
        ? `<video class="native-player" controls preload="metadata"${posterAttr}><source src="${escapeHtml(native)}"></video>`
        : `<div class="player">${poster}<span class="tc">${timecode(card.id)}</span><div class="prog" style="width:${progress(card.id)}%"></div></div>`
    return `${head('▶', `${connector} · provider`, sourceAction(card, connector))}<div class="video-card">${player}</div>${subsHtml(card)}`
  }
  if (kind === 'link') {
    const href = card.item?.source_url || String(card.metadata.source_url || '#')
    if (mode === 'compact') return `${head('⌘', 'link')}<div class="lc"><div class="fav">⌘</div><div><b>${escapeHtml(card.title)}</b></div></div><div class="urlrow"><a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(hostLabel(href))} ↗</a></div>`
    return `${head('⌘', `${connector} · snapshot`)}<div class="shot">${visual ? `<img class="media-thumb" src="${escapeHtml(visual)}" alt="" />` : '⌘'}</div><div class="urlrow"><span class="g">✳</span><a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(href)}</a></div>`
  }
  if (kind === 'image') return `${head('◎', `${connector} · screenshot`)}<div class="shot">${visual ? `<img class="media-thumb" src="${escapeHtml(visual)}" alt="" />` : '◻'}</div>`
  if (kind === 'markdown') {
    const text = workspaceMarkdownText({ chunks: card.item?.chunks, metadata: card.metadata, preview: card.item?.preview ?? null, title: card.title })
    if (card.item_id) return `${head('◆', `${connector} · markdown page`)}<pre class="mdpage md-reader" data-canvas-scroll="true" aria-label="Markdown content">${escapeHtml(text)}</pre>`
    return `${head('◆', 'editable · markdown')}<div class="mdpage notion-mini" data-canvas-scroll="true"><div class="md-editor" data-edit="true" data-initial="${escapeHtml(text)}" contenteditable="true" spellcheck="false">${escapeHtml(text)}</div><div class="md-preview" aria-label="Markdown preview">${renderMarkdown(text)}</div></div>`
  }
  const text = previewOf(card)
  return `${head(glyph, card.item_id ? connector : 'text')}<div class="tbody" data-edit="true" data-initial="${escapeHtml(text)}" contenteditable="true">${escapeHtml(text)}</div>`
}

async function saveEditable(card: WorkspaceCard, editable: HTMLElement) {
  const beforeText = editable.dataset.initial ?? ''
  const nextText = editable.innerText
  if (nextText === beforeText) return
  const before = cloneCard(card)
  card.metadata = { ...card.metadata, text: nextText }
  await patchCard(card)
  pushUndo('edit node', async () => restoreCardState(before))
  renderNodes()
}

function clipBodyHtml(card: WorkspaceCard): string {
  return `<div class="cliprow"><div class="pp">▶</div><div><b>${escapeHtml(card.title)}</b><br><span class="range">( 02:11 ) → ( 03:45 )</span></div></div>`
}

function transcriptLines(card: WorkspaceCard): TranscriptLine[] {
  const metadata = card.metadata.transcript
  const raw = Array.isArray(metadata) ? metadata : card.item?.transcript
  if (Array.isArray(raw)) {
    const lines = raw
      .filter((line): line is TranscriptLine => typeof line?.s === 'number' && typeof line?.t === 'string')
      .map((line) => ({ ...line, tc: line.tc ?? formatTime(line.s) }))
    if (lines.length) return lines
  }
  return SUB_LINES
}

function currentTime(card: WorkspaceCard, lines: TranscriptLine[]): number {
  const iframe = nodeLayer.querySelector<HTMLIFrameElement>(`.node[data-id="${CSS.escape(card.id)}"] iframe.yt-player`)
  const providerTime = Number(iframe?.dataset.time ?? Number.NaN)
  if (Number.isFinite(providerTime)) return providerTime
  const current = videoIndexes.get(card.id) ?? 0
  return lines[current]?.s ?? 0
}

function subsHtml(card: WorkspaceCard): string {
  const playing = videoPlaying.has(card.id)
  const lines = transcriptLines(card)
  const active = activeTranscriptIndex(lines.map((line) => ({ s: line.s, e: line.e ?? undefined })), currentTime(card, lines))
  const html = lines.map((line, i) => `<div class="line${i === active ? ' cur active' : ''}" data-i="${i}"><span class="tcx">${escapeHtml(line.tc ?? formatTime(line.s))}</span><span>${escapeHtml(line.t)}</span></div>`).join('')
  return `<div class="subs" data-card-id="${escapeHtml(card.id)}"${playing ? '' : ' hidden'}><div class="s-head"><span class="g">✳</span> live transcription <button class="s-copy">⧉ copy</button></div><div class="lines">${html}</div></div>`
}

function timecode(cardId: string): string {
  const line = SUB_LINES[videoIndexes.get(cardId) ?? 0]
  return line ? `${formatTime(line.s)} / 12:04` : '12:04'
}

function progress(cardId: string): number {
  const line = SUB_LINES[videoIndexes.get(cardId) ?? 0]
  return line ? line.s / VIDEO_DURATION * 100 : 0
}

function hostLabel(href: string): string {
  try { return new URL(href).host.replace(/^www\./, '') } catch { return href }
}

function togglePlay(cardId: string) {
  if (videoPlaying.has(cardId)) {
    videoPlaying.delete(cardId)
    const timer = videoTimers.get(cardId)
    if (timer) clearInterval(timer)
    videoTimers.delete(cardId)
  } else {
    videoPlaying.add(cardId)
    if (!videoIndexes.has(cardId)) videoIndexes.set(cardId, 0)
    const timer = window.setInterval(() => {
      videoIndexes.set(cardId, ((videoIndexes.get(cardId) ?? 0) + 1) % SUB_LINES.length)
      renderNodes()
      centerCurrentSub(cardId)
    }, 1800)
    videoTimers.set(cardId, timer)
  }
  renderNodes()
  centerCurrentSub(cardId)
}

function seekTo(cardId: string, index: number) {
  videoIndexes.set(cardId, index)
  const card = workspace?.cards.find((c) => c.id === cardId)
  const line = card ? transcriptLines(card)[index] : SUB_LINES[index]
  const start = videoStartSeconds(line?.s)
  if (start) videoStarts.set(cardId, start)
  renderNodes()
  centerCurrentSub(cardId)
}

function centerCurrentSub(cardId: string) {
  requestAnimationFrame(() => {
    const box = nodeLayer.querySelector<HTMLElement>(`.node[data-id="${CSS.escape(cardId)}"] .subs .lines`)
    const cur = box?.querySelector<HTMLElement>('.line.cur')
    if (box && cur) box.scrollTo({ top: cur.offsetTop - box.clientHeight / 2 + cur.offsetHeight / 2, behavior: 'smooth' })
  })
}

async function copyTranscript(cardId: string) {
  const card = workspace?.cards.find((c) => c.id === cardId)
  const lines = card ? transcriptLines(card) : SUB_LINES
  const text = lines.map((line) => `[${line.tc ?? formatTime(line.s)}] ${line.t}`).join('\n')
  await navigator.clipboard?.writeText(text)
  toast(`copied transcript for ${cardId.slice(0, 6)} ✳`)
}

async function toggleClipExpand(card: WorkspaceCard) {
  const before = cloneCard(card)
  card.mode = card.mode === 'clip' ? 'full' : 'clip'
  card.metadata = { ...card.metadata, expanded: card.mode === 'full' }
  await patchCard(card)
  pushUndo('clip mode', async () => restoreCardState(before))
  renderNodes()
}

function renderShapes() {
  drawLayer.querySelectorAll('.shape').forEach((el) => el.remove())
  if (!workspace) return
  for (const shape of workspace.shapes) {
    const el = makeShapeEl(shape.kind, shape.attrs)
    el.dataset.id = shape.id
    el.classList.add('shape')
    if (selected?.type === 'shape' && selected.id === shape.id) el.classList.add('sel')
    el.setAttribute('data-z', String(shape.z_index))
    attachShapeInteractions(el, shape)
    drawLayer.appendChild(el)
  }
}

function makeShapeEl(kind: WorkspaceShape['kind'], attrs: Record<string, unknown>): SVGElement {
  if (kind === 'rect') {
    const el = document.createElementNS(SVGNS, 'rect')
    el.setAttribute('rx', '2')
    el.setAttribute('x', String(num(attrs.x) + OFF))
    el.setAttribute('y', String(num(attrs.y) + OFF))
    el.setAttribute('width', String(num(attrs.width)))
    el.setAttribute('height', String(num(attrs.height)))
    return el
  }
  if (kind === 'ellipse') {
    const el = document.createElementNS(SVGNS, 'ellipse')
    el.setAttribute('cx', String(num(attrs.cx) + OFF))
    el.setAttribute('cy', String(num(attrs.cy) + OFF))
    el.setAttribute('rx', String(num(attrs.rx)))
    el.setAttribute('ry', String(num(attrs.ry)))
    return el
  }
  const el = document.createElementNS(SVGNS, 'line')
  el.setAttribute('x1', String(num(attrs.x1) + OFF))
  el.setAttribute('y1', String(num(attrs.y1) + OFF))
  el.setAttribute('x2', String(num(attrs.x2) + OFF))
  el.setAttribute('y2', String(num(attrs.y2) + OFF))
  if (kind === 'arrow') el.setAttribute('marker-end', 'url(#arrow-m)')
  return el
}

function startCardDrag(e: PointerEvent, card: WorkspaceCard) {
  if (tool !== 'select' || e.button !== 0) return
  const target = e.target as HTMLElement
  if (target.closest('.resize-handle')) return
  if (target.closest('.subs') && !target.closest('.s-head')) return
  if (target.closest('button, a, [contenteditable="true"]')) { select({ type: 'card', id: card.id }); return }
  e.stopPropagation()
  zCounter = Math.max(zCounter + 1, ...((workspace?.cards ?? []).map((c) => c.z_index)))
  card.z_index = zCounter
  selected = { type: 'card', id: card.id }
  dragCard = { id: card.id, start: { x: e.clientX, y: e.clientY }, origin: { x: card.x, y: card.y }, zIndex: card.z_index }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  renderNodes()
}

function startCardResize(e: PointerEvent, card: WorkspaceCard, edge: ResizeEdge) {
  if (tool !== 'select' || e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  selected = { type: 'card', id: card.id }
  resizeCard = { id: card.id, edge, start: { x: e.clientX, y: e.clientY }, origin: { w: card.w, h: card.h } }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function viewportPointerDown(e: PointerEvent) {
  if ((e.target as HTMLElement).closest('.node') || (e.target as SVGElement).classList?.contains('shape')) return
  lastPointer = { x: e.clientX, y: e.clientY }
  if (['rect', 'ellipse', 'line', 'arrow'].includes(tool) && e.button === 0) { startShape(e); return }
  if (tool === 'text' && e.button === 0) { void placeText(e); return }
  if (e.button === 0 || e.button === 1) {
    if (tool === 'select') selected = null
    dragPan = { start: { x: e.clientX, y: e.clientY }, origin: { ...pan } }
    viewport.classList.add('panning')
    viewport.setPointerCapture(e.pointerId)
    renderAll()
  }
}

function viewportPointerMove(e: PointerEvent) {
  lastPointer = { x: e.clientX, y: e.clientY }
  if (resizeCard && workspace) {
    const card = workspace.cards.find((c) => c.id === resizeCard?.id)
    if (!card) return
    const next = resizeCardBox(resizeCard.origin, resizeCard.edge, e.clientX - resizeCard.start.x, e.clientY - resizeCard.start.y, zoom)
    card.w = next.w
    card.h = next.h
    const el = nodeLayer.querySelector<HTMLElement>(`.node[data-id="${CSS.escape(card.id)}"]`)
    if (el) { el.style.width = `${card.w}px`; el.style.height = `${card.h}px` }
  } else if (dragCard && workspace) {
    const card = workspace.cards.find((c) => c.id === dragCard?.id)
    if (!card) return
    card.x = Math.round(dragCard.origin.x + (e.clientX - dragCard.start.x) / zoom)
    card.y = Math.round(dragCard.origin.y + (e.clientY - dragCard.start.y) / zoom)
    const el = nodeLayer.querySelector<HTMLElement>(`.node[data-id="${CSS.escape(card.id)}"]`)
    if (el) { el.style.left = `${card.x}px`; el.style.top = `${card.y}px`; el.style.zIndex = String(card.z_index) }
  } else if (dragShape && workspace) {
    const shape = workspace.shapes.find((s) => s.id === dragShape?.id)
    if (!shape) return
    const start = toWorld(dragShape.start.x, dragShape.start.y)
    const now = toWorld(e.clientX, e.clientY)
    shape.attrs = shiftedAttrs(dragShape.attrs, now.x - start.x, now.y - start.y)
    renderShapes()
  } else if (dragPan) {
    pan = { x: dragPan.origin.x + e.clientX - dragPan.start.x, y: dragPan.origin.y + e.clientY - dragPan.start.y }
    applyTransform()
  }
}

async function viewportPointerUp() {
  if (resizeCard && workspace) {
    const prior = resizeCard
    const card = workspace.cards.find((c) => c.id === prior.id)
    if (card) {
      const before = cloneCard({ ...card, w: prior.origin.w, h: prior.origin.h })
      await patchCard(card)
      if (card.w !== before.w || card.h !== before.h) pushUndo('resize node', async () => restoreCardState(before))
    }
  }
  if (dragCard && workspace) {
    const prior = dragCard
    const card = workspace.cards.find((c) => c.id === prior.id)
    if (card) {
      const before = cloneCard({ ...card, x: prior.origin.x, y: prior.origin.y, z_index: prior.zIndex })
      await patchCard(card)
      if (card.x !== before.x || card.y !== before.y || card.z_index !== before.z_index) pushUndo('move node', async () => restoreCardState(before))
    }
  }
  if (dragShape && workspace) {
    const prior = dragShape
    const shape = workspace.shapes.find((s) => s.id === prior.id)
    if (shape) {
      const before = cloneShape({ ...shape, attrs: prior.attrs, z_index: prior.zIndex })
      await patchShape(shape)
      pushUndo('move shape', async () => restoreShapeState(before))
    }
  }
  dragCard = null
  resizeCard = null
  dragShape = null
  dragPan = null
  viewport.classList.remove('panning')
}

function zoomAt(e: WheelEvent) {
  if (!shouldWorkspaceWheelZoom(e.target, document.activeElement)) return
  e.preventDefault()
  const before = toWorld(e.clientX, e.clientY)
  zoom = Math.min(3, Math.max(0.25, zoom * wheelZoomFactor(e.deltaY)))
  const rect = viewport.getBoundingClientRect()
  pan = { x: e.clientX - rect.left - before.x * zoom, y: e.clientY - rect.top - before.y * zoom }
  applyTransform()
}

function zoomBy(factor: number) {
  zoom = Math.min(3, Math.max(0.25, zoom * factor))
  applyTransform()
}

function fitContent() {
  const cards = workspace?.cards ?? []
  const shapes = workspace?.shapes ?? []
  if (!cards.length && !shapes.length) { pan = { x: 0, y: 0 }; zoom = 1; applyTransform(); return }
  const boxes = cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })).concat(shapes.map(shapeBox))
  const minX = Math.min(...boxes.map((b) => b.x))
  const minY = Math.min(...boxes.map((b) => b.y))
  const maxX = Math.max(...boxes.map((b) => b.x + b.w))
  const maxY = Math.max(...boxes.map((b) => b.y + b.h))
  const rect = viewport.getBoundingClientRect()
  zoom = Math.min(1.4, Math.max(0.25, Math.min((rect.width - 160) / (maxX - minX || 1), (rect.height - 160) / (maxY - minY || 1))))
  pan = { x: rect.width / 2 - ((minX + maxX) / 2) * zoom, y: rect.height / 2 - ((minY + maxY) / 2) * zoom }
  applyTransform()
}

function shapeBox(shape: WorkspaceShape): { x: number; y: number; w: number; h: number } {
  const a = shape.attrs
  if (shape.kind === 'rect') return { x: num(a.x), y: num(a.y), w: num(a.width), h: num(a.height) }
  if (shape.kind === 'ellipse') return { x: num(a.cx) - num(a.rx), y: num(a.cy) - num(a.ry), w: num(a.rx) * 2, h: num(a.ry) * 2 }
  const x1 = num(a.x1), x2 = num(a.x2), y1 = num(a.y1), y2 = num(a.y2)
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
}

function startShape(e: PointerEvent) {
  const p = toWorld(e.clientX, e.clientY)
  const kind = tool as WorkspaceShape['kind']
  const el = makeDraftEl(kind, p)
  drawLayer.appendChild(el)
  shapeDraft = { el, ox: p.x, oy: p.y, kind }
}

function makeDraftEl(kind: WorkspaceShape['kind'], p: Point): SVGElement {
  const el = makeShapeEl(kind, kind === 'ellipse' ? { cx: p.x, cy: p.y, rx: 0, ry: 0 } : kind === 'rect' ? { x: p.x, y: p.y, width: 0, height: 0 } : { x1: p.x, y1: p.y, x2: p.x, y2: p.y })
  el.classList.add('shape', 'sel')
  return el
}

async function sizeDraft(e: PointerEvent) {
  if (!shapeDraft || !workspace) return
  const p = toWorld(e.clientX, e.clientY)
  const attrs = shapeAttrs(shapeDraft.kind, shapeDraft.ox, shapeDraft.oy, p.x, p.y)
  const next = makeShapeEl(shapeDraft.kind, attrs)
  next.classList.add('shape', 'sel')
  shapeDraft.el.replaceWith(next)
  shapeDraft.el = next
}

async function finishDraft() {
  if (!shapeDraft || !workspace) return
  const attrs = attrsFromEl(shapeDraft.kind, shapeDraft.el)
  shapeDraft.el.remove()
  const box = shapeBox({ id: 'draft', workspace_id: workspace.id, kind: shapeDraft.kind, attrs, z_index: zCounter })
  const draftKind = shapeDraft.kind
  shapeDraft = null
  if (box.w < 4 && box.h < 4) return
  const shape = await postShape({ kind: draftKind, attrs, z_index: ++zCounter })
  workspace.shapes.push(shape)
  pushUndo('create shape', async () => removeShapeLocalAndRemote(shape.id))
  selected = { type: 'shape', id: shape.id }
  renderAll()
}

function shapeAttrs(kind: WorkspaceShape['kind'], x1: number, y1: number, x2: number, y2: number): Record<string, unknown> {
  if (kind === 'rect') return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
  if (kind === 'ellipse') return { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, rx: Math.abs(x2 - x1) / 2, ry: Math.abs(y2 - y1) / 2 }
  return { x1, y1, x2, y2 }
}

function attrsFromEl(kind: WorkspaceShape['kind'], el: SVGElement): Record<string, unknown> {
  if (kind === 'rect') return { x: numAttr(el, 'x') - OFF, y: numAttr(el, 'y') - OFF, width: numAttr(el, 'width'), height: numAttr(el, 'height') }
  if (kind === 'ellipse') return { cx: numAttr(el, 'cx') - OFF, cy: numAttr(el, 'cy') - OFF, rx: numAttr(el, 'rx'), ry: numAttr(el, 'ry') }
  return { x1: numAttr(el, 'x1') - OFF, y1: numAttr(el, 'y1') - OFF, x2: numAttr(el, 'x2') - OFF, y2: numAttr(el, 'y2') - OFF }
}

function numAttr(el: SVGElement, attr: string): number {
  return Number(el.getAttribute(attr) || 0)
}

function attachShapeInteractions(el: SVGElement, shape: WorkspaceShape) {
  el.addEventListener('pointerdown', (e) => {
    if (tool !== 'select') return
    e.stopPropagation()
    zCounter = Math.max(zCounter + 1, ...((workspace?.shapes ?? []).map((s) => s.z_index)))
    shape.z_index = zCounter
    selected = { type: 'shape', id: shape.id }
    dragShape = { id: shape.id, start: { x: e.clientX, y: e.clientY }, attrs: { ...shape.attrs }, zIndex: shape.z_index }
    renderShapes()
  })
}

function shiftedAttrs(attrs: Record<string, unknown>, dx: number, dy: number): Record<string, unknown> {
  const next = { ...attrs }
  for (const key of ['x', 'cx', 'x1', 'x2']) if (typeof next[key] === 'number') next[key] = num(next[key]) + dx
  for (const key of ['y', 'cy', 'y1', 'y2']) if (typeof next[key] === 'number') next[key] = num(next[key]) + dy
  return next
}

async function loadWorkspaces() {
  const body = await api<{ workspaces: WorkspaceSummary[] }>('', undefined)
  workspaces = body.workspaces
  if (!workspaces.length) {
    const created = await createWorkspace('workspace 01')
    workspaces = [created]
  }
  renderWorkspaceSelect()
  await loadWorkspace(workspaces[0].id)
}

async function createWorkspace(name: string): Promise<WorkspaceSummary> {
  const body = await api<{ workspace: WorkspaceSummary }>('', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
  return body.workspace
}

async function loadWorkspace(id: string) {
  const body = await api<{ workspace: Workspace }>(`/${encodeURIComponent(id)}`)
  workspace = body.workspace
  zCounter = Math.max(10, ...workspace.cards.map((c) => c.z_index), ...workspace.shapes.map((s) => s.z_index))
  workspaceSelect.value = id
  await loadSettings()
  renderAll()
  fitContent()
  void hydrateMarkdownCards()
}

function renderWorkspaceSelect() {
  workspaceSelect.innerHTML = workspaces.map((ws) => `<option value="${escapeHtml(ws.id)}">${escapeHtml(ws.name)}</option>`).join('')
}

async function hydrateMarkdownCards() {
  if (!workspace) return
  const cards = workspace.cards.filter((card) => {
    if (normalizeKind(card.kind) !== 'markdown' || !card.item_id) return false
    const chunks = card.item?.chunks ?? []
    return chunks.length === 0 && !hydratingMarkdownItems.has(card.item_id)
  })
  if (!cards.length) return
  await Promise.all(cards.map(async (card) => {
    if (!card.item_id || hydratingMarkdownItems.has(card.item_id)) return
    hydratingMarkdownItems.add(card.item_id)
    try {
      const res = await fetch(`/v1/items/${encodeURIComponent(card.item_id)}`)
      if (!res.ok) return
      const item = await res.json() as ItemDetail
      const chunks = item.chunks ?? []
      if (!workspace || chunks.length === 0) return
      workspace.cards
        .filter((candidate) => candidate.item_id === card.item_id)
        .forEach((candidate) => {
          candidate.item = {
            connector: item.connector,
            source_url: item.source_url,
            preview: chunks[0]?.text ?? candidate.item?.preview ?? null,
            assets: item.assets ?? candidate.item?.assets ?? [],
            transcript: candidate.item?.transcript ?? [],
            chunks,
          }
          candidate.kind = 'markdown'
          candidate.mode = candidate.mode || 'markdown'
        })
    } finally {
      hydratingMarkdownItems.delete(card.item_id)
    }
  }))
  renderNodes()
}

async function loadSettings() {
  if (!workspace) return
  try {
    const body = await api<{ settings: { keymap: Partial<Keymap> } }>(`/${encodeURIComponent(workspace.id)}/settings`)
    keymap = { ...DEFAULT_KEYMAP, ...body.settings.keymap }
  } catch {
    keymap = { ...DEFAULT_KEYMAP }
  }
  refreshKbdLabels()
}

async function saveSettings() {
  if (!workspace) return
  await api(`/${encodeURIComponent(workspace.id)}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keymap }) })
}

async function loadIdeas() {
  const res = await fetch('/v1/items?limit=100')
  if (!res.ok) throw new Error(`items ${res.status}`)
  ideas = ((await res.json()) as { items?: Idea[] }).items ?? []
  renderImport(importIn.value.trim())
}

function toggleImport(force?: boolean) {
  const open = force ?? !importPop.classList.contains('open')
  importPop.classList.toggle('open', open)
  if (open) { importIn.value = ''; void loadIdeas(); importIn.focus() }
}

function renderImport(query: string) {
  const q = query.toLowerCase()
  const hits = ideas.filter((idea) => !q || `${idea.title} ${idea.kind} ${idea.connector ?? ''} ${idea.preview ?? ''}`.toLowerCase().includes(q))
  ipResults.innerHTML = '<div class="group">ideas</div>'
  if (!hits.length) { ipResults.innerHTML += '<div class="group" style="padding-bottom:10px">nothing found — try broader words</div>'; return }
  for (const idea of hits) {
    const kind = ideaKind(idea)
    const choices = cardModeChoices(kind)
    const row = document.createElement('div')
    row.className = 'ip-row'
    row.innerHTML = `<button><span class="g">${KIND_GLYPH[kind] ?? '✳'}</span>${escapeHtml(idea.title)}<span class="hint">${escapeHtml(idea.connector ?? 'manual')}</span></button><div class="ip-modes">${choices.map((choice) => `<button data-mode="${choice.mode}">＋ ${escapeHtml(choice.label)}</button>`).join('')}</div>`
    row.querySelector(':scope > button')?.addEventListener('click', () => {
      if (choices.length === 1) void insertIdea(idea, choices[0].mode)
      else { document.querySelectorAll('.ip-row').forEach((r) => r.classList.remove('open')); row.classList.add('open') }
    })
    row.querySelectorAll<HTMLButtonElement>('.ip-modes button').forEach((btn) => btn.addEventListener('click', () => void insertIdea(idea, btn.dataset.mode || choices[0].mode)))
    ipResults.appendChild(row)
  }
}

async function insertIdea(idea: Idea, mode: string) {
  if (!workspace) return
  const p = insertPoint()
  const kind = ideaKind(idea)
  const card = await postCard({ item_id: idea.id, kind, mode, title: idea.title, x: p.x, y: p.y, w: widthFor(kind, mode), h: heightFor(kind, mode), z_index: ++zCounter, metadata: { connector: idea.connector, source_url: idea.source_url, preview: idea.preview } })
  const fallbackItem = {
    connector: idea.connector,
    source_url: idea.source_url,
    preview: idea.preview,
    assets: idea.assets ?? [],
    transcript: [],
    chunks: kind === 'markdown' && idea.preview ? [{ chunk_id: `${idea.id}:preview`, ord: 0, text: idea.preview, t_start: null, t_end: null, anchor: null }] : [],
  }
  const fullCard = { ...card, kind, mode, item: card.item ?? fallbackItem }
  workspace.cards.push(fullCard)
  pushUndo('import node', async () => removeCardLocalAndRemote(fullCard.id))
  selected = { type: 'card', id: card.id }
  toggleImport(false)
  renderAll()
  if (kind === 'markdown') void hydrateMarkdownCards()
  toast('added to canvas — filed under this workspace')
}

function insertPoint(): Point {
  const rect = viewport.getBoundingClientRect()
  const p = lastPointer ? toWorld(lastPointer.x, lastPointer.y) : toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
  return { x: Math.round(p.x - 140), y: Math.round(p.y - 80) }
}

async function placeText(e: PointerEvent) {
  if (!workspace) return
  const p = toWorld(e.clientX, e.clientY)
  const card = await postCard({ item_id: null, kind: 'text', mode: 'text', title: 'text', x: Math.round(p.x), y: Math.round(p.y), w: 240, h: 80, z_index: ++zCounter, metadata: { text: '' } })
  workspace.cards.push(card)
  pushUndo('create text', async () => removeCardLocalAndRemote(card.id))
  selected = { type: 'card', id: card.id }
  setTool('select')
  renderAll()
  nodeLayer.querySelector<HTMLElement>(`.node[data-id="${CSS.escape(card.id)}"] [contenteditable="true"]`)?.focus()
}

async function pasteText(e: ClipboardEvent) {
  const target = e.target as HTMLElement | null
  if (target?.matches('input, textarea, [contenteditable="true"]')) return
  if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return
  const text = e.clipboardData?.getData('text/plain')
  if (!text?.trim() || !workspace) return
  e.preventDefault()
  const type = workspaceClipboardType(text)
  if (type === 'card' || type === 'shape') { await pasteWorkspacePayload(text); return }
  const p = insertPoint()
  const md = looksMarkdown(text)
  const card = await postCard({ item_id: null, kind: md ? 'markdown' : 'text', mode: md ? 'markdown' : 'text', title: md ? 'pasted markdown' : 'pasted text', x: p.x, y: p.y, w: md ? 360 : 240, h: md ? 260 : 90, z_index: ++zCounter, metadata: { text } })
  workspace.cards.push(card)
  pushUndo('paste node', async () => removeCardLocalAndRemote(card.id))
  selected = { type: 'card', id: card.id }
  renderAll()
  toast(md ? 'pasted as editable markdown page ✳' : 'pasted as text block ✳')
}

function widthFor(kind: string, mode: string): number {
  if (kind === 'video' && mode === 'full') return 340
  if (kind === 'video' && mode === 'clip') return 250
  if (kind === 'link' && mode === 'site') return 280
  if (kind === 'markdown') return 360
  return 240
}

function heightFor(kind: string, mode: string): number {
  if (kind === 'video' && mode === 'full') return 250
  if (kind === 'video' && mode === 'frame') return 170
  if (kind === 'markdown') return 260
  return 120
}

async function postCard(input: Omit<WorkspaceCard, 'id' | 'workspace_id' | 'item'>): Promise<WorkspaceCard> {
  if (!workspace) throw new Error('workspace missing')
  const body = await api<{ card: WorkspaceCard }>(`/${encodeURIComponent(workspace.id)}/cards`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  return body.card
}

async function patchCard(card: WorkspaceCard) {
  if (!workspace) return
  await api(`/${encodeURIComponent(workspace.id)}/cards/${encodeURIComponent(card.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: card.x, y: card.y, w: card.w, h: card.h, z_index: card.z_index, mode: card.mode, metadata: card.metadata }) })
}

async function restoreCardState(card: WorkspaceCard) {
  if (!workspace) return
  const existing = workspace.cards.find((c) => c.id === card.id)
  if (!existing) return
  Object.assign(existing, cloneCard(card))
  await patchCard(existing)
  selected = { type: 'card', id: existing.id }
}

async function removeCardLocalAndRemote(id: string) {
  if (!workspace) return
  await api(`/${encodeURIComponent(workspace.id)}/cards/${encodeURIComponent(id)}`, { method: 'DELETE' })
  workspace.cards = workspace.cards.filter((card) => card.id !== id)
  if (selected?.type === 'card' && selected.id === id) selected = null
}

async function recreateCard(card: WorkspaceCard) {
  if (!workspace) return
  const created = await postCard({ item_id: card.item_id, kind: card.kind, mode: card.mode, title: card.title, x: card.x, y: card.y, w: card.w, h: card.h, z_index: card.z_index, metadata: card.metadata })
  const restored = { ...created, item: card.item }
  workspace.cards.push(restored)
  selected = { type: 'card', id: restored.id }
}

async function deleteCard(id: string) {
  if (!workspace) return
  const before = workspace.cards.find((card) => card.id === id)
  await removeCardLocalAndRemote(id)
  if (before) pushUndo('delete node', async () => recreateCard(before))
  renderAll()
}

async function postShape(input: Omit<WorkspaceShape, 'id' | 'workspace_id'>): Promise<WorkspaceShape> {
  if (!workspace) throw new Error('workspace missing')
  const body = await api<{ shape: WorkspaceShape }>(`/${encodeURIComponent(workspace.id)}/shapes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  return body.shape
}

async function patchShape(shape: WorkspaceShape) {
  if (!workspace) return
  await api(`/${encodeURIComponent(workspace.id)}/shapes/${encodeURIComponent(shape.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ attrs: shape.attrs, z_index: shape.z_index }) })
}

async function restoreShapeState(shape: WorkspaceShape) {
  if (!workspace) return
  const existing = workspace.shapes.find((s) => s.id === shape.id)
  if (!existing) return
  Object.assign(existing, cloneShape(shape))
  await patchShape(existing)
  selected = { type: 'shape', id: existing.id }
}

async function removeShapeLocalAndRemote(id: string) {
  if (!workspace) return
  await api(`/${encodeURIComponent(workspace.id)}/shapes/${encodeURIComponent(id)}`, { method: 'DELETE' })
  workspace.shapes = workspace.shapes.filter((shape) => shape.id !== id)
  if (selected?.type === 'shape' && selected.id === id) selected = null
}

async function recreateShape(shape: WorkspaceShape) {
  if (!workspace) return
  const restored = await postShape({ kind: shape.kind, attrs: shape.attrs, z_index: shape.z_index })
  workspace.shapes.push(restored)
  selected = { type: 'shape', id: restored.id }
}

async function deleteShape(id: string) {
  if (!workspace) return
  const before = workspace.shapes.find((shape) => shape.id === id)
  await removeShapeLocalAndRemote(id)
  if (before) pushUndo('delete shape', async () => recreateShape(before))
  renderAll()
}

async function deleteSelection() {
  if (selected?.type === 'card') await deleteCard(selected.id)
  else if (selected?.type === 'shape') await deleteShape(selected.id)
}

async function copySelection() {
  if (!workspace || !selected) return
  let payload: WorkspaceClipboardPayload | null = null
  if (selected.type === 'card') {
    const card = workspace.cards.find((c) => c.id === selected.id)
    if (card) payload = { type: 'never-forget/workspace-card', card: cloneCard(card) }
  } else {
    const shape = workspace.shapes.find((s) => s.id === selected.id)
    if (shape) payload = { type: 'never-forget/workspace-shape', shape: cloneShape(shape) }
  }
  if (!payload) return
  await navigator.clipboard?.writeText(JSON.stringify(payload))
  toast(selected.type === 'card' ? 'copied node ✳' : 'copied shape ✳')
}

async function pasteWorkspacePayload(text: string) {
  if (!workspace) return
  const payload = JSON.parse(text) as WorkspaceClipboardPayload
  const p = insertPoint()
  if (payload.type === 'never-forget/workspace-card') {
    const source = payload.card
    if (!source?.kind || !source.title) return
    const card = await postCard({ item_id: source.item_id, kind: source.kind, mode: source.mode, title: source.title, x: p.x, y: p.y, w: source.w, h: source.h, z_index: ++zCounter, metadata: source.metadata })
    const pasted = { ...card, item: source.item }
    workspace.cards.push(pasted)
    pushUndo('paste node', async () => removeCardLocalAndRemote(pasted.id))
    selected = { type: 'card', id: pasted.id }
    renderAll()
    toast('pasted node ✳')
    return
  }
  if (payload.type === 'never-forget/workspace-shape') {
    if (!payload.shape?.kind || !payload.shape.attrs) return
    const box = shapeBox(payload.shape)
    const attrs = shiftedAttrs(payload.shape.attrs, p.x - box.x, p.y - box.y)
    const shape = await postShape({ kind: payload.shape.kind, attrs, z_index: ++zCounter })
    workspace.shapes.push(shape)
    pushUndo('paste shape', async () => removeShapeLocalAndRemote(shape.id))
    selected = { type: 'shape', id: shape.id }
    renderAll()
    toast('pasted shape ✳')
  }
}

function handleEscape(e: KeyboardEvent) {
  e.preventDefault()
  if (importPop.classList.contains('open')) { toggleImport(false); return }
  if (settingsEl.classList.contains('open')) { toggleSettings(false); return }
  const active = document.activeElement as HTMLElement | null
  if (active?.matches('[contenteditable="true"], input, textarea')) { active.blur(); return }
  if (selected || tool !== 'select') { selected = null; setTool('select'); renderAll(); return }
  history.back()
}

function renderSettings() {
  settingsRows.innerHTML = ''
  ;(Object.keys(DEFAULT_KEYMAP) as Tool[]).forEach((name) => {
    const row = document.createElement('div')
    row.className = 'row'
    row.innerHTML = `<span>${TOOL_LABELS[name]}</span><button class="keycap">${escapeHtml(keymap[name])}</button>`
    const cap = row.querySelector<HTMLButtonElement>('.keycap')!
    cap.addEventListener('click', () => listenForShortcut(name, cap))
    settingsRows.appendChild(row)
  })
}

function listenForShortcut(name: Tool, cap: HTMLButtonElement) {
  cap.classList.add('listening')
  cap.textContent = '…'
  const listen = (ev: KeyboardEvent) => {
    ev.preventDefault()
    ev.stopPropagation()
    if (ev.key.length === 1) {
      const key = ev.key.toLowerCase()
      const clash = hasShortcutClash(keymap, name, key)
      if (clash) toast(`( ${key} ) is taken by ${TOOL_LABELS[clash as Tool].toLowerCase()}`)
      else { keymap[name] = key; void saveSettings(); toast(`${TOOL_LABELS[name]} → ( ${key} )`) }
    }
    cap.classList.remove('listening')
    removeEventListener('keydown', listen, true)
    renderSettings()
    refreshKbdLabels()
  }
  addEventListener('keydown', listen, true)
}

function toggleSettings(force?: boolean) {
  const open = force ?? !settingsEl.classList.contains('open')
  settingsEl.classList.toggle('open', open)
  if (open) renderSettings()
}

async function createWorkspaceFromPrompt() {
  const name = prompt('workspace name', `workspace ${String(workspaces.length + 1).padStart(2, '0')}`)?.trim()
  if (!name) return
  const created = await createWorkspace(name)
  workspaces.unshift(created)
  renderWorkspaceSelect()
  await loadWorkspace(created.id)
  toast('workspace created ✳')
}

async function renameCurrentWorkspace() {
  if (!workspace) return
  const name = prompt('rename workspace', workspace.name)?.trim()
  if (!name) return
  const body = await api<{ workspace: WorkspaceSummary }>(`/${encodeURIComponent(workspace.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
  workspace.name = body.workspace.name
  workspaces = workspaces.map((ws) => ws.id === workspace?.id ? { ...ws, name: body.workspace.name } : ws)
  renderWorkspaceSelect()
  renderAll()
  toast('workspace renamed ✳')
}

async function deleteCurrentWorkspace() {
  if (!workspace) return
  if (!confirm(`Delete ${workspace.name}? Cards and shapes on this board will be removed.`)) return
  const id = workspace.id
  await api(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
  workspaces = workspaces.filter((ws) => ws.id !== id)
  if (!workspaces.length) workspaces = [await createWorkspace('workspace 01')]
  renderWorkspaceSelect()
  await loadWorkspace(workspaces[0].id)
  toast('workspace deleted')
}

function handleKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null
  const typing = Boolean(target?.matches('input, textarea, [contenteditable="true"]'))
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === keymap.import) { e.preventDefault(); toggleImport(true); return }
  if (e.key === 'Escape') { handleEscape(e); return }
  if (typing) return
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); void undoLast(); return }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && selected) { e.preventDefault(); void copySelection(); return }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); void deleteSelection(); return }
  if (e.key === '0') { fitContent(); return }
  if (e.key === '+' || e.key === '=') { zoomBy(1.2); return }
  if (e.key === '-' || e.key === '_') { zoomBy(1 / 1.2); return }
  const key = e.key.toLowerCase()
  for (const name of Object.keys(keymap) as Tool[]) if (keymap[name] === key && !e.metaKey && !e.ctrlKey) { setTool(name); return }
}

document.querySelectorAll<HTMLButtonElement>('.toolrail [data-tool]').forEach((btn) => btn.addEventListener('click', () => setTool(btn.dataset.tool as Tool)))
$('#import-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleImport() })
$('#cmd-hint').addEventListener('click', (e) => { e.stopPropagation(); toggleImport(true) })
$('#cmd-hint').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') toggleImport(true) })
importPop.addEventListener('click', (e) => e.stopPropagation())
importIn.addEventListener('input', () => renderImport(importIn.value.trim()))
$('#settings-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleSettings() })
$('#settings-x').addEventListener('click', () => toggleSettings(false))
settingsEl.addEventListener('click', (e) => e.stopPropagation())
$('#z-in').addEventListener('click', () => zoomBy(1.2))
$('#z-out').addEventListener('click', () => zoomBy(1 / 1.2))
$('#z-fit').addEventListener('click', fitContent)
$('#new-workspace').addEventListener('click', () => void createWorkspaceFromPrompt())
$('#rename-workspace').addEventListener('click', () => void renameCurrentWorkspace())
$('#delete-workspace').addEventListener('click', () => void deleteCurrentWorkspace())
workspaceSelect.addEventListener('change', () => void loadWorkspace(workspaceSelect.value))
viewport.addEventListener('pointerdown', viewportPointerDown)
viewport.addEventListener('pointermove', (e) => { if (shapeDraft) void sizeDraft(e); else viewportPointerMove(e) })
viewport.addEventListener('pointerup', () => { if (shapeDraft) void finishDraft(); else void viewportPointerUp() })
viewport.addEventListener('pointercancel', () => { shapeDraft = null; void viewportPointerUp() })
viewport.addEventListener('wheel', zoomAt, { passive: false })
addEventListener('keydown', handleKey)
addEventListener('paste', (e) => void pasteText(e as ClipboardEvent))
addEventListener('click', () => { toggleImport(false); toggleSettings(false) })
document.querySelector('.toolrail')?.addEventListener('click', (e) => e.stopPropagation())

loadWorkspaces().catch((e) => { $('#workspace-meta').textContent = workspaceLoadErrorMessage(e) })
