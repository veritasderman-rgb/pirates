import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sim } from '../src/sim/engine'
import { SIM_DT } from '../src/sim/constants'
import { SHIP_CLASSES } from '../src/data/defs'
import { SCENARIOS } from '../src/data/missions'
import { CAMPAIGN_NODES } from '../src/data/campaign'
import { CHOICES, choiceAfter } from '../src/data/choices'
import { prepareScenario } from '../src/data/prepare'
import { computeReward, decide, loadProfile, pristineCondition, saveProfile, type PrizeShip, type Profile } from '../src/data/profile'
import {
  canKeep, ESCORT_MISSIONS, escortBar, keepPrize, prizeRepairCost, prizeValue, repairPrize, sellPrize,
  settleEscort, settlePending, takePrizes,
} from '../src/data/prizes'
import { factsOf, verdict } from '../src/data/debrief'
import { clearanceAt } from '../src/sim/terrain'
import { hasCs, setActiveLang } from '../src/i18n/core'
import { localizeScenario } from '../src/i18n/scenario'
import type { Scenario, ShipState, SimState } from '../src/sim/types'

const uloziste = new Map<string, string>()
beforeEach(() => {
  uloziste.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => uloziste.get(k) ?? null, setItem: (k: string, v: string) => { uloziste.set(k, v) },
  })
})
afterEach(() => { vi.unstubAllGlobals(); setActiveLang('en') })

const KLIC = 'pirates.profile.v1'
const lod = (over: Partial<PrizeShip> = {}): PrizeShip =>
  ({ id: 'p1', classId: 'brig-pirate', name: 'Black Surf', condition: pristineCondition(), rate: 1, ...over })
const profil = (over: Partial<Profile> = {}): Profile => ({ ...loadProfile(), ...over })
const beh = (sc: Scenario, s: number): SimState => {
  const st = sim.create(sc)
  for (let i = 0; i < s / SIM_DT && st.outcome === 'running'; i++) { sim.tick(st, SIM_DT); st.events.length = 0 }
  return st
}

describe('migrace profilu', () => {
  it('starý profil dostane prázdnou flotilu a o nic nepřijde', () => {
    uloziste.set(KLIC, JSON.stringify({
      money: 340, up: { gun: 2, hull: 1, speed: 0, acc: 0, board: 0 }, cleared: ['mission00', 'mission05'],
      flagship: 'brig-albion', fleet: ['sloop-albion', 'brig-albion'], condition: { 'brig-albion': { hull: 0.5 } },
    }))
    const p = loadProfile()
    expect(p).toMatchObject({ money: 340, flagship: 'brig-albion', prizes: [], pending: [], escort: null, decisions: {}, openChoice: null })
    expect(p.cleared).toContain('mission05')
  })

  it('poškozená nová pole se zahodí, nic nespadne', () => {
    uloziste.set(KLIC, JSON.stringify({
      money: 10, prizes: [null, 3, { id: 'p1', classId: 'neni', name: 'X' }, { id: 'p2', classId: 'brig-pirate', name: 'Black Surf' }],
      pending: 'x', escort: 'p1', decisions: { rourke: 'nesmysl', neni: 'a', cadiz: 'sail' }, openChoice: 'cadiz',
    }))
    const p = loadProfile()
    expect(p.prizes.map(s => s.id)).toEqual(['p2'])
    expect(p.prizes[0].condition).toEqual(pristineCondition())
    expect(p).toMatchObject({ pending: [], escort: null, decisions: { cadiz: 'sail' }, openChoice: null })
  })

  it('flotila a rozhodnutí přežijí uložení', () => {
    const p = profil({ prizes: [lod()], escort: 'p1' })
    decide(p, 'cadiz', 'refit')
    saveProfile(p)
    expect(loadProfile()).toEqual(p)
  })
})

