import { describe, it, expect } from 'vitest'
import { sim } from '../src/sim/engine'
import { SCENARIOS } from '../src/data/missions'
import { SHIP_CLASSES } from '../src/data/defs'
import { AGROUND_DAMAGE, SIM_DT } from '../src/sim/constants'
import { clearanceAt } from '../src/sim/terrain'
import type { ShipState } from '../src/sim/types'

/** Santa Rosa leží na útesu podle příběhu (vedlejší mise 2) */
const VRAKY = new Set(['side02/Santa Rosa'])
const naVode = (s: ShipState): boolean => SHIP_CLASSES[s.classId].hullCode !== 'FORT'

describe('rozmístění lodí v misích', () => {
  it('žádná loď nezačíná na souši ani na mělčině, kterou neprojede', () => {
    const chyby: string[] = []
    for (const sc of Object.values(SCENARIOS)) {
      const st = sim.create(sc)
      for (const s of st.ships) {
        if (!naVode(s) || VRAKY.has(`${sc.id}/${s.name}`)) continue
        const c = clearanceAt(st, s.pos, SHIP_CLASSES[s.classId].draft)
        if (c < 50) chyby.push(`${sc.id}/${s.name}: ${Math.round(c)} m od mělčiny`)
      }
      // totéž pro lodě, které přiveze až trigger
      for (const a of sc.triggers.flatMap(t => t.actions)) {
        if (a.kind !== 'spawnShip' || !a.ship) continue
        if (clearanceAt(st, a.ship.pos, SHIP_CLASSES[a.ship.classId].draft) < 50) chyby.push(`${sc.id}/${a.ship.name} (trigger)`)
      }
    }
    expect(chyby).toEqual([])
  })

  // letmé škrtnutí o břeh v bitvě se stane; ztroskotat nebo se o mělčinu odřít ne
  it('nepřátelé se sami nepotopí: 10 minut bez rozkazů, tři seedy, na zemi nejvýš 10 % trupu', () => {
    const chyby: string[] = []
    for (const sc of Object.values(SCENARIOS)) {
      for (const k of [0, 1, 2]) {
        const st = sim.create({ ...sc, seed: sc.seed + k * 7919 })
        const odreno = new Map<ShipState, number>()
        for (let i = 0; i < 600 / SIM_DT && st.outcome === 'running'; i++) {
          sim.tick(st, SIM_DT)
          st.events.length = 0
          for (const s of st.ships) {
            if (s.side === 'enemy' && st.flags[`aground:${s.id}`]) odreno.set(s, (odreno.get(s) ?? 0) + AGROUND_DAMAGE)
          }
        }
        for (const [s, ztrata] of odreno) {
          const podil = ztrata / (s.hullMax ?? 100)
          if (podil > 0.1) chyby.push(`${sc.id}#${k}/${s.name}: ${Math.round(podil * 100)} % trupu o zem`)
        }
      }
    }
    expect(chyby).toEqual([])
  }, 60_000)

  it('vrak Santa Rosa zůstane ležet na útesu', () => {
    const st = sim.create(SCENARIOS.side02)
    for (let i = 0; i < 120 / SIM_DT; i++) sim.tick(st, SIM_DT)
    expect(st.ships.find(s => s.name === 'Santa Rosa')?.destroyed).toBe(false)
  })
})
