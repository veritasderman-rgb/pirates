import { describe, expect, it } from 'vitest'
import { sim } from '../src/sim/engine'
import { SIM_DT, BOARD_RANGE } from '../src/sim/constants'
import { boardingOdds } from '../src/sim/surrender'
import { collectAIOrders } from '../src/sim/ai'
import { SHIP_CLASSES } from '../src/data/defs'
import type { Scenario, ShipSpec, SimState } from '../src/sim/types'

/** bitva na otevřené vodě, stálý vítr na východ */
const more = (ships: ShipSpec[], seed = 11): SimState => sim.create({
  id: 'test-ai', title: 't', briefing: '', seed,
  wind: { baseDir: 0, baseSpeed: 8, rotationRate: 0, gustiness: 0 },
  ships, objectives: [], triggers: [],
} as Scenario)
const lod = (id: number, classId: string, side: 'player' | 'enemy', x: number, y: number, over: Partial<ShipSpec> = {}): ShipSpec =>
  ({ id, classId, side, name: `S${id}`, pos: { x, y }, vel: { x: 0, y: 0 }, doctrine: side === 'player' ? 'player' : 'attack', ...over })
const beh = (st: SimState, sekund: number, stop?: () => boolean): void => {
  for (let i = 0; i < sekund / SIM_DT && !stop?.(); i++) { st.events.length = 0; sim.tick(st, SIM_DT) }
}
const strelivo = (st: SimState, id: number): string | undefined => {
  const o = collectAIOrders(st).filter(o => o.kind === 'setFireControl' && o.shipId === id).pop()
  return o?.kind === 'setFireControl' ? o.fc.shot : st.ships.find(s => s.id === id)?.fireControl.shot
}

describe('chytřejší nepřítel', () => {
  it('zdálky si dojede pro návětří', () => {
    // vítr na východ → návětří je na západ od cíle; nepřítel začíná na severu
    const st = more([lod(1, 'frigate-albion', 'player', 0, 0, { sailsUp: false, trim: 0 }), lod(2, 'frigate-castilla', 'enemy', 0, 2200)])
    beh(st, 400, () => Math.hypot(st.ships[1].pos.x, st.ships[1].pos.y) < 450)
    expect(st.ships[1].pos.x).toBeLessThan(-50)
  })

  it('na prchajícího pálí řetězem, na bojujícího koulemi', () => {
    const utika = more([lod(1, 'frigate-albion', 'player', 400, 0, { heading: 0, vel: { x: 8, y: 0 } }), lod(2, 'frigate-castilla', 'enemy', 0, 0)])
    expect(strelivo(utika, 2)).toBe('chain')
    const bojuje = more([lod(1, 'frigate-albion', 'player', 400, 0, { heading: Math.PI / 2, vel: { x: 0, y: 5 } }), lod(2, 'frigate-castilla', 'enemy', 0, 0)])
    expect(strelivo(bojuje, 2)).toBe('round')
  })

  it('piráti jdou na abordáž a zajatá vlajková loď znamená prohru', () => {
    const st = more([
      lod(1, 'sloop-albion', 'player', 0, 0, { sailsUp: false, trim: 0, subsystems: { crew: 0.3 } }),
      lod(2, 'brig-pirate', 'enemy', 250, 60),
    ])
    st.ships[0].hull = st.ships[0].hullMax = 5000 // ať se nepotopí dřív
    beh(st, 600, () => st.outcome !== 'running')
    expect(st.ships[0].boarded).toBe(true)
    expect(st.outcome).toBe('lose')
  })

  it('smečka se rozdělí: jedna loď na doprovod, ostatní na kupce', () => {
    const st = more([
      lod(1, 'brig-albion', 'player', 0, 0), lod(2, 'merch', 'player', 0, 700, { doctrine: 'freighter' }),
      lod(3, 'sloop-pirate', 'enemy', 1500, 0), lod(4, 'sloop-pirate', 'enemy', 1500, 200),
    ])
    const cil = (id: number): number => {
      const o = collectAIOrders(st).find(o => o.shipId === id && (o.kind === 'setCourse' || o.kind === 'intercept'))
      if (o?.kind === 'intercept') return o.targetId
      const p = o?.kind === 'setCourse' ? o.dest : { x: 0, y: 0 }
      return Math.hypot(p.x, p.y) < Math.hypot(p.x, p.y - 700) ? 1 : 2
    }
    expect(cil(3)).toBe(1)
    expect(cil(4)).toBe(2)
  })

  it('rozbitá loď se jednou odpoutá a pak se vrátí', () => {
    const st = more([lod(1, 'frigate-albion', 'player', 0, 0, { sailsUp: false, trim: 0 }), lod(2, 'frigate-castilla', 'enemy', 400, 300, { hull: 40 })])
    beh(st, 1)
    const until = st.ships[1].retreatUntil
    expect(until).toBeGreaterThan(st.t)
    st.t = until! + 1
    const o = collectAIOrders(st)
    expect(o.some(x => x.kind === 'retreat')).toBe(false)
  })

  it('nevšímá si neutrálů ani lodí, které se vzdaly', () => {
    const st = more([
      lod(1, 'frigate-albion', 'player', 300, 0, { surrendered: true }),
      { ...lod(3, 'merch', 'player', 200, 100, { doctrine: 'buoy' }), side: 'neutral' },
      lod(2, 'frigate-castilla', 'enemy', 0, 0),
    ])
    expect(collectAIOrders(st).some(o => o.shipId === 2 && (o.kind === 'setCourse' || o.kind === 'intercept'))).toBe(false)
  })
})