describe('zajaté lodě', () => {
  /** konec mise 5: Rourkova briga obsazená, šalupa jen se staženou vlajkou */
  const poBitve = (): ShipState[] => {
    const st = sim.create(SCENARIOS.mission05)
    const [, , , p1, , flag] = st.ships
    p1.surrendered = true
    Object.assign(flag, { surrendered: true, boarded: true, hull: flag.hullMax! * 0.5 })
    return st.ships
  }

  it('kořistí je jen obsazená nepřátelská loď, okamžitá odměna ji nepočítá', () => {
    const p = profil()
    const t = takePrizes(p, SCENARIOS.mission05, poBitve(), false)
    expect(t.map(s => s.name)).toEqual(['Black Surf'])
    expect(t[0].condition.hull).toBeCloseTo(0.5, 5)
    const odmena = computeReward({ missionId: 'mission05', win: true, enemySunk: 1, struck: 1, objectivesDone: 2 }, false)
    expect(odmena.total).toBe(100 + 45 + 60 + 80)
  })

  it('prodej se připíše jednou; nerozhodnutá kořist se prodá při odchodu', () => {
    const p = profil({ money: 0 })
    const [a] = takePrizes(p, SCENARIOS.mission05, poBitve(), false)
    const cena = prizeValue(a)
    expect(settlePending(p)).toBe(cena)
    expect(sellPrize(p, a.id)).toBe(0)
    expect(settlePending(p)).toBe(0)
    expect(p.money).toBe(cena)
  })

  it('cena roste se stavem trupu i s třídou', () => {
    const cena = (classId: string, hull: number): number => prizeValue(lod({ classId, condition: { ...pristineCondition(), hull } }))
    expect(cena('brig-pirate', 0.9)).toBeGreaterThan(cena('brig-pirate', 0.2))
    expect(cena('liner-castilla', 0.5)).toBeGreaterThan(cena('frigate-castilla', 0.5))
    expect(cena('frigate-castilla', 0.5)).toBeGreaterThan(cena('sloop-pirate', 0.5))
  })

  it('kořist z opakované mise má nižší sazbu, i když se prodá až z flotily', () => {
    const p = profil({ money: 0 })
    const [a] = takePrizes(p, SCENARIOS.mission05, poBitve(), true)
    keepPrize(p, a.id)
    expect(sellPrize(p, a.id)).toBeLessThan(0.45 * prizeValue(lod({ condition: a.condition })))
  })

  it('oprava se před prodejem nikdy nevyplatí', () => {
    for (const classId of Object.keys(SHIP_CLASSES)) for (const rate of [1, 0.4]) for (let h = 0; h < 1; h += 0.05) {
      const s = lod({ classId, rate, condition: { ...pristineCondition(), hull: h } })
      const zisk = prizeValue({ ...s, condition: pristineCondition() }) - prizeValue(s)
      expect(prizeRepairCost(s), `${classId} ${h}`).toBeGreaterThanOrEqual(zisk)
    }
  })

  it('flotila drží nejvýš dvě ozbrojené lodě, třetí jen výměnou', () => {
    const p = profil({ money: 0, prizes: [lod(), lod({ id: 'p2', name: 'Vulture' })], escort: 'p1', pending: [lod({ id: 'p3', name: 'Rayo', classId: 'frigate-castilla' })] })
    expect(keepPrize(p, 'p3')).toBe(false)
    expect(keepPrize(p, 'p3', 'p1')).toBe(true)
    expect(p.prizes.map(s => s.id)).toEqual(['p2', 'p3'])
    expect(p.escort).toBeNull()
    expect(p.money).toBe(prizeValue(lod()))
    for (const c of ['merch', 'courier-castilla', 'fort-coastal']) expect(canKeep(c), c).toBe(false)
  })

  it('oprava stojí peníze a bez nich neproběhne', () => {
    const p = profil({ money: 0, prizes: [lod({ condition: { ...pristineCondition(), hull: 0.4 } })] })
    expect(repairPrize(p, 'p1')).toBe(false)
    p.money = 500
    const cena = prizeRepairCost(p.prizes[0])
    expect(repairPrize(p, 'p1')).toBe(true)
    expect(p.money).toBe(500 - cena)
    expect(repairPrize(p, 'p1')).toBe(false)
  })
})

