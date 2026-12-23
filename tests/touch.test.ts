import { describe, expect, it } from 'vitest'
import { TouchInput } from '../src/ui/mobile'
import type { Renderer } from '../src/ui/renderer'

type P = [number, number]
function gesto(kroky: [P, P][], ve3d = true): { zoom: number; yaw: number; pan: number } {
  const h: Record<string, (e: unknown) => void> = {}
  const out = { zoom: 1, yaw: 0, pan: 0 }
  const plot = {
    zoomStep: (f: number) => { out.zoom *= f },
    panByScreen: (x: number, y: number) => { out.pan += Math.hypot(x, y) },
    ...(ve3d ? { orbit: (y: number) => { out.yaw += y } } : {}),
  } as unknown as Renderer
  new TouchInput({ style: {}, addEventListener: (k: string, f: (e: unknown) => void) => { h[k] = f } } as unknown as HTMLCanvasElement, plot)
  const ev = (p: P[]): unknown => ({ preventDefault() {}, touches: p.map(([clientX, clientY]) => ({ clientX, clientY })) })
  kroky.forEach((k, i) => h[i ? 'touchmove' : 'touchstart'](ev(k)))
  h.touchend(ev([]))
  return out
}
const rada = (f: (k: number) => [P, P]): [P, P][] => Array.from({ length: 21 }, (_, i) => f(i / 20))

describe('gesta dvěma prsty', () => {
  it('sevření jen přibližuje a neutrhne kameru od lodi', () => {
    const g = gesto(rada(k => [[200 - 50 * k, 300], [300 + 50 * k, 300]]))
    expect(g.zoom).toBeCloseTo(2)
    expect(g.yaw).toBe(0)
    expect(g.pan).toBe(0)
  })
  it('zkroucení po směru hodin natočí kameru, i přes ±π', () => {
    const g = gesto(rada(k => { const a = 2.8 + k; return [[250 - 80 * Math.cos(a), 300 - 80 * Math.sin(a)], [250 + 80 * Math.cos(a), 300 + 80 * Math.sin(a)]] }))
    expect(g.yaw).toBeGreaterThan(0.8)
    expect(g.yaw).toBeLessThan(1.01)
    expect(g.zoom).toBeCloseTo(1)
  })
  it('společný tah posouvá', () => {
    expect(gesto(rada(k => [[200 + 200 * k, 300], [300 + 200 * k, 300]])).pan).toBeGreaterThan(140)
  })
  it('ve 2D zůstává jen zoom', () => {
    expect(gesto(rada(k => [[200 + 200 * k, 300], [300 + 200 * k, 300]]), false).pan).toBe(0)
  })
})
