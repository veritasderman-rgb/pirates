/**
 * Rozbor bitvy: z čísel ve SimState.stats vybere jednu až dvě věty o tom, co
 * rozhodlo. Každá věta nese číslo; po prohře navíc radu, co příště jinak.
 * Vrací klíče a hodnoty, přeloží je až obrazovka (tp).
 */
import type { SimState } from '../sim/types'
import { SHIP_CLASSES } from './defs'

export interface Line { key: string; vars: Record<string, string | number> }

export interface DebriefFacts {
  win: boolean
  /** osud lodi, na které hráč plul naposledy */
  fate: 'afloat' | 'sunk' | 'taken'
  hullLeft: number
  /** velikost eskadry bez hráče (civilní lodě se nepočítají) */
  allies: number
  prizes: number
  /** jméno lodi, která dala největší ránu */
  worstBy: string | null
}

/** mise, kde prohra s lodí nad vodou znamená, že kořist ujela */
const CHASES = new Set(['mission01', 'mission04', 'side01'])
const CIVIL = new Set(['freighter', 'merchant', 'buoy', 'anchor', 'transit'])

const sum = (r: Record<string, number>): number => Object.values(r).reduce((a, b) => a + b, 0)
export const pct = (part: number, whole: number): number => whole > 0 ? Math.round(100 * part / whole) : 0

export function factsOf(state: SimState): DebriefFacts {
  const own = state.ships.filter(s => s.side === 'player')
  // po přenesení vlajky má doctrine 'player' i ta potopená → přednost má živá
  const flag = own.find(s => s.doctrine === 'player' && !s.destroyed)
  const taken = own.some(s => s.boarded)
  return {
    win: state.outcome === 'win',
    fate: flag ? 'afloat' : taken ? 'taken' : 'sunk',
    hullLeft: flag ? flag.hull / (flag.hullMax ?? SHIP_CLASSES[flag.classId]?.hullPoints ?? 100) : 0,
    allies: own.filter(s => s !== flag && !CIVIL.has(s.doctrine)).length,
    prizes: state.ships.filter(s => s.boarded && s.side !== 'player').length,
    worstBy: state.ships.find(s => s.id === state.stats.worst.by)?.name ?? null,
  }
}

export function verdict(state: SimState, f: DebriefFacts = factsOf(state)): Line[] {
  const s = state.stats
  const shots = sum(s.shots), hits = sum(s.hits)
  const acc = pct(hits, shots)
  const range = s.salvos ? Math.round(s.rangeSum / s.salvos / 10) * 10 : 0
  const gage = pct(s.gageTime, s.fightTime), lee = pct(s.leeTime, s.fightTime)
  const ownShare = pct(s.dmgFlag, s.dmgFlag + s.dmgAllies)
  const out: { w: number; line: Line }[] = []
  const add = (w: number, key: string, vars: Line['vars'] = {}): void => { out.push({ w, line: { key, vars } }) }

  if (f.win) {
    if (shots === 0) add(3, 'You won without firing a gun.')
    if (s.rakesDealt >= 4 && s.rakesDealt > 1.5 * s.rakesTaken) {
      const w = 1 + s.rakesDealt / Math.max(1, hits)
      if (s.rakesTaken) add(w, '{n} of your balls ran the length of an enemy ship, where each does double damage. You took {m} that way.', { n: s.rakesDealt, m: s.rakesTaken })
      else add(w, '{n} of your balls ran the length of an enemy ship, where each does double damage. You took none that way.', { n: s.rakesDealt })
    }
    if (f.prizes) add(1.4, 'Your boarding parties settled it. Ships taken: {n}.', { n: f.prizes })
    if (f.allies && ownShare <= 35 && s.dmgAllies > 0) add(1.3, 'The squadron did {p} % of the damage while you kept the enemy busy.', { p: 100 - ownShare })
    if (f.allies && ownShare >= 60) add(1.1 + ownShare / 200, 'Your own ship did {p} % of the damage to the enemy.', { p: ownShare })
    if (s.fightTime >= 60 && gage >= 50) add(0.8 + gage / 100, 'You held the weather gage for {p} % of the fight, and your shot flew truer for it.', { p: gage })
    if (hits >= 10 && s.hitsTaken > 0 && hits >= 1.8 * s.hitsTaken) add(1.2, '{h} of your balls hit home. Only {m} of theirs hit you.', { h: hits, m: s.hitsTaken })
    if (shots >= 20 && acc >= 75) add(acc / 100, '{p} % of your shot hit, from {d} m on average.', { p: acc, d: range })
    if (f.hullLeft < 0.3) add(1.25, 'It was close: you finished with {p} % of the hull.', { p: Math.round(f.hullLeft * 100) })
    if (!out.length) add(1, '{h} hits out of {n} shots were enough.', { h: hits, n: shots })
  } else {
    if (s.aground >= 0.15) add(3, 'The rocks took {p} % of your hull. Steer round the shoals in several short legs and leave them a wider berth.', { p: Math.round(s.aground * 100) })
    if (s.salvos === 0 && s.fightTime >= 30) add(5, 'Your broadsides never fired. Bring the enemy onto your beam and give the order, or let AUTO fire for you.')
    if (f.fate === 'afloat') {
      if (CHASES.has(state.scenarioId)) add(4, 'Your ship was fit to fight, but the prey got away. Cut across her course instead of following her wake, and fire chain shot at her sails first.')
      else if (state.scenarioId === 'mission02') add(4, 'Your ship was fit to fight, but the convoy was gone. Stay between the merchantmen and the pirates and take the nearest attacker first.')
    }
    if (f.fate === 'taken') add(3.5, 'The enemy took your ship by boarding. Keep away from ships full of men, or thin their crews with grape shot before they close.')
    if (s.rakesTaken >= 4 && s.rakesTaken >= 0.25 * s.hitsTaken) {
      add(1.5 + s.rakesTaken / s.hitsTaken, '{m} of the {n} balls that hit you ran the length of the ship. Within gun range, never point your bow or stern at an enemy for long.', { m: s.rakesTaken, n: s.hitsTaken })
    }
    if (s.worst.hull >= 0.2) {
      const p = Math.round(s.worst.hull * 100)
      if (f.worstBy) add(1.4 + s.worst.hull, 'The worst blow came from {s}: {p} % of the hull at once. Stay off her beam and come at her from ahead or astern.', { s: f.worstBy, p })
      else add(1.4 + s.worst.hull, 'The worst blow took {p} % of the hull, from several ships at once. Fight at the edge of their line, not in the middle.', { p })
    }
    if (s.fightTime >= 60 && lee >= 50) add(1.1 + lee / 200, 'The enemy was to windward of you for {p} % of the fight. Get upwind of them first and your shot will fly truer.', { p: lee })
    if (shots >= 20 && acc < 30) add(1.7 - acc / 100, 'Only {p} % of your shot hit, from {d} m on average. Hold your fire until you are closer.', { p: acc, d: range })
    if (s.fightTime >= 120 && s.salvos < s.fightTime / 100) add(1.6, 'You fired {n} broadsides in {t} min of fighting. Keep the enemy on your beam, or let AUTO fire for you.', { n: s.salvos, t: Math.round(s.fightTime / 60) })
    if (!out.length) add(1, 'You hit with {h} of {n} shots and the enemy outlasted you. Pick one ship, slow her with chain shot and finish her before you turn to the next.', { h: hits, n: shots })
  }
  return out.sort((a, b) => b.w - a.w).slice(0, 2).map(x => x.line)
}
