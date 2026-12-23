/**
 * Složení scénáře před odesláním do workeru: mise + následky voleb + doprovod.
 * Čistá funkce, vstup nemění a vrací anglické texty (překládá až worker přes
 * localizeScenario). Bez voleb a doprovodu vrátí misi beze změny.
 */
import type { Scenario, ShipSpec, Trigger, Vec2 } from '../sim/types'
import { distToPolyEdge, pointInPoly } from '../sim/geom'
import { dist } from '../sim/vec'
import { SHIP_CLASSES } from './defs'
import { choiceById, type Effect, type ShipPatch } from './choices'
import { escortBar, escortSpec } from './prizes'
import type { PrizeShip } from './profile'

export interface Campaign {
  decisions?: Readonly<Record<string, string>>
  escort?: PrizeShip | null
}

export function prepareScenario(mission: Scenario, c: Campaign): Scenario {
  const effects = Object.entries(c.decisions ?? {}).flatMap(([id, opt]) =>
    (choiceById(id)?.options.find(o => o.id === opt)?.effects ?? [])
      .filter(e => e.mission === mission.id).map(e => ({ id, e })))
  const escort = c.escort && !escortBar(mission, c.escort) ? c.escort : null
  if (!effects.length && !escort) return mission

  const sc = JSON.parse(JSON.stringify(mission)) as Scenario
  for (const { id, e } of effects) applyEffect(sc, id, e)
  if (escort) {
    const lead = sc.ships.find(s => s.doctrine === 'player')!
    sc.ships.push({ ...escortSpec(mission, escort), pos: berth(sc, lead.pos), vel: { ...lead.vel }, heading: lead.heading })
  }
  return sc
}

function applyEffect(sc: Scenario, choiceId: string, e: Effect): void {
  sc.notes = [...(sc.notes ?? []), e.note]
  const say = (id: string, t: number, text: string, extra: Trigger['actions'] = []): void => {
    sc.triggers.push({ id: `${choiceId}-${id}`, once: true, silent: true,
      conditions: [{ kind: 'time', t }], actions: [...extra, { kind: 'message', text }] })
  }
  for (const p of e.ships ?? []) {
    const i = sc.ships.findIndex(s => s.name === p.ship)
    if (i < 0) continue
    const wake = sc.ships[i].doctrine
    patchShip(sc.ships[i], p)
    if (p.asleepUntil) {
      say(`wake-${i + 1}`, p.asleepUntil.t, p.asleepUntil.text, [{ kind: 'setDoctrine', shipId: i + 1, doctrine: wake }])
    }
  }
  sc.ships.push(...JSON.parse(JSON.stringify(e.add ?? [])) as ShipSpec[])
  e.messages?.forEach((m, k) => say(`say-${k + 1}`, m.t, m.text))
  if (e.wind) {
    sc.wind.baseDir += e.wind.dDir ?? 0
    sc.wind.baseSpeed *= e.wind.speed ?? 1
  }
}

function patchShip(s: ShipSpec, p: ShipPatch): void {
  s.pos.x += p.dx ?? 0
  s.pos.y += p.dy ?? 0
  if (p.hull) s.hullMax = (s.hullMax ?? SHIP_CLASSES[s.classId].hullPoints) * p.hull
  if (p.hullLeft !== undefined) s.hull = (s.hullMax ?? SHIP_CLASSES[s.classId].hullPoints) * p.hullLeft
  if (p.gun || p.acc) {
    s.mods = { ...s.mods, gun: (s.mods?.gun ?? 1) * (p.gun ?? 1), acc: (s.mods?.acc ?? 1) * (p.acc ?? 1) }
  }
  if (p.subsystems) s.subsystems = { ...s.subsystems, ...p.subsystems }
  if (p.doctrine) s.doctrine = p.doctrine
  if (p.asleepUntil) s.doctrine = 'anchor'
}

/** Volné místo za velitelskou lodí: na vodě a dál od ostatních. */
function berth(sc: Scenario, lead: Vec2): Vec2 {
  const free = (p: Vec2): boolean =>
    sc.ships.every(s => dist(s.pos, p) > 220)
    && (sc.islands ?? []).every(i => !pointInPoly(p, i.poly) && distToPolyEdge(p, i.poly) > 150)
  for (let back = 450; back < 2000; back += 250) {
    for (const side of [0, 300, -300, 600, -600]) {
      const p = { x: lead.x - back, y: lead.y + side }
      if (free(p)) return p
    }
  }
  return { x: lead.x - 450, y: lead.y }
}