describe('doprovod v misi', () => {
  it('pluje jen do bitev eskader, na vodě a na konci pole lodí', () => {
    for (const id of Object.keys(SCENARIOS)) {
      const mise = SCENARIOS[id]
      const sc = prepareScenario(mise, { escort: lod({ name: 'Kořist', classId: 'liner-castilla' }) })
      if (!ESCORT_MISSIONS.includes(id)) { expect(sc, id).toBe(mise); continue }
      expect(sc.ships.slice(0, -1).map(s => s.name)).toEqual(mise.ships.map(s => s.name))
      const st = sim.create(sc)
      const e = st.ships[st.ships.length - 1]
      expect(e).toMatchObject({ escort: true, side: 'player', doctrine: 'raider' })
      expect(clearanceAt(st, e.pos, SHIP_CLASSES[e.classId].draft), id).toBeGreaterThan(50)
    }
  })

  it('síla je zastropovaná podle vlastní třídy i podle lodi mise', () => {
    const vaha = (id: string): number => SHIP_CLASSES[id].gunsPerBroadside * SHIP_CLASSES[id].gunDamage
    for (const id of ESCORT_MISSIONS) for (const classId of ['sloop-pirate', 'frigate-castilla', 'liner-castilla']) {
      const sc = prepareScenario(SCENARIOS[id], { escort: lod({ name: 'Kořist', classId }) })
      const e = sc.ships[sc.ships.length - 1], ref = SCENARIOS[id].ships[0].classId
      expect(e.hullMax!).toBeLessThanOrEqual(0.3 * SHIP_CLASSES[ref].hullPoints + 1e-9)
      expect(e.hullMax!).toBeLessThanOrEqual(0.5 * SHIP_CLASSES[classId].hullPoints + 1e-9)
      expect(e.mods!.gun! * vaha(classId)).toBeLessThanOrEqual(0.25 * vaha(ref) + 1e-9)
    }
  })

  it('vrak nevypluje a proti sobě samé loď nebojuje', () => {
    expect(escortBar(SCENARIOS.mission06, lod({ condition: { ...pristineCondition(), hull: 0.2 } }))).toBe('damaged')
    expect(escortBar(SCENARIOS.mission05, lod())).toBe('same')
    expect(escortBar(SCENARIOS.mission03, lod())).toBe('mission')
    expect(escortBar(SCENARIOS.mission06, lod())).toBeNull()
  })

  it('nezačíná bitvu sám: bez ran vlajkové lodi se drží u ní', () => {
    const st = beh(prepareScenario(SCENARIOS.mission11, { escort: lod({ name: 'Kořist' }) }), 120)
    const e = st.ships.find(s => s.escort)!, vlajka = st.ships[0]
    expect(st.stats.salvos + st.stats.chasers).toBe(0)
    expect(Math.hypot(e.pos.x - vlajka.pos.x, e.pos.y - vlajka.pos.y)).toBeLessThan(900)
  })

  it('poškození se nese domů, potopená je pryč', () => {
    const p = profil({ prizes: [lod()], escort: 'p1' })
    const st = sim.create(prepareScenario(SCENARIOS.mission06, { escort: p.prizes[0] }))
    const e = st.ships.find(s => s.escort)!
    e.hull = e.hullMax! * 0.4
    e.subsystems.rigging = 0.7
    expect(settleEscort(p, st.ships, true)).toBe('back')
    expect(p.prizes[0].condition).toMatchObject({ rigging: 0.7 })
    expect(p.prizes[0].condition.hull).toBeCloseTo(0.4, 5)
    e.destroyed = true
    expect(settleEscort(p, st.ships, true)).toBe('lost')
    expect(p).toMatchObject({ prizes: [], escort: null })
  })
})

