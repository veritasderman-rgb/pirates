import { describe, expect, it } from 'vitest'
import { SCENARIOS } from '../src/data/missions'
import { DIALOGUES } from '../src/data/dialogues'
import { hasCs } from '../src/i18n/core'
import { sim } from '../src/sim/engine'
import { SIM_DT } from '../src/sim/constants'

const campaign = Object.keys(SCENARIOS).filter(id => id.startsWith('mission'))
const speakers = (id: string): Set<string | undefined> => new Set(SCENARIOS[id].triggers.flatMap(t => t.actions.filter(a => a.kind === 'comm').map(a => a.speaker)))

describe('hovory postav', () => {
  it('Rusk, Hargrove, Pip a Tarr mluví v každé misi kampaně, de Vega od první hlídky do finále', () => {
    for (const id of campaign) {
      const s = speakers(id)
      for (const who of ['mate', 'gunner', 'lookout', 'bosun']) expect(s.has(who as never), `${id} ${who}`).toBe(true)
      if (id !== 'mission00') expect(s.has('agent'), `${id} agent`).toBe(true)
    }
  })
  it('repliky jsou krátké, jedinečné, přeložené a míří na lodě, které v misi jsou', () => {
    const all = Object.values(DIALOGUES).flat()
    expect(new Set(all.map(l => l.en)).size).toBe(all.length)
    for (const [id, lines] of Object.entries(DIALOGUES)) {
      expect(new Set(lines.map(l => l.id)).size, id).toBe(lines.length)
      for (const l of lines) {
        expect(l.en.length, l.en).toBeLessThanOrEqual(175)
        expect(l.cs.length, l.cs).toBeLessThanOrEqual(185)
        expect(hasCs(l.en) && (!l.as || hasCs(l.as[0]))).toBe(true)
        for (const c of l.when) for (const s of [c.shipId, c.shipA, c.shipB]) if (s !== undefined) expect(SCENARIOS[id].ships[s - 1], `${id} ${l.id} loď ${s}`).toBeTruthy()
      }
    }
  })
  it('v první čtvrthodině bitvy bez rozkazů zazní, nepřekřikují se a nezpomalují hru', () => {
    for (const id of campaign) {
      const st = sim.create(structuredClone(SCENARIOS[id]))
      const heard: { t: number; chat: boolean }[] = []
      for (let i = 0; i < 130 / SIM_DT; i++) {
        sim.tick(st, SIM_DT)
        for (const e of st.events) if (e.kind === 'comm') heard.push({ t: e.t, chat: !e.slowdown })
        st.events.length = 0
      }
      expect(heard.filter(h => h.chat).length, id).toBeGreaterThan(0)
      heard.slice(1).forEach((h, i) => { if (h.chat && heard[i].chat) expect(h.t - heard[i].t, `${id} v čase ${h.t}`).toBeGreaterThanOrEqual(8) })
    }
  })
})
