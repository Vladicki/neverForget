// main.ts
import './style.css'
import { mountField } from './field'

const THEMES = ['klein', 'archive', 'coordinate'] as const

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

const field = mountField()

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
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      q.focus()
      q.select()
    }
  })
  document.querySelectorAll<HTMLButtonElement>('.tag').forEach((t) =>
    t.addEventListener('click', () => {
      q.value = t.textContent!.trim()
      q.focus()
    })
  )
}

mountTheme()
mountSearch()
