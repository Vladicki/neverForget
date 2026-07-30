// ascii.ts
// CanvasImageSource -> ASCII string. Ordered Bayer dithering for the riso/1-bit look.

export interface AsciiOptions {
  cols: number
  // character cell aspect (height/width) in the target font; JetBrains Mono ~ 2.0 at lh 1.15
  cellAspect?: number
  // density ramp, dark -> light coverage of INK (we render ink chars on bg)
  ramp?: string
  // ordered dithering strength, 0..1
  dither?: number
  gamma?: number
  // treat luminance ABOVE threshold as ink (white-on-black sources) or below (dark-on-light)
  invert?: boolean
}

// 8x8 Bayer matrix, normalized to -0.5..0.5
const BAYER8 = (() => {
  const m4 = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ]
  const m: number[][] = Array.from({ length: 8 }, () => Array(8).fill(0))
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      m[y][x] = (4 * m4[y % 4][x % 4] + m4[(y >> 2) * 2 + (x >> 2)][0]) / 64 - 0.5
  return m
})()

export function renderAscii(source: CanvasImageSource, opts: AsciiOptions): string {
  const {
    cols,
    cellAspect = 2.0,
    ramp = ' .:*#',
    dither = 0.35,
    gamma = 1.0,
    invert = false,
  } = opts

  const srcW =
    source instanceof HTMLImageElement ? source.naturalWidth : (source as HTMLCanvasElement).width
  const srcH =
    source instanceof HTMLImageElement ? source.naturalHeight : (source as HTMLCanvasElement).height

  const rows = Math.max(1, Math.round((srcH / srcW) * (cols / cellAspect)))

  const cv = document.createElement('canvas')
  cv.width = cols
  cv.height = rows
  const ctx = cv.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.clearRect(0, 0, cols, rows)
  ctx.drawImage(source, 0, 0, cols, rows)

  const { data } = ctx.getImageData(0, 0, cols, rows)
  const steps = ramp.length
  let out = ''

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4
      const a = data[i + 3] / 255
      // rec. 601 luma, premultiplied by alpha so transparent = background
      let lum = ((0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255) * a
      if (invert) lum = a === 0 ? 0 : a - lum
      lum = Math.pow(lum, 1 / gamma)
      const v = lum + BAYER8[y % 8][x % 8] * dither
      const idx = Math.min(steps - 1, Math.max(0, Math.floor(v * steps)))
      out += ramp[idx]
    }
    out += '\n'
  }
  return out
}
