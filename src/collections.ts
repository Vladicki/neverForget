// collections.ts — Ideas navigation page (real DB collections + items).
import './style.css'
import { escapeHtml, visualAssetUrl, type UiAsset } from './workspace-utils'
import { mountTheme } from './theme'

type Collection = { id: string; name: string; blurb: string; created_at: string; count: number }
type Idea = {
  id: string
  title: string
  kind: string
  connector: string | null
  source_url: string | null
  created_at: string
  preview: string | null
  assets?: UiAsset[]
}

let collections: Collection[] = []
let ideas: Idea[] = []
let activeCollection: Collection | null = null

const KIND_GLYPH: Record<string, string> = { video: '▶', image: '◻', text: '≡', link: '⌘', markdown: '#', md: '#' }
const CONNECTOR_GLYPH: Record<string, string> = {
  youtube: '▶', instagram: '◎', tiktok: '♪', telegram: '➤', notion: '◱',
  obsidian: '◆', chrome: '⌘', pinterest: '⬡', notes: '✳',
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw)
    return ['http:', 'https:', 'obsidian:'].includes(u.protocol) ? raw : null
  } catch {
    return null
  }
}
mountTheme()

const indexView = $('#coll-index')
const detailView = $('#coll-detail')
const grid = $('#coll-grid')

function ideaTile(v: Idea): HTMLElement {
  const tile = document.createElement('div')
  tile.className = 'cv-tile'
  const connector = v.connector ?? 'manual'
  const href = v.source_url ? safeHref(v.source_url) : null
  const sourceLink = href
    ? `<a class="srclink" href="${esc(href)}" target="_blank" rel="noopener" title="Open source">⧉ source</a>`
    : ''
  const visual = visualAssetUrl(v.assets ?? [], v.kind === 'link' ? ['screenshot', 'thumbnail'] : ['thumbnail', 'original'])
  const preview = visual ? `<img class="idea-thumb" src="${escapeHtml(visual)}" alt="" />` : KIND_GLYPH[v.kind] ?? '✳'
  tile.innerHTML =
    `<div class="prev">${preview}` +
    `<span class="kindbadge"><span class="g">${CONNECTOR_GLYPH[connector] ?? '✳'}</span>${esc(connector)}</span>` +
    sourceLink +
    `<button class="tile-add" title="Add to collection">＋</button>` +
    `</div>` +
    `<div class="body"><b>${esc(v.title)}</b></div>`
  tile.title = v.preview ?? v.title
  tile.addEventListener('click', () => {
    location.href = `/item.html?id=${encodeURIComponent(v.id)}`
  })
  tile.querySelector('.srclink')?.addEventListener('click', (e) => e.stopPropagation())
  tile.querySelector('.tile-add')?.addEventListener('click', (e) => {
    e.stopPropagation()
    addToCollection(v)
  })
  return tile
}

function renderIdeas(target: HTMLElement, list: Idea[], emptyMsg: string) {
  target.innerHTML = ''
  if (list.length === 0) {
    target.innerHTML = `<p class="empty-state">${emptyMsg}</p>`
    return
  }
  list.forEach((v) => target.appendChild(ideaTile(v)))
}

function renderIndex() {
  $('#coll-total').textContent = String(collections.length)
  $('#raw-total').textContent = String(ideas.length)
  grid.innerHTML = ''
  collections.forEach((c) => {
    const card = document.createElement('button')
    card.className = 'coll-card'
    card.innerHTML =
      `<div class="prev">✳<span class="cnt">${c.count}</span></div>` +
      `<div class="body"><b>${esc(c.name)}</b><span class="when">${c.count} ideas</span></div>`
    card.addEventListener('click', () => showDetail(c))
    grid.appendChild(card)
  })
  const newCard = document.createElement('button')
  newCard.className = 'coll-card coll-new'
  newCard.innerHTML = `<div class="prev">＋</div><div class="body"><b>New collection</b></div>`
  newCard.addEventListener('click', createCollectionFlow)
  grid.appendChild(newCard)

  renderIdeas($('#raw-grid'), ideas, 'No ideas ingested yet. Add one from Connectors → Drop a note.')
}