describe('střelivo má důsledky', () => {
  it('prořídlá posádka nabíjí pomaleji', () => {
    const st = more([lod(1, 'frigate-albion', 'player', 0, 0, { subsystems: { crew: 0.2 } }), lod(2, 'frigate-albion', 'player', 0, 900)])
    for (const s of st.ships) s.reloadPort = 20
    beh(st, 10)
    expect(st.ships[0].reloadPort).toBeGreaterThan(st.ships[1].reloadPort + 4)
  })

  it('velikost posádky rozhoduje o abordáži', () => {
    const st = more([lod(1, 'sloop-albion', 'player', 0, 0), lod(2, 'liner-castilla', 'enemy', 40, 0)])
    expect(SHIP_CLASSES['liner-castilla'].crew).toBeGreaterThan(SHIP_CLASSES['sloop-albion'].crew)
    expect(boardingOdds(st.ships[0], st.ships[1])).toBeLessThan(0.4)
  })

  it('háky udrží i loď, která se od kraje dosahu vzdaluje', () => {
    const st = more([lod(1, 'frigate-albion', 'player', 0, 0, { sailsUp: false }), lod(2, 'frigate-castilla', 'enemy', 55, 0, { doctrine: 'buoy', sailsUp: false, vel: { x: 6, y: 0 } })])
    sim.applyOrder(st, { kind: 'board', shipId: 1, targetId: 2 })
    beh(st, 60, () => st.ships[1].boarded || st.ships[0].boardingTargetId === undefined)
    expect(st.ships[1].boardingProgress ?? 0).toBeGreaterThan(0.5)
  })

  it('háky drží trupy u sebe', () => {
    const st = more([lod(1, 'frigate-albion', 'player', 0, 0, { sailsUp: false }), lod(2, 'merch', 'enemy', 40, 0, { doctrine: 'buoy', sailsUp: false, vel: { x: 6, y: 0 } })])
    sim.applyOrder(st, { kind: 'board', shipId: 1, targetId: 2 })
    beh(st, 3)
    expect(Math.hypot(st.ships[1].pos.x - st.ships[0].pos.x, st.ships[1].pos.y)).toBeLessThan(BOARD_RANGE)
  })
})
