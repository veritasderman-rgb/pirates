/**
 * Zkušební kapitán pro měření obtížnosti (scripts/balance.ts). Hra ho nepoužívá.
 * „Koule" se nemění, když se zlepší nepřítel, takže se hodí pro srovnání před a po.
 *
 *   koule    prostý bot: k nejbližšímu kontaktu, na dostřel natočí bok, pálí
 *   kapitán  velí stejně chytře jako nepřítel, hlavně plné koule (výchozí)
 *   kořist   kapitán, který loví: řetěz do ráhnoví → kartáče do posádky → boarding; vzdané lodě obsadí
 */
import type { Contact, Order, ShipState, SimState, Vec2 } from '../src/sim/types'
import { add, angleOf, dist, fromAngle, scale, sub } from '../src/sim/vec'
import { SHIP_CLASSES } from '../src/data/defs'
import { collectAIOrders } from '../src/sim/ai'
import { hostileTo } from '../src/sim/util'
import { BOARD_RANGE, GRAPE_CLOSE } from '../src/sim/constants'
import { boardingOdds } from '../src/sim/surrender'

const estPos = (c: Contact): Vec2 => add(c.pos, scale(c.vel, c.age))
const isFort = (c: Contact): boolean => SHIP_CLASSES[c.classGuess]?.hullCode === 'FORT'

function nejblizsi(state: SimState, me: ShipState): { c: Contact; d: number } | null {
  // vzdané lodě nechá být (jinak by kolem nich kroužil, zatímco zbytek bojuje)
  const contacts = state.contacts.player.filter(c => !state.ships.find(s => s.id === c.shipId)?.surrendered)
  let best: { c: Contact; d: number } | null = null
  const pool = contacts.some(c => !isFort(c)) ? contacts.filter(c => !isFort(c)) : contacts
  for (const c of pool) {
    const d = dist(me.pos, estPos(c))
    if (!best || d < best.d) best = { c, d }
  }
  return best
}

/** Rozkazy bota s plnými koulemi. */
export function botKoule(state: SimState, me: ShipState): Order[] {
  const orders: Order[] = []
  if (!me.sailsUp) orders.push({ kind: 'setSails', shipId: me.id, on: true })
  if (me.trim < 0.2) orders.push({ kind: 'setTrim', shipId: me.id, trim: 1 })
  if (me.fireControl.mode !== 'auto') orders.push({ kind: 'setFireControl', shipId: me.id, fc: { mode: 'auto', shot: 'round' } })
  const near = nejblizsi(state, me)
  if (!near) return orders
  if (near.d > (SHIP_CLASSES[me.classId]?.gunRange ?? 500) * 0.7) {
    orders.push({ kind: 'intercept', shipId: me.id, targetId: near.c.shipId })
  } else {
    const perp = fromAngle(angleOf(sub(estPos(near.c), me.pos)) + Math.PI / 2)
    orders.push({ kind: 'setCourse', shipId: me.id, dest: add(me.pos, scale(perp, 800)), arriveAtRest: false })
  }
  return orders
}

/** Rozkazy bota, který loví kořist: řetěz, kartáče, boarding. */
export function botKorist(state: SimState, me: ShipState): Order[] {
  const orders = botKapitan(state, me).filter(o => o.kind !== 'setFireControl' || me.fireControl.mode !== 'auto')
  const zive = state.ships.filter(s => !s.destroyed && !s.boarded && hostileTo(me.side, s.side)
    && SHIP_CLASSES[s.classId]?.hullCode !== 'FORT')
  const bojuje = zive.filter(s => !s.surrendered)
  const cil = (bojuje.length ? bojuje : zive).sort((a, b) => dist(me.pos, a.pos) - dist(me.pos, b.pos))[0]
  if (!cil) return orders
  const d = dist(me.pos, cil.pos)
  const range = SHIP_CLASSES[me.classId]?.gunRange ?? 500
  // v palbě víc nepřátel se neloví: nejdřív koule, háky až na osamocený cíl
  const kolem = bojuje.filter(s => dist(me.pos, s.pos) < range * 1.3).length
  const lovi = kolem <= 1
  const hp = (s: ShipState): number => s.hull / (s.hullMax ?? 100)
  const shot = !lovi || hp(cil) < 0.12 ? 'round' : cil.subsystems.rigging > 0.5 && d > range * GRAPE_CLOSE ? 'chain' : 'grape'
  if (d < range * 1.2 && me.fireControl.shot !== shot) orders.push({ kind: 'setFireControl', shipId: me.id, fc: { shot } })
  const zraly = lovi && (cil.surrendered || boardingOdds(me, cil) > 0.62)
  if (zraly && d < range * 0.8) {
    orders.push({ kind: 'intercept', shipId: me.id, targetId: cil.id })
    if (d <= BOARD_RANGE && me.boardingTargetId !== cil.id) orders.push({ kind: 'board', shipId: me.id, targetId: cil.id })
  }
  return orders
}

/** Kapitán, který velí stejně chytře jako nepřítel (AI hry na mostku hráče). */
export function botKapitan(state: SimState, me: ShipState): Order[] {
  // bez známého nepřítele jde na průzkum k nejbližšímu kontaktu (maskovaná loď)
  const vi = state.contacts.player.some(c => {
    const s = state.ships.find(x => x.id === c.shipId)
    return s && !s.surrendered && hostileTo(me.side, s.side)
  })
  if (!vi) return botKoule(state, me)
  return collectAIOrders({ ...state, ships: state.ships.map(s => s === me ? { ...me, doctrine: 'attack' } : s) })
    .filter(o => o.shipId === me.id)
}
