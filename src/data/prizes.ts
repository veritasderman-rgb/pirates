/**
 * Zajaté lodě: ceny, flotila a doprovod do mise. Čisté funkce nad profilem;
 * ukládání řeší volající.
 *
 * Proti obcházení ekonomiky:
 *   · kořist z opakované mise nese sazbu 0,4 napořád, i když se prodá až později
 *   · oprava stojí vždycky víc, než o kolik zvedne prodejní cenu
 */
import { SHIP_CLASSES } from './defs'
import { REPLAY_RATE, isDamaged, pristineCondition, type PrizeShip, type Profile } from './profile'
import type { Scenario, ShipCondition, ShipSpec, ShipState } from '../sim/types'

export const FLEET_MAX = 2

/** Cena neporušené lodi; vyladěno tak, aby průměrná kořist vynesla jako dřív 180. */
const PRIZE_BASE: Record<string, number> = {
  'courier-castilla': 200, 'sloop-pirate': 170, 'merch': 200, 'galley-corsair': 230,
  'brig-pirate': 260, 'qship-castilla': 280, 'frigate-castilla': 320,
  'galleon-castilla': 420, 'liner-castilla': 560, 'flagship-castilla': 800,
}
/** třída mimo ceník (dobytá pevnost: prodá se prach a děla) */
const BASE_OTHER = 180
/** kolik z ceny je v lodi, i když je trup na maděru */
const WRECK_SHARE = 0.4
const REPAIR_MARKUP = 1.25
/** oprava jednoho celého subsystému (dublony) */
const REPAIR_SUBSYSTEM = 25

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))
const base = (classId: string): number => PRIZE_BASE[classId] ?? BASE_OTHER

/** Výkupní cena podle třídy a stavu trupu. */
export function prizeValue(p: PrizeShip): number {
  return Math.round(base(p.classId) * p.rate * (WRECK_SHARE + (1 - WRECK_SHARE) * clamp01(p.condition.hull)))
}

export function prizeRepairCost(p: PrizeShip): number {
  if (!isDamaged(p.condition)) return 0
  const c = p.condition
  const subs = 5 - c.rigging - c.rudder - c.gunsPort - c.gunsStbd - c.crew
  return Math.ceil(base(p.classId) * (1 - WRECK_SHARE) * (1 - clamp01(c.hull)) * REPAIR_MARKUP + subs * REPAIR_SUBSYSTEM)
}

/** Stav lodi po bitvě jako podíly. */
export function conditionOf(s: ShipState): ShipCondition {
  const full = s.hullMax ?? SHIP_CLASSES[s.classId]?.hullPoints ?? 100
  const { rigging, rudder, gunsPort, gunsStbd, crew } = s.subsystems
  return { hull: clamp01(s.hull / full), rigging, rudder, gunsPort, gunsStbd, crew }
}

/** Do flotily jen loď, která má čím bojovat; kupec, kurýr a pevnost se jen prodají. */
export function canKeep(classId: string): boolean {
  const def = SHIP_CLASSES[classId]
  return !!def && def.hullCode !== 'FORT' && def.gunsPerBroadside >= 3
}

/** Zapíše obsazené nepřátelské lodě jako kořist čekající na rozhodnutí. */
export function takePrizes(p: Profile, sc: Scenario, ships: readonly ShipState[], replay: boolean): PrizeShip[] {
  let seq = 1 + Math.max(0, ...[...p.prizes, ...p.pending].map(x => Number(x.id.slice(1)) || 0))
  const taken = ships.filter(s => s.boarded && s.side !== 'player' && !s.destroyed).map((s): PrizeShip => ({
    id: `p${seq++}`,
    classId: s.classId,
    // anglické jméno ze scénáře (stav bitvy je přeložený)
    name: sc.ships[s.id - 1]?.name ?? s.name,
    // zbytek posádky jde do podpalubí, na palubu naše lidi
    condition: { ...conditionOf(s), crew: 1 },
    rate: replay ? REPLAY_RATE : 1,
  }))
  p.pending.push(...taken)
  return taken
}

const drop = (list: PrizeShip[], id: string): PrizeShip | undefined => {
  const i = list.findIndex(x => x.id === id)
  return i < 0 ? undefined : list.splice(i, 1)[0]
}

/** Prodá čekající kořist i loď z flotily. Vrací utrženou částku. */
export function sellPrize(p: Profile, id: string): number {
  const ship = drop(p.pending, id) ?? drop(p.prizes, id)
  if (!ship) return 0
  if (p.escort === id) p.escort = null
  const v = prizeValue(ship)
  p.money += v
  return v
}

