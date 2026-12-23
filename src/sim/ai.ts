/**
 * Taktická AI: věrohodné doktríny (útok / útěk / kotva / pevnost). Vrací
 * rozkazy, NEaplikuje je (to dělá engine přes applyOrder). Vítr řeší fyzika
 * (autopilot sám křižuje) — AI volí cíl, postavení, střelivo a kdy ustoupit.
 *
 * Tři povahy podle vlajky:
 *   Castilla  spoléhá na tonáž — jde blízko a mele plnými koulemi
 *   piráti    smečka — rozdělí si cíle, kartáče a boarding
 *   Albion    drží se v návětří na střední vzdálenost
 */
import type { Contact, Order, ShipState, ShotType, SimState, Vec2 } from './types'
import { add, angleDiff, angleOf, dist, fromAngle, len, norm, scale, sub } from './vec'
import { SHIP_CLASSES } from '../data/defs'
import { hostileTo } from './util'
import { boardingOdds } from './surrender'
import { BOARD_RANGE, GRAPE_CLOSE, RETREAT_HULL, RETREAT_TIME, SUBSYSTEM_DISABLED } from './constants'

const estPos = (c: Contact): Vec2 => add(c.pos, scale(c.vel, c.age))

const isFort = (c: Contact): boolean => SHIP_CLASSES[c.classGuess]?.hullCode === 'FORT'

type Style = 'castilla' | 'pirate' | 'albion'

/** Povaha velení podle třídy lodi. */
export function aiStyle(ship: ShipState): Style {
  // na zajaté lodi velí albionská posádka, ať ji postavil kdokoli
  if (ship.escort) return 'albion'
  if (/pirate|corsair/.test(ship.classId)) return 'pirate'
  return /castilla/.test(ship.classId) ? 'castilla' : 'albion'
}

/** vzdálenost boje jako podíl dostřelu */
const FIGHT_RANGE: Record<Style, number> = { castilla: 0.4, pirate: 0.35, albion: 0.6 }

/** jak moc loď láká podélná salva (vůči ceně obratu, 0 = nehledá ji) */
const RAKE_PULL: Record<Style, number> = { castilla: 0.5, pirate: 0.4, albion: 0.8 }

/** Kontakt i se skutečnou lodí za ním (AI střílí jen na to, co hlídka vidí). */
interface Foe { c: Contact; ship: ShipState; pos: Vec2; d: number }

/** Živí nepřátelé, o kterých strana ví, od nejbližšího. Neutrály a vzdané vynechá. */
function foesOf(state: SimState, ship: ShipState): Foe[] {
  const out: Foe[] = []
  for (const c of state.contacts[ship.side] ?? []) {
    const real = state.ships.find(s => s.id === c.shipId)
    if (!real || real.destroyed || real.surrendered || !hostileTo(ship.side, real.side)) continue
    const pos = estPos(c)
    out.push({ c, ship: real, pos, d: dist(ship.pos, pos) })
  }
  return out.sort((a, b) => a.d - b.d)
}

const isPrey = (f: Foe): boolean => SHIP_CLASSES[f.c.classGuess]?.hullCode === 'MERCH'

/** Kupec či kurýr s pár děly — na něj se návětří nedobývá. */
const isHarmless = (f: Foe): boolean => (SHIP_CLASSES[f.c.classGuess]?.gunsPerBroadside ?? 9) <= 2

/** pořadí lodi ve smečce (spolubojovníci téže povahy, kteří ještě útočí) */
function packIndex(state: SimState, ship: ShipState): { i: number; n: number } {
  const pack = state.ships.filter(s => s.side === ship.side && !s.destroyed && !s.surrendered
    && ATTACKS.has(s.doctrine) && aiStyle(s) === 'pirate')
  return { i: pack.indexOf(ship), n: pack.length }
}

const ATTACKS = new Set(['attack', 'raider', 'escort'])

/**
 * Výběr cíle. Pevnost, až když nezbývá nic jiného (zdi salvy spolknou). Smečka
 * se dělí: první loď váže doprovod, ostatní jdou po kupcích; bez kupců si
 * nejbližší cíl vezmou všichni a obklíčí ho.
 */
function pickFoe(state: SimState, ship: ShipState, foes: Foe[]): Foe | null {
  const ships = foes.filter(f => !isFort(f.c))
  if (ships.length === 0) return foes[0] ?? null
  if (aiStyle(ship) === 'pirate') {
    const prey = ships.filter(isPrey)
    const war = ships.filter(f => !isPrey(f))
    const { i, n } = packIndex(state, ship)
    if (n > 1 && prey.length && war.length) return i === 0 ? war[0] : prey[(i - 1) % prey.length]
  }
  // rozjetý boarding se nedopouští kvůli bližší plachtě
  return ships.find(f => f.ship.id === ship.boardingTargetId) ?? ships[0]
}

