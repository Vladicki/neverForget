// main.ts
import './style.css'
import { mountField } from './field'

const THEMES = ['klein', 'archive', 'coordinate'] as const

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

const field = mountField()

type HarnessEvent =
  | { type: 'status'; text: string }
  | { type: 'step'; instrument: string; args: Record<string, unknown> }
  | { type: 'tool_result'; instrument: string; ok: boolean; resultIds: string[]; response: Record<string, unknown> }
  | { type: 'answer'; answer: string; cited: string[]; invalid: string[] }
  | { type: 'done'; ms: number; steps: number; model: string }
  | { type: 'error'; message: string }

type MemoryResult = {
  chunk_id: string
  item_id: string
  title: string
  connector: string | null
  kind: string
  text: string
  deeplink?: string | null
  source_url?: string | null
}

type WebResult = {
  title: string
  url: string
  snippet?: string | null
  markdown?: string
  provider?: string
}

function mountTheme() {
  const buttons = document.querySelectorAll<HTMLButtonElement>('.themebar button')
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      const theme = b.dataset.set!
      if (!THEMES.includes(theme as (typeof THEMES)[number])) return
      document.documentElement.setAttribute('data-theme', theme)
      localStorage.setItem('nf-theme', theme)
      buttons.forEach((x) => x.classList.toggle('active', x === b))
      field.redraw()
    })
  )
  const saved = localStorage.getItem('nf-theme')
  if (saved && THEMES.includes(saved as (typeof THEMES)[number])) {
    document.documentElement.setAttribute('data-theme', saved)
    buttons.forEach((x) => x.classList.toggle('active', x.dataset.set === saved))
  }
}

function mountSearch() {
  const q = $<HTMLInputElement>('#q')
  const chat = createHarnessChat()

  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      q.focus()
      q.select()
    }
    if (e.key === 'Escape') chat.close()
  })

  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    const query = q.value.trim()
    if (!query) return
    e.preventDefault()
    chat.open(query)
  })

  document.querySelectorAll<HTMLButtonElement>('.tag').forEach((t) =>
    t.addEventListener('click', () => {
      q.value = t.textContent!.trim()
      q.focus()
    })
  )
}

