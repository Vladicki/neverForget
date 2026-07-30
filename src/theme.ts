// Shared compact theme switcher (persisted app-wide via nf-theme).
// Extracted from the duplicated copies in collections.ts / connectors.ts.
// Expects the topbar markup: #theme-btn, #theme-menu, #theme-dot, #theme-name.
type Theme = { id: string; bg: string; ink: string }
const THEME_DEFS: Theme[] = [
  { id: 'klein', bg: '#1400C8', ink: '#EFEBD8' },
  { id: 'archive', bg: '#0B0B0A', ink: '#E8E4D8' },
  { id: 'coordinate', bg: '#E9F0F2', ink: '#101418' },
]

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T | null

export function mountTheme(onChange?: () => void) {
  const btn = $<HTMLButtonElement>('#theme-btn')
  const menu = $('#theme-menu')
  const dot = $('#theme-dot')
  const name = $('#theme-name')
  if (!btn || !menu || !dot || !name) return

  const current = () => document.documentElement.getAttribute('data-theme')
  const dotStyle = (t: Theme) => `linear-gradient(135deg, ${t.bg} 50%, ${t.ink} 50%)`

  function renderMenu() {
    menu!.innerHTML = ''
    THEME_DEFS.forEach((t) => {
      const on = t.id === current()
      const b = document.createElement('button')
      b.className = 'theme-card' + (on ? ' on' : '')
      b.setAttribute('role', 'menuitemradio')
      b.setAttribute('aria-checked', String(on))
      b.innerHTML =
        `<span class="prev" style="background-color:${t.bg}; color:${t.ink}">` +
        `<span>Aa</span><span class="mini-glyph">✳</span></span>` +
        `<span class="label"><span>( ${t.id} )</span>${on ? '<span class="check">✳ active</span>' : ''}</span>`
      b.addEventListener('click', () => { apply(t.id); close() })
      menu!.appendChild(b)
    })
  }
  function apply(id: string) {
    document.documentElement.setAttribute('data-theme', id)
    localStorage.setItem('nf-theme', id)
    const t = THEME_DEFS.find((x) => x.id === id)!
    dot!.style.background = dotStyle(t)
    name!.textContent = id
    renderMenu()
    onChange?.()
  }
  const close = () => { menu!.classList.remove('open'); btn!.setAttribute('aria-expanded', 'false') }

  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    const open = menu!.classList.toggle('open')
    btn!.setAttribute('aria-expanded', String(open))
    if (open) renderMenu()
  })
  menu.addEventListener('click', (e) => e.stopPropagation())
  addEventListener('click', () => close())
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close() })

  apply(localStorage.getItem('nf-theme') || 'klein')
}
