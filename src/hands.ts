// hands.ts
// Procedural Creation-of-Adam silhouettes drawn on canvas.
// Used as fallback when public/hand-left.png / hand-right.png are absent.
// White ink on transparent; fingertips fade via gradient so the ASCII pass
// dissolves them into dots (memory-decay language from the design system).

type Ctx = CanvasRenderingContext2D

function capsule(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, r1: number, r2 = r1) {
  const a = Math.atan2(y2 - y1, x2 - x1)
  const p = a + Math.PI / 2
  ctx.beginPath()
  ctx.arc(x1, y1, r1, p, p + Math.PI)
  ctx.lineTo(x2 + r2 * Math.cos(p + Math.PI), y2 + r2 * Math.sin(p + Math.PI))
  ctx.arc(x2, y2, r2, p + Math.PI, p)
  ctx.closePath()
  ctx.fill()
}

function blob(ctx: Ctx, x: number, y: number, rx: number, ry: number, rot = 0) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2)
  ctx.fill()
}

function fadeTip(ctx: Ctx, x: number, y: number, toX: number, toY: number, r: number) {
  // erase the tip with a gradient so it decays into dither
  const g = ctx.createLinearGradient(x, y, toX, toY)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(1, 'rgba(0,0,0,1)')
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.ellipse(toX, toY, r * 3.2, r * 2.2, Math.atan2(toY - y, toX - x), 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')!
  ctx.fillStyle = '#fff'
  return [cv, ctx]
}

// Adam's hand: enters from the left, wrist high, hand drooping,
// index extended toward the right, remaining fingers curled under.
export function drawAdamHand(): HTMLCanvasElement {
  const [cv, ctx] = makeCanvas(640, 360)

  capsule(ctx, -40, 90, 250, 150, 78, 58) // forearm
  blob(ctx, 300, 175, 85, 62, 0.35) // palm
  capsule(ctx, 355, 150, 560, 185, 26, 12) // index, extended
  capsule(ctx, 360, 195, 470, 235, 22, 12) // middle, drooping
  capsule(ctx, 345, 215, 425, 265, 20, 11) // ring, curled
  capsule(ctx, 325, 230, 380, 280, 17, 10) // pinky, curled
  capsule(ctx, 300, 120, 380, 120, 24, 13) // thumb

  fadeTip(ctx, 460, 175, 585, 190, 16) // index tip dissolves toward the gap
  fadeTip(ctx, 430, 220, 485, 240, 12)
  return cv
}

// The reaching hand: enters from the right, arm straight,
// index driven toward the left, thumb low, fingers gathered.
export function drawGodHand(): HTMLCanvasElement {
  const [cv, ctx] = makeCanvas(640, 360)

  capsule(ctx, 680, 130, 400, 165, 82, 60) // forearm
  blob(ctx, 350, 180, 82, 58, -0.25) // back of hand
  capsule(ctx, 290, 165, 75, 175, 24, 11) // index, extended hard
  capsule(ctx, 295, 200, 175, 215, 20, 11) // middle, tucked
  capsule(ctx, 305, 225, 205, 245, 18, 10) // ring
  capsule(ctx, 320, 245, 240, 268, 15, 9) // pinky
  capsule(ctx, 395, 235, 305, 265, 24, 14) // thumb, low

  fadeTip(ctx, 200, 172, 88, 176, 15) // index tip dissolves toward the gap
  fadeTip(ctx, 230, 212, 180, 218, 10)
  return cv
}

// Optional image override: drop hand-left.png / hand-right.png into public/.
export async function loadHand(side: 'left' | 'right'): Promise<CanvasImageSource> {
  const url = `/hand-${side}.webp`
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } catch {
    return side === 'left' ? drawAdamHand() : drawGodHand()
  }
}
