// field.ts
// Background character field as vector-crisp DOM text (canvas rasterizes and
// blurs under fractional display scaling). Two overlaid monospace <pre> layers
// on the same grid: a dim static '·' field, and the Creation-of-Adam hands
// composited in as bright ramp chars (design system v1.0).
//
// Ambient motion: each hand pivots at its inner (center-side) point; the outer
// forearm swings up/down via a two-sine sum (organic, non-linear), mirrored
// left/right. Disabled under prefers-reduced-motion.

import { renderAscii } from './ascii'
import { loadHand } from './hands'

const PITCH = 15 // px between characters, square grid
const FS = 13 // font-size px
const RAMP = ' .:-=+*#%@'
const DOT_ALPHA: Record<string, number> = { klein: 0.3, archive: 0.16, coordinate: 0.2 }
const AMP = 0.14 // rotation amplitude, rad (~8°)
const PAD = 1.4 // rotation canvas padding so the swinging forearm isn't clipped
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)')

type Hand = { img: HTMLCanvasElement; side: 'left' | 'right' }

function srcDims(s: CanvasImageSource): [number, number] {
  return s instanceof HTMLImageElement ? [s.naturalWidth, s.naturalHeight] : [(s as HTMLCanvasElement).width, (s as HTMLCanvasElement).height]
}

// downscale once at load so per-frame rotation/re-ASCII stays cheap
function prep(img: CanvasImageSource): HTMLCanvasElement {
  const [sw, sh] = srcDims(img)
  const scale = Math.min(1, 400 / sw)
  const cv = document.createElement('canvas')
  cv.width = Math.round(sw * scale)
  cv.height = Math.round(sh * scale)
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height)
  return cv
}

export function mountField() {
  const make = (cls: string) => {
    const pre = document.createElement('pre')
    pre.className = `field ${cls}`
    pre.setAttribute('aria-hidden', 'true')
    document.body.prepend(pre)
    return pre
  }
  const handsPre = make('field-hands') // under dots
  const dotsPre = make('field-dots')

  const meas = document.createElement('canvas').getContext('2d')!
  meas.font = `${FS}px "JetBrains Mono", ui-monospace, monospace`
  const charW = meas.measureText('M').width || FS * 0.6
  for (const pre of [handsPre, dotsPre]) {
    pre.style.font = `${FS}px/${PITCH}px "JetBrains Mono", ui-monospace, monospace`
    pre.style.letterSpacing = `${PITCH - charW}px`
  }

  let hands: Hand[] = []
  let W = 0, H = 0, cols = 0, rows = 0, gap = 0, boxW = 0, centerY = 0

  function layout() {
    W = innerWidth
    H = innerHeight
    cols = Math.ceil(W / PITCH) + 1
    rows = Math.ceil(H / PITCH) + 1
    const ellipseW = Math.min(760, W * 0.92) // matches .field-lines svg width
    gap = ellipseW / 2 // fingertips land at the ellipse edge
    boxW = Math.max(120, W / 2 - gap + 140) // +bleed → forearms run off-screen
    centerY = H * 0.52

    dotsPre.textContent = (`${'·'.repeat(cols)}\n`).repeat(rows)
    const theme = document.documentElement.getAttribute('data-theme') || 'klein'
    dotsPre.style.opacity = String(DOT_ALPHA[theme] ?? 0.15)
  }

  // rotate a hand around its inner pivot; return the ASCII block plus where the
  // pivot lands inside it (grid units), so the pivot can be pinned on screen
  function rotatedBlock(img: HTMLCanvasElement, side: 'left' | 'right', angle: number) {
    const sw = img.width
    const sh = img.height
    const cw = sw * PAD
    const ch = sh * PAD
    const ox = (cw - sw) / 2
    const oy = (ch - sh) / 2
    const pcx = ox + (side === 'left' ? 0.9 : 0.1) * sw // inner (center-side) edge
    const pcy = oy + 0.5 * sh

    const cv = document.createElement('canvas')
    cv.width = cw
    cv.height = ch
    const c = cv.getContext('2d')!
    c.translate(pcx, pcy)
    c.rotate(angle)
    c.translate(-pcx, -pcy)
    c.drawImage(img, ox, oy)

    const nCols = Math.max(8, Math.round((PAD * boxW) / PITCH))
    const block = renderAscii(cv, { cols: nCols, cellAspect: 1, ramp: RAMP, dither: 0.12, gamma: 1.15 })
      .split('\n')
      .filter(Boolean)
    return { block, gx: (pcx / cw) * nCols, gy: (pcy / ch) * block.length }
  }

  function drawHands(tSec: number) {
    const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill(' '))
    for (const { img, side } of hands) {
      const s = side === 'left' ? 1 : -1
      const ph = side === 'left' ? 0 : 2.3 // phase offset → hands drift out of sync
      const amp = side === 'right' ? AMP * 0.6 : AMP * 0.85 // right swings shallower, left slightly reduced
      const bias = side === 'right' ? -0.12 : 0 // static tilt → right forearm rides higher
      // two-sine sum → organic, non-repeating-feeling swing
      const angle = bias + s * (amp * Math.sin(tSec * 0.4 + ph) + amp * 0.45 * Math.sin(tSec * 0.664 + 1.3 + ph))
      const cy = centerY + (side === 'right' ? H * 0.05 + PITCH : 0)
      // right webp's fingertip sits further in → nudge it outward off the ellipse
      const innerX = side === 'left' ? W / 2 - gap : W / 2 + gap + 60

      const { block, gx, gy } = rotatedBlock(img, side, angle)
      const startCol = Math.round(innerX / PITCH - gx)
      const startRow = Math.round(cy / PITCH - gy)

      for (let r = 0; r < block.length; r++) {
        const gr = startRow + r
        if (gr < 0 || gr >= rows) continue
        const line = block[r]
        for (let cc = 0; cc < line.length; cc++) {
          const ch = line[cc]
          const gc = startCol + cc
          if (ch !== ' ' && gc >= 0 && gc < cols) grid[gr][gc] = ch
        }
      }
    }
    handsPre.textContent = grid.map((row) => row.join('')).join('\n')
  }

  let raf = 0
  let start = performance.now()
  let last = 0
  function frame(now: number) {
    raf = requestAnimationFrame(frame)
    if (now - last < 40) return // ~25fps is plenty for slow ambient motion
    last = now
    drawHands((now - start) / 1000)
  }

  function run() {
    layout()
    cancelAnimationFrame(raf)
    if (REDUCE.matches || hands.length === 0) {
      if (hands.length) drawHands(0)
      return
    }
    start = performance.now()
    raf = requestAnimationFrame(frame)
  }

  Promise.all([loadHand('left'), loadHand('right')]).then(([l, r]) => {
    hands = [
      { img: prep(l), side: 'left' },
      { img: prep(r), side: 'right' },
    ]
    run()
  })

  layout() // dots up immediately
  let t = 0
  addEventListener('resize', () => {
    clearTimeout(t)
    t = setTimeout(run, 120)
  })

  return { redraw: run }
}
