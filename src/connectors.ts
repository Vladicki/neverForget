// connectors.ts — sync existing saved content into Never Forget.
// Notes sources run a 3-tier sensitivity check before embedding:
//   - excluded : bank/card, api keys, passwords → never embedded (locked)
//   - review   : uncertain items → user unchecks what to keep out
//   - auto     : benign notes/names/links → embedded silently
import './style.css'
import { mountTheme } from './theme'

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T
mountTheme()

// ---------- connector catalog ----------
type Scan = { total: number; excluded: string[]; review: string[]; auto: number }
type Connector = {
  id: string
  name: string
  glyph: string
  desc: string
  status: 'off' | 'syncing' | 'on'
  synced?: number
  statusText?: string
  scan?: Scan // present → Notes source, runs sensitivity check
  // 'import' → no API exposes this source's saved content; user drops an export
  // file (Instagram/TikTok saved, Keep, Apple Notes). Default 'live'.
  mode?: 'live' | 'import'
}
type Category = { title: string; note?: string; items: Connector[] }

const CATS: Category[] = [
  {
    title: 'Pages',
    items: [
      { id: 'notion', name: 'Notion', glyph: '◱', desc: 'Import pages & databases', status: 'off' },
      { id: 'obsidian', name: 'Obsidian', glyph: '◆', desc: 'Sync a vault of markdown notes', status: 'off' },
    ],
  },
  {
    title: 'Boards',
    items: [{ id: 'pinterest', name: 'Pinterest', glyph: '⬡', desc: 'Pull in your galleries & pins', status: 'off' }],
  },
  {
    title: 'Social albums',
    items: [
      { id: 'instagram', name: 'Instagram', glyph: '◎', desc: 'Saved posts — import your data export', status: 'off', mode: 'import' },
      { id: 'tiktok', name: 'TikTok', glyph: '♪', desc: 'Bookmarks — import your data export', status: 'off', mode: 'import' },
    ],
  },
  {
    title: 'Video',
    items: [{ id: 'youtube', name: 'YouTube', glyph: '▶', desc: 'Playlists & saved videos', status: 'off' }],
  },
  {
    title: 'Notes',
    note: 'Scanned for private info before embedding — bank, card, keys & passwords stay out.',
    items: [
      {
        id: 'gkeep', name: 'Google Keep', glyph: '≡', desc: 'Personal notes — import a Takeout export', status: 'off', mode: 'import',
        scan: { total: 214, excluded: ['Visa •••• 4021 + CVV', 'wifi password "hunter2!"'], review: ['ex-landlord phone number', 'home address for delivery', 'passport expiry note'], auto: 209 },
      },
      {
        id: 'apple', name: 'Apple Notes', glyph: '≣', desc: 'iCloud notes — import an export', status: 'off', mode: 'import',
        scan: { total: 88, excluded: ['AWS_SECRET_ACCESS_KEY=…', 'bank login + PIN'], review: ['therapy session takeaways', 'salary negotiation numbers'], auto: 84 },
      },
      {
        id: 'telegram', name: 'Telegram · Saved', glyph: '➤', desc: 'Your personal saved-messages chat', status: 'off',
        scan: { total: 341, excluded: ['2FA backup codes', 'card number pasted for a friend'], review: ["friend's home address", 'draft message to boss'], auto: 337 },
      },
    ],
  },
]

const catsEl = $('#connector-cats')

function section(title: string, note: string, items: Connector[], extraClass = ''): HTMLElement {
  const sec = document.createElement('section')
  sec.className = 'conn-cat' + (extraClass ? ` ${extraClass}` : '')
  sec.innerHTML =
    `<div class="conn-cat-head"><h2>${title}</h2>${note ? `<span class="cat-note"><span class="g">✳</span>${note}</span>` : ''}</div>` +
    `<div class="conn-grid"></div>`
  const grid = sec.querySelector('.conn-grid')!
  items.forEach((c) => grid.appendChild(card(c)))
  return sec
}

