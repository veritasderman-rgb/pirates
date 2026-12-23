import { describe, expect, it } from 'vitest'
import { SimView } from '../src/ui/sim-view'
import { SIM_DT } from '../src/sim/constants'
import type { SimState } from '../src/sim/types'

const V = 14
const stav = (t: number, id = 'm'): SimState => ({
  t, scenarioId: id, balls: [], contacts: { player: [], enemy: [], neutral: [] },
  ships: [{ id: 1, pos: { x: V * t, y: 0 }, vel: { x: V, y: 0 }, heading: 0.1 * t }],
} as unknown as SimState)

/** Worker jako ve hře: zpráva každých 50 ms (s neklidem), krok světa po SIM_DT. Vrací posuny lodi mezi snímky. */
function plavba(comp: number, fps: number, neklid = 0): { posuny: number[]; ocekavano: number } {
  const v = new SimView()
  const posuny: number[] = []
  let sim = 0, acc = 0, dalsi = 0, n = 0, x = NaN
  for (let i = 0; i < fps * 12; i++) {
    const now = 1000 + (i * 1000) / fps
    while (dalsi <= now - 1000) {
      acc += (comp * 0.05) / SIM_DT
      const k = Math.floor(acc); acc -= k; sim += k * SIM_DT
      v.push(stav(sim), comp, 1000 + dalsi)
      n++
      dalsi = n * 50 + neklid * Math.abs(Math.sin(n * 7.3)) * 25
    }
    const p = v.at(comp, now)!.ships[0].pos.x
    if (i > fps * 4) posuny.push(p - x)
    x = p
  }
  return { posuny, ocekavano: (V * comp) / fps }
}

describe('plynulý pohled na simulaci', () => {
  for (const [comp, fps] of [[1, 60], [1, 30], [2, 60], [4, 60], [8, 30]] as const) {
    it(`loď při ${comp}× a ${fps} fps necuká ani se nevrací`, () => {
      const { posuny, ocekavano } = plavba(comp, fps, 1)
      expect(Math.min(...posuny)).toBeGreaterThan(ocekavano * 0.6)
      expect(Math.max(...posuny)).toBeLessThan(ocekavano * 1.4)
    })
  }

  it('přepnutí rychlosti ani pauza loď neposkočí', () => {
    const v = new SimView()
    let sim = 0, acc = 0, x = NaN, n = 0
    for (let i = 0; i < 900; i++) {
      const now = i * 16.667, comp = i < 200 ? 1 : i < 400 ? 8 : i < 500 ? 0 : i < 700 ? 4 : 1
      while (n * 50 <= now) { acc += (comp * 0.05) / SIM_DT; const k = Math.floor(acc); acc -= k; sim += k * SIM_DT; v.push(stav(sim), comp, n * 50); n++ }
      const p = v.at(comp, now)!.ships[0].pos.x
      if (i > 60) {
        expect(p - x).toBeGreaterThanOrEqual(-1e-6)
        expect(p - x).toBeLessThan(V * Math.max(comp, 0.01) / 60 * 2.5)
      }
      x = p
    }
  })

  it('při pauze stojí', () => {
    const v = new SimView()
    v.push(stav(0), 1, 0); v.push(stav(SIM_DT), 1, 250); v.at(1, 260)
    const a = v.at(0, 300)!.ships[0].pos.x
    expect(v.at(0, 5000)!.ships[0].pos.x).toBe(a)
  })

  it('když worker vypadne, loď neuplave, a nová mise začne od nuly', () => {
    const v = new SimView()
    for (let i = 0; i < 20; i++) v.push(stav(i * SIM_DT), 1, i * 250)
    expect(v.at(1, 60_000)!.ships[0].pos.x).toBeLessThanOrEqual(V * 19 * SIM_DT + 0.001)
    v.push(stav(0, 'jina'), 1, 60_100)
    expect(v.at(1, 60_110)!.ships[0].pos.x).toBe(0)
  })

  it('kurz se otáčí kratší cestou přes ±π', () => {
    const v = new SimView()
    const s = (t: number, h: number): SimState => { const q = stav(t); q.ships[0].heading = h; return q }
    v.push(s(0, 3.1), 1, 0); v.push(s(0.25, -3.1), 1, 250); v.push(s(0.5, -3.05), 1, 500)
    for (let now = 250; now < 900; now += 16) expect(Math.abs(v.at(1, now)!.ships[0].heading)).toBeGreaterThan(3)
  })
})