async function showDetail(c: Collection) {
  activeCollection = c
  $('#detail-title').textContent = c.name
  $('#detail-when').textContent = c.blurb || 'ideas filed into this collection'
  const dg = $('#detail-grid')
  dg.innerHTML = '<p class="empty-state">Loading…</p>'
  indexView.hidden = true
  detailView.hidden = false
  scrollTo({ top: 0 })
  const items = await fetchItems(c.id)
  $('#detail-count').textContent = String(items.length)
  renderIdeas(dg, items, 'No ideas in this collection yet. Use ＋ on a raw idea to add one.')
}

async function createCollectionFlow() {
  const name = prompt('Collection name?')?.trim()
  if (!name) return
  const blurb = prompt('Short blurb (optional)?')?.trim() ?? ''
  try {
    const res = await fetch('/v1/collections', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, blurb }),
    })
    if (!res.ok) throw new Error(`create ${res.status}`)
    await loadCollections()
    renderIndex()
  } catch (e) {
    alert(`Could not create collection: ${(e as Error).message}`)
  }
}

async function addToCollection(v: Idea) {
  if (collections.length === 0) {
    alert('No collections yet. Create one first.')
    return
  }
  const menu = collections.map((c, i) => `${i + 1}. ${c.name}`).join('\n')
  const pick = prompt(`Add "${v.title}" to which collection?\n\n${menu}`)?.trim()
  if (!pick) return
  const idx = Number(pick) - 1
  const target = collections[idx]
  if (!target) {
    alert('Invalid choice.')
    return
  }
  try {
    const res = await fetch(`/v1/collections/${encodeURIComponent(target.id)}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemIds: [v.id] }),
    })
    if (!res.ok) throw new Error(`add ${res.status}`)
    await loadCollections()
    ideas = await fetchItems(undefined, true)
    renderIndex()
    if (!detailView.hidden && activeCollection?.id === target.id) showDetail(target)
  } catch (e) {
    alert(`Could not add: ${(e as Error).message}`)
  }
}

async function fetchItems(collectionId?: string, unfiled = false): Promise<Idea[]> {
  const url = collectionId
    ? `/v1/items?limit=100&collection=${encodeURIComponent(collectionId)}`
    : `/v1/items?limit=100${unfiled ? '&unfiled=true' : ''}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`items ${res.status}`)
  const body = (await res.json()) as { items?: Idea[] }
  return body.items ?? []
}

async function loadCollections() {
  const res = await fetch('/v1/collections')
  if (!res.ok) throw new Error(`collections ${res.status}`)
  const body = (await res.json()) as { collections?: Collection[] }
  collections = body.collections ?? []
}

async function loadAll() {
  try {
    ideas = await fetchItems(undefined, true)
  } catch (e) {
    ideas = []
    $('#raw-grid').innerHTML = `<p class="empty-state">Could not load ideas: ${(e as Error).message}</p>`
  }
  try {
    await loadCollections()
  } catch {
    collections = []
  }
  renderIndex()
}

async function fillByTag() {
  if (!activeCollection) return
  const tag = $<HTMLInputElement>('#fill-tag').value.trim()
  if (!tag) return
  const btn = $<HTMLButtonElement>('#fill-btn')
  btn.disabled = true
  const prev = btn.textContent
  btn.textContent = 'filling…'
  try {
    const res = await fetch(`/v1/collections/${encodeURIComponent(activeCollection.id)}/assign-by-tag`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tag }),
    })
    if (!res.ok) throw new Error(`assign ${res.status}`)
    const body = (await res.json()) as { added?: number }
    await loadCollections()
    ideas = await fetchItems(undefined, true)
    await showDetail(activeCollection)
    btn.textContent = `added ${body.added ?? 0}`
  } catch (e) {
    alert(`Could not fill by tag: ${(e as Error).message}`)
    btn.textContent = prev
  } finally {
    btn.disabled = false
    setTimeout(() => { btn.textContent = prev }, 1500)
  }
}

$<HTMLButtonElement>('#fill-btn').addEventListener('click', fillByTag)
$<HTMLInputElement>('#fill-tag').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fillByTag()
})

$<HTMLAnchorElement>('#coll-back').addEventListener('click', (e) => {
  e.preventDefault()
  detailView.hidden = true
  indexView.hidden = false
})

loadAll()

addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    $<HTMLInputElement>('#q').focus()
  }
})
