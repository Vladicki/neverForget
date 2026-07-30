# Never Forget — search space

The initial search screen: an ASCII-rendered Creation of Adam with the command bar in the gap between the fingertips. Vanilla TypeScript + Vite, Bun as the runtime. No framework — state is one `data-theme` attribute and one input, so a framework would be pure overhead. If this grows into the full app (result lists, inspector panel, graph view), Preact or Solid slot in without touching the ASCII pipeline.

## Run

```sh
bun install
bun run dev        # http://localhost:5173
bun run build
bun run preview
```

## How the ASCII render works

`src/ascii.ts` is the whole pipeline: draw any `CanvasImageSource` onto a tiny offscreen canvas (one pixel per character cell), sample alpha-premultiplied luminance, push it through an 8x8 Bayer ordered-dither matrix, and map to the density ramp `' .:*#'`. Ordered dithering (not Floyd–Steinberg) is deliberate — it produces the regular halftone pattern of the riso/engraving references instead of organic noise.

The hands re-render on resize: column count scales with the free space beside the search column, so the stipple density stays constant instead of the glyphs scaling.

## Using your own hand images

Drop `hand-left.png` and `hand-right.png` into `public/` — light shapes on a transparent background work best (e.g. the Michelangelo hands cut out). `src/hands.ts` picks them up automatically; if they're absent it falls back to procedural canvas silhouettes (bezier capsules for fingers, gradient-erased fingertips so the tips dissolve into dots at the gap).

Tuning knobs in `src/main.ts`:

| option | effect |
| --- | --- |
| `ramp` | character density scale, dark→light (`' .:*#'`, try `' .·:;*#@'` for finer steps) |
| `dither` | 0–1, strength of the Bayer pattern |
| `gamma` | >1 thickens midtones, <1 thins them |
| `cols` clamp | min/max character width of each hand |
| `cellAspect` | match to your font's glyph height/width ratio |

## Design system

Tokens in `src/style.css` follow the Never Forget design system v1.0: three themes (klein / archive / coordinate), one signal color `#FF4D1F`, Space Grotesk + JetBrains Mono, 2px radius, halftone body backdrop, 120/240ms motion. Theme choice persists in `localStorage`.
