import { describe, expect, it } from 'vitest'
import { sim } from '../src/sim/engine'
import { courseDest, coursePath } from '../src/ui/three/chart'
import type { Scenario, SimState, Vec2 } from '../src/sim/types'

// vítr vane na východ, takže na západ se musí křižovat
const more = (nav: unknown): SimState => sim.create({
  id: 'test-kurz', title: 't', briefing: '', seed: 3, wind: { baseDir: 0, baseSpeed: 8, rotationRate: 0, gustiness: 0 },
  ships: [{ id: 1, classId: 'frigate-albion', side: 'player', name: 'A', pos: { x: 0, y: 0 }, vel: { x: 6, y: 0 }, heading: 0, doctrine: 'player', nav }],
  objectives: [], triggers: [],
} as unknown as Scenario)
const kurz = (x: number, y: number, then?: Vec2[]): SimState => more({ kind: 'course', dest: { x, y }, arriveAtRest: false, then })
const draha = (st: SimState): Vec2[] => coursePath(st, st.ships[0], courseDest(st, st.ships[0])!)

describe('kreslení kurzu ve 3D', () => {
  it('dráha skončí v cíli a nekrouží za ním', () => {
    const d = draha(kurz(500, 200))
    expect(d[d.length - 1]).toEqual({ x: 500, y: 200 })
    expect(Math.max(...d.map(p => p.x))).toBeLessThan(560)
  })
  it('proti větru ukáže křižování, ne rovnou čáru', () => {
    const d = draha(kurz(-1500, 0))
    expect(Math.max(...d.map(p => Math.abs(p.y)))).toBeGreaterThan(100)
    expect(d[d.length - 1]).toEqual({ x: -1500, y: 0 })
  })
  it('víc bodů kurzu: praporek patří na poslední', () => {
    const st = kurz(400, 0, [{ x: 400, y: 5000 }])
    expect(courseDest(st, st.ships[0])).toEqual({ x: 400, y: 5000 })
    expect(draha(st).some(p => Math.hypot(p.x - 400, p.y) < 90)).toBe(true)
  })
  it('ani s více body dráha nekrouží za posledním', () => {
    const d = draha(kurz(100, 0, [{ x: 400, y: 0 }]))
    expect(Math.max(...d.map(p => p.x))).toBeLessThan(440)
    expect(d[d.length - 1]).toEqual({ x: 400, y: 0 })
  })
  it('počítáním se stav hry nezmění', () => {
    const st = kurz(3000, 900), pred = JSON.stringify(st)
    draha(st)
    expect(JSON.stringify(st)).toBe(pred)
  })
  it('bez rozkazu není co kreslit', () => {
    const st = more(null)
    expect(courseDest(st, st.ships[0])).toBe(null)
  })
})