describe('volby', () => {
  const vsechny = CHOICES.flatMap(c => c.options.map(o => ({ c, o })))

  it('pět voleb v pěti misích, následky až potom a v existujících lodích', () => {
    expect(new Set(CHOICES.map(c => c.after)).size).toBe(5)
    const poradi = CAMPAIGN_NODES.map(n => n.id)
    for (const { c, o } of vsechny) {
      expect(c.options.length).toBeGreaterThanOrEqual(2)
      expect(c.options.length).toBeLessThanOrEqual(3)
      expect(o.effects.length, `${c.id}/${o.id}`).toBeGreaterThan(0)
      for (const e of o.effects) {
        expect(poradi.indexOf(e.mission)).toBeGreaterThan(poradi.indexOf(c.after))
        const jmena = SCENARIOS[e.mission].ships.map(s => s.name)
        for (const p of e.ships ?? []) expect(jmena, `${c.id}/${o.id}`).toContain(p.ship)
      }
      // aspoň jeden následek mění hru, nejen text
      expect(o.effects.some(e => e.ships?.length || e.add?.length || e.wind), `${c.id}/${o.id}`).toBe(true)
    }
  })

  it('bez voleb a doprovodu odejde mise beze změny; s volbou se originál nezmění', () => {
    const pred = JSON.stringify(SCENARIOS)
    for (const sc of Object.values(SCENARIOS)) expect(prepareScenario(sc, {})).toBe(sc)
    for (const { c, o } of vsechny) for (const e of o.effects) {
      const sc = prepareScenario(SCENARIOS[e.mission], { decisions: { [c.id]: o.id } })
      expect(sc.notes).toEqual([e.note])
      expect(sc.ships.slice(0, SCENARIOS[e.mission].ships.length).map(s => s.name)).toEqual(SCENARIOS[e.mission].ships.map(s => s.name))
    }
    expect(JSON.stringify(SCENARIOS)).toBe(pred)
  })

  it('Rourke: rozhoduje se, jen když jeho briga padla hráči do rukou', () => {
    const st = sim.create(SCENARIOS.mission05)
    const flag = st.ships[5]
    const nabidka = (rozhodnuto = {}): string | undefined =>
      choiceAfter('mission05', st.ships, SCENARIOS.mission05.ships, rozhodnuto)?.id
    flag.destroyed = true
    expect(nabidka()).toBeUndefined()
    flag.destroyed = false; flag.surrendered = true; flag.name = 'Černý příboj'
    expect(nabidka()).toBe('rourke')
    expect(nabidka({ rourke: 'release' })).toBeUndefined()
  })

  it('rozhodnutí je napořád a zaplatí se jednou', () => {
    const p = profil({ money: 0, openChoice: 'rourke' })
    expect(decide(p, 'rourke', 'admiralty')).toBe(true)
    expect(p).toMatchObject({ money: 150, openChoice: null })
    expect(decide(p, 'rourke', 'admiralty')).toBe(false)
    expect(decide(p, 'rourke', 'release')).toBe(false)
    expect(p).toMatchObject({ money: 150, decisions: { rourke: 'admiralty' } })
  })

  it('spící baterie se v daný čas probudí', () => {
    const sc = prepareScenario(SCENARIOS.mission04, { decisions: { salazar: 'parole' } })
    // bez triggerů mise, aby neskončila dřív
    const st = beh({ ...sc, triggers: sc.triggers.filter(x => x.silent) }, 340)
    expect(st.ships[2].doctrine).toBe('fort')
    expect(beh({ ...sc, triggers: sc.triggers.filter(x => x.silent) }, 300).ships[2].doctrine).toBe('anchor')
  })

  it('hlášky voleb nemají mluvčího ani voiceId (nejsou namluvené)', () => {
    const sc = prepareScenario(SCENARIOS.mission06, { decisions: { rourke: 'release' } })
    const st = sim.create(sc)
    const videno: string[] = []
    for (let i = 0; i < 45 / SIM_DT; i++) {
      sim.tick(st, SIM_DT)
      for (const e of st.events) if (e.text.includes('fishing net')) { videno.push(e.text); expect(e.voiceId).toBeUndefined(); expect(e.speaker).toBeUndefined() }
      st.events.length = 0
    }
    expect(videno).toHaveLength(1)
  })

  it('všechny texty voleb mají český překlad a lokalizují se ve scénáři', () => {
    const texty = CHOICES.flatMap(c => [c.title, c.text, ...c.options.flatMap(o => [o.label, o.desc, o.log,
      ...o.effects.flatMap(e => [e.note, ...(e.messages ?? []).map(m => m.text), ...(e.add ?? []).flatMap(s => [s.name, s.desc ?? s.name]),
        ...(e.ships ?? []).flatMap(p => p.asleepUntil ? [p.asleepUntil.text] : [])])])])
    expect(texty.filter(x => !hasCs(x))).toEqual([])
    setActiveLang('cs')
    const sc = localizeScenario(prepareScenario(SCENARIOS.mission07, { decisions: { rourke: 'admiralty' } }))
    expect(sc.notes![0]).toContain('Bratrstvo Mělčiny')
    expect(sc.ships[sc.ships.length - 1].name).toBe('Rourkův dluh')
  })
})

