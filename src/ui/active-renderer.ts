/**
 * Vybraný renderer. Plní ho boot.ts ještě před startem main.ts, takže se
 * three.js stahuje jen hráči, který si 3D opravdu zapnul.
 */
import type { Renderer } from './renderer'

type RendererClass = new (canvas: HTMLCanvasElement) => Renderer

let cls: RendererClass | null = null
let is3d = false

export function setRenderer(c: RendererClass, threeD: boolean): void { cls = c; is3d = threeD }
export const rendererIs3d = (): boolean => is3d

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  if (!cls) throw new Error('renderer nevybrán — hra startuje přes boot.ts')
  return new cls(canvas)
}