function render() {
  catsEl.innerHTML = ''
  // synced connectors ride on top in their own row
  const synced = CATS.flatMap((c) => c.items).filter((c) => c.status === 'on')
  if (synced.length) {
    catsEl.appendChild(section('Synced', `${synced.length} connected · embedded into your memory`, synced, 'synced-row'))
  }
  // categories show only what isn't synced yet
  CATS.forEach((cat) => {
    const items = cat.items.filter((c) => c.status !== 'on')
    if (items.length) catsEl.appendChild(section(cat.title, cat.note || '', items))
  })
}

function card(c: Connector): HTMLElement {
  const el = document.createElement('div')
  el.className = 'connector-card' + (c.status === 'on' ? ' on' : '')
  const verb = c.mode === 'import' ? 'Import' : 'Connect'
  const btnLabel =
    c.status === 'on' ? `synced ✓${c.synced != null ? ` · ${c.synced}` : ''}`
    : c.status === 'syncing' ? (c.mode === 'import' ? 'importing…' : 'syncing…')
    : c.scan ? `${verb} ✳` : verb
  el.innerHTML =
    `<div class="cc-top"><span class="cc-glyph"><img src="/logos/${c.id}.svg" alt="" width="20" height="20"></span>` +
    `<div><b class="cc-name">${c.name}</b><span class="cc-desc">${c.desc}</span></div></div>` +
    `<button class="cbtn ${c.status === 'on' ? 'on' : c.scan ? 'signal' : 'ghost'}" ${c.status === 'syncing' ? 'disabled' : ''}>${btnLabel}</button>` +
    (c.statusText ? `<span class="cc-desc">${escapeHtml(c.statusText)}</span>` : '')
  el.querySelector('button')!.addEventListener('click', () => connect(c))
  return el
}

function connect(c: Connector) {
  if (c.status !== 'off') return
  if (c.scan) return openSensitivity(c)
  runSync(c)
}

async function inputFor(c: Connector): Promise<Record<string, unknown> | null> {
  if (c.id === 'obsidian') {
    const path = prompt('Server-local markdown file or folder path')?.trim()
    return path ? { path } : null
  }
  if (c.id === 'notion') {
    const token = prompt('Notion integration token')?.trim()
    return token ? { token } : null
  }
  if (c.id === 'youtube') {
    const url = prompt('YouTube video URL')?.trim()
    return url ? { url } : null
  }
  if (c.id === 'pinterest') {
    const token = prompt('Pinterest API token')?.trim()
    if (!token) return null
    const boardIds = prompt('Pinterest board IDs, comma-separated')?.split(',').map((x) => x.trim()).filter(Boolean) ?? []
    return boardIds.length ? { token, boardIds } : null
  }
  if (c.id === 'apple') {
    const text = prompt('Paste Apple Notes export text. Separate notes with ---')?.trim()
    return text ? { text } : null
  }
  if (c.mode === 'import' || c.id === 'telegram') return importJson(c.name)
  return {}
}

async function importJson(name: string): Promise<Record<string, unknown> | null> {
  const fileText = await pickTextFile('.json,application/json,text/plain')
  const raw = fileText ?? prompt(`Paste ${name} export JSON`)?.trim()
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null
  } catch {
    alert('Export must be valid JSON')
    return null
  }
}

function pickTextFile(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    let settled = false
    const finish = (text: string | null) => { if (!settled) { settled = true; resolve(text) } }
    input.addEventListener('cancel', () => finish(null))
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      finish(file ? await file.text() : null)
    })
    input.click()
  })
}

async function runSync(c: Connector) {
  const input = await inputFor(c)
  if (!input) return
  c.status = 'syncing'
  c.statusText = c.mode === 'import' ? 'importing…' : 'syncing…'
  render()
  try {
    const result = await postIngest(c.id, input, (message) => { c.statusText = message; render() })
    c.synced = result.items
    c.statusText = result.excludedChunks ? `${result.excludedChunks} private chunk${result.excludedChunks === 1 ? '' : 's'} kept out` : ''
    c.status = 'on'
  } catch (e) {
    c.status = 'off'
    c.statusText = (e as Error).message
  }
  render()
}