describe('statistiky a rozbor bitvy', () => {
  const souboj = (over: Partial<Scenario> = {}): Scenario => ({
    id: 'test-stat', title: 't', briefing: '', seed: 5, wind: { baseDir: -Math.PI / 2, baseSpeed: 4 },
    ships: [
      { classId: 'frigate-albion', side: 'player', name: 'A', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, heading: 0, sailsUp: false, doctrine: 'player', fireControl: { mode: 'auto', shot: 'round', engaged: false } },
      // stojí přídí k hráči → každý zásah je podélný
      { classId: 'galleon-castilla', side: 'enemy', name: 'B', pos: { x: 0, y: -250 }, vel: { x: 0, y: 0 }, heading: Math.PI / 2, doctrine: 'buoy', sailsUp: false },
    ],
    objectives: [], triggers: [], ...over,
  })

  it('počítá salvy, koule, zásahy, podélné zásahy i návětří', () => {
    const s = beh(souboj(), 30).stats
    expect(s.salvos).toBe(2)
    expect(s.shots.round).toBe(26)
    expect(s.hits.round).toBeGreaterThan(0)
    expect(s.hits.round).toBeLessThanOrEqual(26)
    expect(s.rakesDealt).toBe(s.hits.round)
    expect(s.dmgFlag).toBeGreaterThan(0)
    // vítr vane od hráče k nepříteli
    expect(s.gageTime).toBe(s.fightTime)
    expect(s.leeTime).toBe(0)
  })

  it('zásahy jedné salvy se sečtou do jedné rány a znají střelce', () => {
    const sc = souboj()
    sc.ships[1] = { ...sc.ships[1], classId: 'liner-castilla', heading: 0, fireControl: { mode: 'auto', shot: 'round', engaged: false } }
    sc.ships[0].fireControl = { mode: 'hold', shot: 'round', engaged: false }
    const st = beh(sc, 10)
    expect(st.stats.hitsTaken).toBeGreaterThan(3)
    expect(st.stats.worst.by).toBe(2)
    expect(st.stats.worst.hull).toBeCloseTo(1 - st.ships[0].hull / st.ships[0].hullMax!, 5)
    expect(factsOf(st).worstBy).toBe('B')
  })

  it('jsou deterministické a jdou poslat zprávou z workeru', () => {
    const a = beh(SCENARIOS.mission07, 200).stats, b = beh(SCENARIOS.mission07, 200).stats
    expect(a).toEqual(b)
    expect(structuredClone(a)).toEqual(a)
  })

  it('věty o tom, co rozhodlo: jedna až dvě, s českým překladem a radou po prohře', () => {
    const st = sim.create(SCENARIOS.mission07)
    const zaklad = { fate: 'sunk' as const, hullLeft: 0, allies: 2, prizes: 0, worstBy: 'Tormenta' }
    const s = st.stats
    const zkus = (win: boolean, over = {}): string[] => {
      const r = verdict(st, { ...zaklad, win, ...over })
      expect(r.length).toBeGreaterThan(0)
      expect(r.length).toBeLessThanOrEqual(2)
      for (const l of r) {
        expect(hasCs(l.key), l.key).toBe(true)
        expect([...l.key.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()).toEqual(Object.keys(l.vars).sort())
      }
      return r.map(l => l.key)
    }
    expect(zkus(false)[0]).toContain('Pick one ship')
    expect(zkus(true)[0]).toContain('without firing')
    s.aground = 0.4
    expect(zkus(false)[0]).toContain('rocks')
    s.aground = 0
    Object.assign(s, { hitsTaken: 40, rakesTaken: 20, worst: { hull: 0.3, crew: 0, t: 1, by: 4 } })
    expect(zkus(false).join()).toContain('ran the length of the ship')
    expect(zkus(false).join()).toContain('worst blow came from')
    s.shots.round = 100; s.hits.round = 50; s.rakesDealt = 45; s.dmgFlag = 100; s.salvos = 8
    expect(zkus(true)[0]).toContain('double damage')
    expect(zkus(false, { fate: 'taken' })[0]).toContain('boarding')
  })
})
