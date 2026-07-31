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

type HarnessTurn = {
  trace: HTMLElement
  answer: HTMLElement
  memory: HTMLElement
  web: HTMLElement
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
    <div class="harness-thread" aria-live="polite"></div>
    <form class="harness-compose">
      <textarea rows="2" placeholder="Continue chatting…"></textarea>
      <button type="submit">Send</button>
    </form>
    <button class="selection-save" type="button" hidden>Save selection</button>
  `
  document.body.appendChild(panel)

  const closeBtn = panel.querySelector<HTMLButtonElement>('.harness-close')!
  const threadEl = panel.querySelector<HTMLElement>('.harness-thread')!
  const form = panel.querySelector<HTMLFormElement>('.harness-compose')!
  const input = form.querySelector<HTMLTextAreaElement>('textarea')!
  const saveSelectionBtn = panel.querySelector<HTMLButtonElement>('.selection-save')!
  let abort: AbortController | null = null
  let selectedText = ''
  let selectedSourceUrl: string | null = null
  let selectedTitle = ''
  const turns: { role: 'user' | 'assistant'; text: string }[] = []

  closeBtn.addEventListener('click', () => close())
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const query = input.value.trim()
    if (!query) return
    input.value = ''
    send(query)
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      form.requestSubmit()
    }
  })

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
    panel.hidden = false
    panel.classList.add('open')
    input.focus()
    send(query)
  }

  async function send(query: string) {
    abort?.abort()
    abort = new AbortController()
    const turn = createTurn(query)
    turns.push({ role: 'user', text: query })
    appendTrace(turn.trace, 'starting')
    scrollToLatest()

    try {
      const res = await fetch('/v1/harness/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: buildHarnessQuery(query), surface: 'search-chat' }),
        signal: abort.signal,
      })
      if (!res.ok || !res.body) throw new Error(`harness ${res.status}`)
      await readSse(res.body, (event) => handleEvent(event, turn))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') appendTrace(turn.trace, `error · ${(e as Error).message}`)
    } finally {
      input.focus()
    }
  }

  function close() {
    abort?.abort()
    panel.classList.remove('open')
    panel.hidden = true
  }

  function handleEvent(event: HarnessEvent, turn: HarnessTurn) {
    if (event.type === 'status') appendTrace(turn.trace, event.text)
    if (event.type === 'step') appendTrace(turn.trace, event.instrument)
    if (event.type === 'tool_result') renderToolResult(event, turn)
    if (event.type === 'answer') {
      turn.answer.textContent = event.answer
      turns.push({ role: 'assistant', text: event.answer })
    }
    if (event.type === 'done') appendTrace(turn.trace, `done · ${event.ms}ms · ${event.model}`)
    if (event.type === 'error') appendTrace(turn.trace, `error · ${event.message}`)
    scrollToLatest()
  }

  function appendTrace(traceEl: HTMLElement, text: string) {
    const row = document.createElement('div')
    row.className = 'trace-row'
    row.textContent = text
    traceEl.appendChild(row)
  }

  function renderToolResult(event: Extract<HarnessEvent, { type: 'tool_result' }>, turn: HarnessTurn) {
    const response = (event.response ?? {}) as Record<string, unknown>
    if (!event.ok) appendTrace(turn.trace, `${event.instrument} failed${response.error ? ` · ${String(response.error)}` : ''}`)
    const results = Array.isArray((response as any).results) ? (response as any).results : []
    if (event.instrument === 'read_memory') results.forEach((r) => renderMemoryCard(r as MemoryResult, turn.memory))
    if (event.instrument === 'web_search') results.forEach((r) => renderWebCard(r as WebResult, turn.web))
  }

  function renderMemoryCard(result: MemoryResult, memoryEl: HTMLElement) {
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

  function renderWebCard(result: WebResult, webEl: HTMLElement) {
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

  function createTurn(query: string): HarnessTurn {
    const turn = document.createElement('article')
    turn.className = 'harness-turn'
    turn.innerHTML = `
      <div class="harness-message user"></div>
      <div class="harness-trace"></div>
      <div class="harness-message assistant"></div>
      <div class="harness-section" data-section="memory"><h2>saved memory</h2><div class="harness-memory"></div></div>
      <div class="harness-section" data-section="web"><h2>web</h2><div class="harness-web"></div></div>
    `
    turn.querySelector<HTMLElement>('.user')!.textContent = query
    threadEl.appendChild(turn)
    return {
      trace: turn.querySelector<HTMLElement>('.harness-trace')!,
      answer: turn.querySelector<HTMLElement>('.assistant')!,
      memory: turn.querySelector<HTMLElement>('.harness-memory')!,
      web: turn.querySelector<HTMLElement>('.harness-web')!,
    }
  }

  function buildHarnessQuery(query: string): string {
    const context = turns
      .slice(-8, -1)
      .map((turn) => `${turn.role}: ${turn.text}`)
      .join('\n')
    return context ? `Conversation so far:\n${context}\n\nCurrent user message: ${query}` : query
  }

  function scrollToLatest() {
    panel.scrollTop = panel.scrollHeight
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