function createHarnessChat() {
  const panel = document.createElement('section')
  panel.className = 'harness-chat'
  panel.hidden = true
  panel.innerHTML = `
    <div class="harness-head">
      <div><span class="glyph">✳</span> ask memory</div>
      <button class="harness-close" type="button" aria-label="Close chat">×</button>
    </div>
    <div class="harness-query"></div>
    <div class="harness-trace" aria-live="polite"></div>
    <div class="harness-answer"></div>
    <div class="harness-section" data-section="memory"><h2>saved memory</h2><div class="harness-memory"></div></div>
    <div class="harness-section" data-section="web"><h2>web</h2><div class="harness-web"></div></div>
    <button class="selection-save" type="button" hidden>Save selection</button>
  `
  document.body.appendChild(panel)

  const closeBtn = panel.querySelector<HTMLButtonElement>('.harness-close')!
  const queryEl = panel.querySelector<HTMLElement>('.harness-query')!
  const traceEl = panel.querySelector<HTMLElement>('.harness-trace')!
  const answerEl = panel.querySelector<HTMLElement>('.harness-answer')!
  const memoryEl = panel.querySelector<HTMLElement>('.harness-memory')!
  const webEl = panel.querySelector<HTMLElement>('.harness-web')!
  const saveSelectionBtn = panel.querySelector<HTMLButtonElement>('.selection-save')!
  let abort: AbortController | null = null
  let selectedText = ''
  let selectedSourceUrl: string | null = null
  let selectedTitle = ''

  closeBtn.addEventListener('click', () => close())

  panel.addEventListener('mouseup', () => {
    const selection = getSelection()
    const text = selection?.toString().trim() ?? ''
    if (!text || !selection || !panel.contains(selection.anchorNode)) {
      saveSelectionBtn.hidden = true
      return
    }
    const element = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement
    const card = element?.closest<HTMLElement>('[data-source-url]')
    selectedText = text
    selectedSourceUrl = card?.dataset.sourceUrl ?? null
    selectedTitle = card?.dataset.title ?? 'Saved selection'
    saveSelectionBtn.hidden = false
  })

  saveSelectionBtn.addEventListener('click', async () => {
    if (!selectedText) return
    saveSelectionBtn.textContent = 'Saving…'
    const res = await fetch('/v1/harness/save-selection', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: selectedTitle, text: selectedText, source_url: selectedSourceUrl }),
    })
    const data = await res.json().catch(() => ({}))
    saveSelectionBtn.textContent = res.ok ? 'Saved' : String(data.error ?? 'Save failed')
    setTimeout(() => {
      saveSelectionBtn.hidden = true
      saveSelectionBtn.textContent = 'Save selection'
    }, 1600)
  })

  async function open(query: string) {
    abort?.abort()
    abort = new AbortController()
    panel.hidden = false
    panel.classList.add('open')
    queryEl.textContent = query
    traceEl.innerHTML = ''
    answerEl.innerHTML = ''
    memoryEl.innerHTML = ''
    webEl.innerHTML = ''
    appendTrace('starting')

    try {
      const res = await fetch('/v1/harness/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, surface: 'search-chat' }),
        signal: abort.signal,
      })
      if (!res.ok || !res.body) throw new Error(`harness ${res.status}`)
      await readSse(res.body, handleEvent)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') appendTrace(`error · ${(e as Error).message}`)
    }
  }

  function close() {
    abort?.abort()
    panel.classList.remove('open')
    panel.hidden = true
  }

  function handleEvent(event: HarnessEvent) {
    if (event.type === 'status') appendTrace(event.text)
    if (event.type === 'step') appendTrace(event.instrument)
    if (event.type === 'tool_result') renderToolResult(event)
    if (event.type === 'answer') answerEl.textContent = event.answer
    if (event.type === 'done') appendTrace(`done · ${event.ms}ms · ${event.model}`)
    if (event.type === 'error') appendTrace(`error · ${event.message}`)
  }

  function appendTrace(text: string) {
    const row = document.createElement('div')
    row.className = 'trace-row'
    row.textContent = text
    traceEl.appendChild(row)
  }

  function renderToolResult(event: Extract<HarnessEvent, { type: 'tool_result' }>) {
    if (!event.ok) appendTrace(`${event.instrument} failed`)
    const results = Array.isArray((event.response as any).results) ? (event.response as any).results : []
    if (event.instrument === 'read_memory') results.forEach((r) => renderMemoryCard(r as MemoryResult))
    if (event.instrument === 'web_search') results.forEach((r) => renderWebCard(r as WebResult))
  }

  function renderMemoryCard(result: MemoryResult) {
    if (memoryEl.querySelector(`[data-chunk-id="${cssEscape(result.chunk_id)}"]`)) return
    const card = document.createElement('article')
    card.className = 'result-card memory-card'
    card.dataset.chunkId = result.chunk_id
    card.dataset.title = result.title
    card.innerHTML = `
      <div class="card-kicker">${escapeHtml(result.connector ?? result.kind)} · ${escapeHtml(result.chunk_id.slice(0, 8))}</div>
      <h3>${escapeHtml(result.title)}</h3>
      <p>${escapeHtml(result.text)}</p>
    `
    memoryEl.appendChild(card)
  }

  function renderWebCard(result: WebResult) {
    if (!result.url || webEl.querySelector(`[data-source-url="${cssEscape(result.url)}"]`)) return
    const card = document.createElement('article')
    card.className = 'result-card web-card'
    card.dataset.sourceUrl = result.url
    card.dataset.title = result.title || result.url
    card.innerHTML = `
      <div class="card-kicker">${escapeHtml(result.provider ?? 'web')}</div>
      <h3>${escapeHtml(result.title || result.url)}</h3>
      <p>${escapeHtml(result.snippet || result.markdown?.slice(0, 280) || '')}</p>
      <div class="card-actions">
        <a href="${escapeAttr(result.url)}" target="_blank" rel="noopener noreferrer">Open</a>
        <button type="button">Import</button>
      </div>
    `
    card.querySelector('button')!.addEventListener('click', () => importWebResult(result, card))
    webEl.appendChild(card)
  }

  async function importWebResult(result: WebResult, card: HTMLElement) {
    const button = card.querySelector<HTMLButtonElement>('button')!
    button.disabled = true
    button.textContent = 'Importing…'
    const res = await fetch('/v1/harness/import-web', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: result.url, title: result.title, snippet: result.snippet }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      button.textContent = data.skipped ? 'Already imported' : 'Imported'
      card.classList.add('imported')
    } else {
      button.disabled = false
      button.textContent = String(data.error ?? 'Import failed')
    }
  }

  return { open, close }
}

async function readSse(stream: ReadableStream<Uint8Array>, onEvent: (event: HarnessEvent) => void) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const line = part.split('\n').find((x) => x.startsWith('data: '))
      if (!line) continue
      onEvent(JSON.parse(line.slice(6)))
    }
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, '&#39;')
}

function cssEscape(value: string): string {
  return CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&')
}

mountTheme()
mountSearch()