/** Prchá cíl? (vzdaluje se a ukazuje záď) */
export function isFleeing(from: ShipState, target: ShipState): boolean {
  const away = sub(target.pos, from.pos)
  if (len(target.vel) < 1.5) return false
  return Math.abs(angleDiff(target.heading, angleOf(away))) < 1.05
}

/** Volba střeliva: prchajícímu do ráhnoví, před abordáží do posádky, jinak do trupu. */
function pickShot(ship: ShipState, foe: Foe, boards: boolean): ShotType {
  const t = foe.ship
  if (SHIP_CLASSES[t.classId]?.hullCode === 'FORT') return 'round'
  const range = SHIP_CLASSES[ship.classId]?.gunRange ?? 500
  if (t.subsystems.rigging > SUBSYSTEM_DISABLED && foe.d > range * 0.45
    && foe.d < range * 1.3 && isFleeing(ship, t)) return 'chain'
  if (boards && foe.d < range * GRAPE_CLOSE && t.subsystems.crew > 0.35) return 'grape'
  return 'round'
}

/**
 * Bojové postavení vůči cíli: v dálce míří na bod v návětří cíle, uvnitř
 * dostřelu vede souběžný kurz a drží vzdálenost své povahy.
 */
function station(state: SimState, ship: ShipState, foe: Foe): Vec2 {
  const range = SHIP_CLASSES[ship.classId]?.gunRange ?? 500
  const style = aiStyle(ship)
  const want = range * FIGHT_RANGE[style]
  const toMe = angleOf(sub(ship.pos, foe.pos))
  const windFrom = state.wind.dir + Math.PI
  const lee = angleDiff(windFrom, toMe) // o kolik se musím stočit, abych byl v návětří

  if (foe.d > range * 0.8) {
    // zdálky je čas návětří získat; loď hluboko v závětří zblízka už by jen
    // křižovala pod palbou, tak bojuje, odkud je
    const reach = foe.d > range * 1.6 ? 1.2 : 0.5
    let turn = Math.max(-reach, Math.min(reach, lee))
    if (style === 'pirate') {
      // smečka přichází z různých stran
      const { i, n } = packIndex(state, ship)
      if (n > 1) turn += (i % 2 ? 1 : -1) * 0.6
    }
    const lead = Math.min(40, foe.d / 8)
    return add(add(foe.pos, scale(foe.c.vel, lead)), fromAngle(toMe + turn, want))
  }
  // uvnitř dostřelu: obeplouvá cíl. Raději tím směrem, kam už příď ukazuje, ale
  // láká ho bližší konec cíle — loď, která jen drží kurz, dostane podélnou salvu
  const line = toMe + Math.PI
  // moc daleko → stáčej k cíli, moc blízko → od něj
  const err = Math.max(-0.7, Math.min(0.7, (foe.d - want) / want))
  const rel = angleDiff(toMe, foe.ship.heading) // kde stojím vůči přídi cíle
  const toBow = rel > 0 ? 1 : -1 // side 1 zmenšuje můj azimut od cíle
  const end = Math.abs(rel) < Math.PI / 2 ? toBow : -toBow
  const course = (side: number): number => line + side * (Math.PI / 2 - err * 0.9)
  const score = (side: number): number =>
    Math.cos(angleDiff(ship.heading, course(side))) + (side === end ? RAKE_PULL[style] : 0)
  return add(ship.pos, fromAngle(course(score(1) >= score(-1) ? 1 : -1), 800))
}

/** Rozbitá loď se jednou za bitvu odpoutá: provizorně se opraví a vrátí se. */
function wantsRetreat(state: SimState, ship: ShipState, foes: Foe[]): boolean {
  if (foes.length === 0) return false
  if (ship.retreatUntil !== undefined) return state.t < ship.retreatUntil
  const hullMax = ship.hullMax ?? SHIP_CLASSES[ship.classId]?.hullPoints ?? 100
  return ship.hull < hullMax * RETREAT_HULL
    && ship.subsystems.rigging > SUBSYSTEM_DISABLED && foes[0].d > BOARD_RANGE * 2
}

const awayFrom = (ship: ShipState, p: Vec2): Vec2 => add(ship.pos, scale(norm(sub(ship.pos, p)), 6000))

/** Chce loď na abordáž? Piráti rádi, ostatní jen na dodělávanou kořist. */
function wantsBoarding(ship: ShipState, foe: Foe): boolean {
  if (isFort(foe.c)) return false
  if (ship.boardingTargetId === foe.ship.id) return true
  if (aiStyle(ship) !== 'pirate') return false
  return boardingOdds(ship, foe.ship) > 0.5
}