type Done = { items: number; chunks: number; excludedChunks: number }
async function postIngest(connector: string, input: Record<string, unknown>, onStatus: (message: string) => void): Promise<Done> {
  const res = await fetch('/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ connector, input }),
  })
  if (!res.ok || !res.body) throw new Error(`server ${res.status}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let done: Done | null = null
  for (;;) {
    const { done: finished, value } = await reader.read()
    if (finished) break
    buf += dec.decode(value, { stream: true })
    const frames = buf.split('\n\n')
    buf = frames.pop() ?? ''
    for (const f of frames) {
      const line = f.split('\n').find((l) => l.startsWith('data: '))
      if (!line) continue
      const ev = JSON.parse(line.slice(6))
      if (ev.type === 'status') onStatus(ev.message)
      if (ev.type === 'item') onStatus(`${ev.skipped ? 'skipped' : 'saved'} ${ev.title}`)
      if (ev.type === 'done') done = ev
      if (ev.type === 'error') throw new Error(ev.message)
    }
  }
  if (!done) throw new Error('ingest ended without completion')
  return done
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
}

// ---------- sensitivity check modal ----------
const modal = $('#sens-modal')
const sensBody = $('#sens-body')
let pending: Connector | null = null

function openSensitivity(c: Connector) {
  pending = c
  const s = c.scan!
  $('#sens-source').textContent = c.name
  sensBody.innerHTML =
    `<p class="sens-line">Scanned <b>${s.total}</b> notes. <b>${s.auto}</b> look safe and will be embedded.</p>` +
    `<div class="sens-group excluded"><div class="sens-g-head">🔒 never embedded — auto-excluded</div>` +
    s.excluded.map((x) => `<div class="sens-item locked"><span class="lk">✕</span>${x}</div>`).join('') +
    `</div>` +
    `<div class="sens-group review"><div class="sens-g-head">⚠ not sure — uncheck anything you'd rather keep out</div>` +
    s.review.map((x, i) => `<label class="sens-item"><input type="checkbox" data-i="${i}" checked> ${x}</label>`).join('') +
    `</div>`
  modal.classList.add('open')
  modal.setAttribute('aria-hidden', 'false')
}
function closeModal() { modal.classList.remove('open'); modal.setAttribute('aria-hidden', 'true'); pending = null }

$('#sens-cancel').addEventListener('click', closeModal)
modal.addEventListener('click', (e) => { if (e.target === modal) closeModal() })
$('#sens-approve').addEventListener('click', () => {
  if (!pending) return
  const c = pending
  closeModal()
  runSync(c)
})

render()

// ---------- quick-capture: paste notes → POST /v1/ingest (connector "notes") ----------
// Server splits the blob into ideas and runs the sensitivity check before embed.
function mountCapture() {
  const text = $<HTMLTextAreaElement>('#capture-text')
  const save = $<HTMLButtonElement>('#capture-save')
  const status = $<HTMLSpanElement>('#capture-status')
  if (!text || !save) return

  async function submit() {
    const body = text.value.trim()
    if (!body) { text.focus(); return }
    save.disabled = true
    status.textContent = 'saving…'
    try {
      const res = await fetch('/v1/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ connector: 'notes', input: { text: body } }),
      })
      if (!res.ok || !res.body) throw new Error(`server ${res.status}`)
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const frames = buf.split('\n\n')
        buf = frames.pop() ?? ''
        for (const f of frames) {
          const line = f.split('\n').find((l) => l.startsWith('data: '))
          if (!line) continue
          const ev = JSON.parse(line.slice(6))
          if (ev.type === 'status') status.textContent = ev.message
          else if (ev.type === 'done') {
            const bits = [`saved ${ev.items} idea${ev.items === 1 ? '' : 's'}`]
            if (ev.excludedChunks) bits.push(`${ev.excludedChunks} private bit${ev.excludedChunks === 1 ? '' : 's'} kept out`)
            status.textContent = `✳ ${bits.join(' · ')}`
            text.value = ''
          } else if (ev.type === 'error') throw new Error(ev.message)
        }
      }
    } catch (e) {
      status.textContent = `couldn't save: ${(e as Error).message}`
    } finally {
      save.disabled = false
    }
  }
  save.addEventListener('click', submit)
  // ⌘/Ctrl+Enter saves from within the textarea
  text.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit() }
  })
}
mountCapture()

// ⌘K + esc
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $<HTMLInputElement>('#q')?.focus() }
  if (e.key === 'Escape') { closeModal() }
})
