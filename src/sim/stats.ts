/**
 * Statistiky bitvy pro rozbor na obrazovce výsledku. Sledují vlajkovou loď
 * hráče (doctrine 'player'; po přenesení vlajky tu novou). Nečerpají náhodu
 * a jen přičítají, takže průběh bitvy nemění a smyčku nezdržují.
 */
import type { Ball, BattleStats, ShipState, ShotType, SimState } from './types'
import { SHIP_CLASSES } from '../data/defs'
import { angleDiff, angleOf, dist, sub } from './vec'
import { hostileTo } from './util'

/** zásahy do tolika sekund od prvního se počítají jako jedna rána */
const BLOW_WINDOW = 1.5
/** vítr se vzorkuje jednou za vteřinu simulace */
const WIND_SAMPLE = 1
/** od jakého kosinu úhlu k větru má loď výhodu (stejná mez jako ikona v HUD) */
const GAGE_EDGE = 0.3
/** boj = nepřítel do tolikanásobku dostřelu */
const FIGHT_REACH = 1.5

export const newStats = (): BattleStats => ({
  salvos: 0, chasers: 0, rangeSum: 0,
  shots: { round: 0, chain: 0, grape: 0 }, hits: { round: 0, chain: 0, grape: 0 },
  rakesDealt: 0, rakesTaken: 0, hitsTaken: 0,
  dmgFlag: 0, dmgAllies: 0,
  fightTime: 0, gageTime: 0, leeTime: 0, windAt: 0,
  aground: 0,
  worst: { hull: 0, crew: 0, t: 0, by: null },
  blow: { hull: 0, crew: 0, t: -1e9, by: null },
})

export function noteSalvo(state: SimState, ship: ShipState, shot: ShotType, balls: number, range: number, chaser: boolean): void {
  if (ship.doctrine !== 'player') return
  const s = state.stats
  s.shots[shot] += balls
  if (chaser) { s.chasers++; return }
  s.salvos++
  s.rangeSum += range
}

/** Zásah koulí: hull = skutečně ubrané body trupu, crew = ubraný podíl posádky. */
export function noteHit(state: SimState, target: ShipState, ball: Ball, raked: boolean, hull: number, crew: number): void {
  const s = state.stats
  if (ball.side === 'player') {
    const shooter = state.ships.find(x => x.id === ball.from)
    if (shooter?.doctrine === 'player') {
      s.hits[ball.shot]++
      if (raked) s.rakesDealt++
      s.dmgFlag += hull
    } else s.dmgAllies += hull
    return
  }
  if (target.doctrine !== 'player') return
  s.hitsTaken++
  if (raked) s.rakesTaken++
  const from = ball.from ?? null
  if (state.t - s.blow.t > BLOW_WINDOW) s.blow = { hull: 0, crew: 0, t: state.t, by: from }
  else if (s.blow.by !== from) s.blow.by = null // víc střelců naráz
  s.blow.hull += hull / (target.hullMax ?? SHIP_CLASSES[target.classId]?.hullPoints ?? 100)
  s.blow.crew += crew
  if (s.blow.hull + s.blow.crew > s.worst.hull + s.worst.crew) s.worst = { ...s.blow }
}

/** Kdo z dvojice vlajková loď × nejbližší nepřítel má návětří. */
export function sampleWind(state: SimState): void {
  const s = state.stats
  if (state.t < s.windAt) return
  s.windAt = state.t + WIND_SAMPLE
  const me = state.ships.find(x => x.doctrine === 'player' && !x.destroyed && !x.surrendered)
  if (!me) return
  let foe: ShipState | null = null
  let best = (SHIP_CLASSES[me.classId]?.gunRange ?? 500) * FIGHT_REACH
  for (const o of state.ships) {
    if (o.destroyed || o.surrendered || !hostileTo(me.side, o.side)) continue
    const d = dist(me.pos, o.pos)
    if (d < best) { best = d; foe = o }
  }
  if (!foe) return
  s.fightTime += WIND_SAMPLE
  const edge = Math.cos(angleDiff(angleOf(sub(foe.pos, me.pos)), state.wind.dir))
  if (edge > GAGE_EDGE) s.gageTime += WIND_SAMPLE
  else if (edge < -GAGE_EDGE) s.leeTime += WIND_SAMPLE
}