export function collectAIOrders(state: SimState): Order[] {
  const orders: Order[] = []
  for (const ship of state.ships) {
    if (ship.destroyed || ship.surrendered) continue
    const doc = ship.doctrine
    if (doc === 'player' || doc === 'surrendered') continue

    const foes = foesOf(state, ship)

    switch (doc) {
      case 'buoy':
      case 'anchor':
        if (ship.sailsUp) orders.push({ kind: 'setSails', shipId: ship.id, on: false })
        break

      case 'transit':
        // pluje svůj nastavený kurz a nevšímá si nepřítele (kurýr, doprava) —
        // nezahazuje nav, takže termín/úniková podmínka scénáře drží
        if (!ship.sailsUp) orders.push({ kind: 'setSails', shipId: ship.id, on: true })
        // trim ze scénáře platí (naložená loď se nežene); jen nulový rozvine
        if (ship.trim < 0.2) orders.push({ kind: 'setTrim', shipId: ship.id, trim: 1 })
        break

      case 'fort':
        // statická baterie: jen pálí, když má na koho
        if (ship.fireControl.mode !== 'auto') {
          orders.push({ kind: 'setFireControl', shipId: ship.id, fc: { mode: 'auto', shot: 'round' } })
        }
        break

      case 'runner':
      case 'merchant':
      case 'freighter': {
        // útěk: pryč od nejbližšího nepřítele (fyzika případně křižuje)
        if (!ship.sailsUp) orders.push({ kind: 'setSails', shipId: ship.id, on: true })
        if (ship.trim < 1) orders.push({ kind: 'setTrim', shipId: ship.id, trim: 1 })
        if (foes.length) {
          orders.push({ kind: 'setCourse', shipId: ship.id, dest: awayFrom(ship, foes[0].pos), arriveAtRest: false })
        }
        break
      }

      case 'attack':
      case 'raider':
      case 'escort':
      default: {
        if (!ship.sailsUp) orders.push({ kind: 'setSails', shipId: ship.id, on: true })
        // loď vzbuzená z kotvy (trim 0) musí rozvinout plátno, jinak by jen stála
        if (ship.trim < 0.2) orders.push({ kind: 'setTrim', shipId: ship.id, trim: 1 })
        // doprovod z flotily bitvu nezačíná: drží se vlajkové lodi se
        // zavřenými střílnami, dokud nepadne její první rána
        const lead = ship.escort && state.stats.salvos + state.stats.chasers === 0
          ? state.ships.find(s => s.side === ship.side && s.doctrine === 'player' && !s.destroyed) : undefined
        if (lead) {
          if (ship.fireControl.mode === 'auto') orders.push({ kind: 'setFireControl', shipId: ship.id, fc: { ...ship.fireControl, mode: 'hold' } })
          if (dist(ship.pos, lead.pos) > 400) {
            orders.push({ kind: 'setCourse', shipId: ship.id, dest: { ...lead.pos }, arriveAtRest: false })
          }
          break
        }
        const foe = pickFoe(state, ship, foes)
        const boards = !!foe && wantsBoarding(ship, foe)
        const shot = foe ? pickShot(ship, foe, boards) : 'round'
        if (ship.fireControl.mode !== 'auto' || ship.fireControl.shot !== shot) {
          orders.push({ kind: 'setFireControl', shipId: ship.id, fc: { mode: 'auto', shot } })
        }
        if (!foe) break

        if (wantsRetreat(state, ship, foes)) {
          if (ship.retreatUntil === undefined) orders.push({ kind: 'retreat', shipId: ship.id, until: state.t + RETREAT_TIME })
          orders.push({ kind: 'setCourse', shipId: ship.id, dest: awayFrom(ship, foes[0].pos), arriveAtRest: false })
          break
        }
        const range = SHIP_CLASSES[ship.classId]?.gunRange ?? 500
        if (boards && foe.d < range * 0.6) {
          orders.push({ kind: 'intercept', shipId: ship.id, targetId: foe.ship.id })
          if (dist(ship.pos, foe.ship.pos) <= BOARD_RANGE && ship.boardingTargetId !== foe.ship.id) {
            orders.push({ kind: 'board', shipId: ship.id, targetId: foe.ship.id })
          }
        } else if (foe.d > range * 0.6 && (isFleeing(ship, foe.ship) || isHarmless(foe))) {
          // prchajícího a bezbranného nadbíhá, na manévry o návětří by mu utekl
          orders.push({ kind: 'intercept', shipId: ship.id, targetId: foe.ship.id })
        } else {
          orders.push({ kind: 'setCourse', shipId: ship.id, dest: station(state, ship, foe), arriveAtRest: false })
        }
        break
      }
    }
  }
  return orders
}
