import { describe, it, expect } from 'vitest'
import { sim } from '../src/sim/engine'
import { applyFlagshipLoadout } from '../src/sim/loadout'
import { demandSurrender } from '../src/sim/surrender'
import { canSailOwn, prefersOwn, SHIPYARD } from '../src/data/profile'
import { SCENARIOS } from '../src/data/missions'
import { SHIP_CLASSES } from '../src/data/defs'
import type { ShipState } from '../src/sim/types'

const hrac = (ships: { doctrine?: string; classId: string; name: string }[]) => ships.find(s => s.doctrine === 'player')!

describe('loď od admirality', () => {
  it('každá mise má hráčskou loď, která existuje v loděnici', () => {
    for (const sc of Object.values(SCENARIOS)) {
      expect(SHIPYARD.some(e => e.classId === hrac(sc.ships).classId), sc.id).toBe(true)
    }
  })

  it('vlastní loď jen když je stejně silná či silnější', () => {
    expect(canSailOwn('sloop-albion', 'frigate-albion')).toBe(false)
    expect(canSailOwn('brig-albion', 'brig-albion')).toBe(true)
    expect(canSailOwn('liner-albion', 'brig-albion')).toBe(true)
    expect(prefersOwn('brig-albion', 'brig-albion')).toBe(false)   // stejná → zdravá od admirality
    expect(prefersOwn('frigate-albion', 'brig-albion')).toBe(true)
  })

  it('přidělená loď má třídu z mise, plný trup a hráčova vylepšení', () => {
    const st = sim.create(SCENARIOS.mission03)
    applyFlagshipLoadout(st, undefined, { hull: 1.3, gun: 1.2 })
    const f = hrac(st.ships) as ShipState
    expect(f.classId).toBe('frigate-albion')
    expect(f.hull).toBeCloseTo(SHIP_CLASSES['frigate-albion'].hullPoints * 1.3, 5)
    expect(f.mods?.gun).toBe(1.2)
  })
})

describe('kapitulace počítá se skutečným trupem', () => {
  /** kolikrát ze 400 výzev se loď vzdá při daném podílu trupu */
  const vzdani = (podil: number): number => {
    let n = 0
    for (let k = 0; k < 400; k++) {
      const st = sim.create({ ...SCENARIOS.mission06, seed: k + 1 })
      const t = st.ships.find(s => s.name === 'Trueno')!
      t.hull = t.hullMax! * podil
      demandSurrender(st, hrac(st.ships) as ShipState, t.id)
      if (t.surrendered) n++
    }
    return n
  }
  it('řadová loď na 30 % trupu se vzdává častěji než na 50 %', () => {
    // dřív byl práh 35 bodů pro všechny, takže velké lodi bonus nikdy nedostaly
    expect(vzdani(0.5)).toBe(0)
    expect(vzdani(0.3)).toBeGreaterThan(30)
  })
})