/** Zařadí kořist do flotily; při plné flotile musí `replace` říct, která se prodá. */
export function keepPrize(p: Profile, id: string, replace?: string): boolean {
  const ship = p.pending.find(x => x.id === id)
  if (!ship || !canKeep(ship.classId)) return false
  if (p.prizes.length >= FLEET_MAX) {
    if (!replace || !p.prizes.some(x => x.id === replace)) return false
    sellPrize(p, replace)
  }
  p.prizes.push(drop(p.pending, id)!)
  return true
}

/** Nerozhodnutou kořist prodá (hráč odešel z obrazovky výsledku). */
export function settlePending(p: Profile): number {
  return [...p.pending].reduce((sum, x) => sum + sellPrize(p, x.id), 0)
}

export function repairPrize(p: Profile, id: string): boolean {
  const ship = p.prizes.find(x => x.id === id)
  if (!ship) return false
  const cost = prizeRepairCost(ship)
  if (cost <= 0 || p.money < cost) return false
  p.money -= cost
  ship.condition = pristineCondition()
  return true
}

// ---------- doprovod do mise ----------

/**
 * Mise pro celou eskadru. Výcvik, celní hlídka, past, stíhání kurýra a pašeráci
 * jsou úkoly pro jednu loď: druhá by zkazila zápletku nebo odřízla kořist.
 */
export const ESCORT_MISSIONS: readonly string[] =
  ['mission05', 'mission06', 'mission07', 'mission08', 'mission09', 'mission10', 'mission11', 'side02']

/** pod tímhle trupem loď nevypluje */
export const ESCORT_MIN_HULL = 0.35

/** kořistní posádka je poloviční a loď spravená jen nahrubo: strop vůči vlastní třídě… */
const OWN_HULL = 0.5, OWN_GUN = 0.5
/** …a vůči lodi, se kterou mise počítá, ať zajatá řadová loď nevyhraje misi sama */
const REF_HULL = 0.3, REF_GUN = 0.25

export type EscortBar = 'mission' | 'damaged' | 'same' | null

/** Proč loď do mise nesmí (null = smí). */
export function escortBar(sc: Scenario, ship: PrizeShip): EscortBar {
  if (!ESCORT_MISSIONS.includes(sc.id)) return 'mission'
  // opakovaná mise, ve které proti sobě stojí tatáž loď
  if (sc.ships.some(s => s.name === ship.name)) return 'same'
  return ship.condition.hull < ESCORT_MIN_HULL ? 'damaged' : null
}

/** Loď z flotily jako spojenec ve scénáři (bez polohy, tu určí prepare.ts). */
export function escortSpec(sc: Scenario, ship: PrizeShip): Omit<ShipSpec, 'pos' | 'vel'> {
  const own = SHIP_CLASSES[ship.classId]
  const ref = SHIP_CLASSES[sc.ships.find(s => s.doctrine === 'player')!.classId]
  const weight = (d: typeof own): number => d.gunsPerBroadside * d.gunDamage
  const hullMax = Math.min(own.hullPoints * OWN_HULL, ref.hullPoints * REF_HULL)
  const { hull, ...subsystems } = ship.condition
  return {
    classId: ship.classId, side: 'player', name: ship.name, escort: true,
    doctrine: 'raider', fireControl: { mode: 'auto', shot: 'round', engaged: false },
    hullMax, hull: hullMax * hull, subsystems,
    mods: { gun: Math.min(OWN_GUN, REF_GUN * weight(ref) / weight(own)) },
    desc: 'A prize from your own fleet, sailed by a prize crew.',
  }
}

/** Po bitvě: doprovod si nese poškození; potopený nebo zajatý je pryč. */
export function settleEscort(p: Profile, ships: readonly ShipState[], win: boolean): 'none' | 'back' | 'lost' {
  const s = ships.find(x => x.escort)
  const own = p.prizes.find(x => x.id === p.escort)
  if (!s || !own) return 'none'
  // kdo spustil vlajku, vrátí se jen z vyhrané bitvy
  if (s.destroyed || s.boarded || (s.surrendered && !win)) {
    drop(p.prizes, own.id)
    p.escort = null
    return 'lost'
  }
  own.condition = { ...conditionOf(s), crew: Math.max(0.5, s.subsystems.crew) }
  return 'back'
}
