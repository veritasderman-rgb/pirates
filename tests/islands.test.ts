import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { SCENARIOS } from '../src/data/missions'
import { SHIP_CLASSES } from '../src/data/defs'
import { layout, PLANS, Terrain } from '../src/ui/three/islands'
import { LIGHTS } from '../src/ui/three/env'

const nodes = (f: string): string[] => {
  const b = readFileSync(`public/models/${f}.glb`)
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()).nodes.map((n: { name: string }) => n.name)
}
const lands = Object.values(SCENARIOS).flatMap(s => {
  const forts = s.ships.filter(q => SHIP_CLASSES[q.classId]?.hullCode === 'FORT').map(q => q.pos)
  return (s.islands ?? []).filter(i => i.kind !== 'reef').map(i => ({ s, i, forts, t: new Terrain(i.poly, PLANS[i.id] ?? { kind: 'jungle' }, forts, { x: 0, y: 0 }) }))
})

describe('ostrovy ve 3D', () => {
  it('každý ostrov v misích má svůj plán a každá mise své světlo', () => {
    for (const { i } of lands) expect(PLANS[i.id], i.id).toBeTruthy()
    for (const id of Object.keys(SCENARIOS)) expect(LIGHTS[id], id).toBeTruthy()
    expect(new Set(Object.values(LIGHTS).map(l => JSON.stringify(l))).size).toBe(Object.keys(LIGHTS).length)
  })
  it('co je v simulaci pevnina, je vidět nad vodou, a co je 20 m od ní, je moře', () => {
    for (const { i, t } of lands) for (let a = 0; a < 6.28; a += 0.13) {
      const e = t.edge(a), at = (d: number): number => t.height(t.cx + Math.cos(a) * d, t.cy + Math.sin(a) * d)
      expect(at(e * 0.95), `${i.id} ${a}`).toBeGreaterThan(0.3)
      expect(at(e + 60), `${i.id} ${a}`).toBeLessThan(0)
    }
  })
  it('domy stojí na souši, nepřekrývají se a kopec nepohltí pevnost', () => {
    for (const { i, t, forts } of lands) {
      const L = layout(t), houses = L.filter(o => /dum|kostel|sklad|chatrc|hlidka|majak/.test(o.name))
      for (const h of houses) expect(t.shore(h.x, h.y), `${i.id} ${h.name}`).toBeGreaterThan(8)
      houses.forEach((a, n) => houses.slice(n + 1).forEach(b => expect(Math.hypot(a.x - b.x, a.y - b.y), i.id).toBeGreaterThan(9)))
      const p = PLANS[i.id]
      if (p?.houses) expect(L.filter(o => o.name.startsWith('dum')).length, i.id).toBeGreaterThanOrEqual(p.houses * 0.7)
      for (const f of forts) expect(t.height(f.x, f.y)).toBeLessThan(9)
    }
  })
  it('modely obsahují všechny díly, které hra staví', () => {
    const have = new Set(nodes('ostrov'))
    for (const n of ['dzungle_1', 'dzungle_2', 'dzungle_1_lod', 'dzungle_2_lod', 'skala_1', 'skala_2', 'skala_3', ...lands.flatMap(l => layout(l.t).map(o => o.name))]) expect(have.has(n), n).toBe(true)
    expect(nodes('palmy')).toHaveLength(4)
  })
})
