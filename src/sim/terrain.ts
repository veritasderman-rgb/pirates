/**
 * Terén: ostrovy, útesy a přístavy. Poskytuje kolizi (draft vs. mělčina),
 * blokaci dohledu (LOS) a blokaci dělových koulí, a data pro závětří.
 */
import type { Island, ShipState, Vec2, SimState } from './types'
import { pointInPoly, distToPolyEdge, segIntersectsPoly, closestOnSeg, centroid } from './geom'
import { sub, norm, len, scale, add, angleDiff } from './vec'
import { NO_GO_DEG } from './constants'
import { SHIP_CLASSES } from '../data/defs'

/** Je bod nad pevnou zemí (ostrov/přístav — ne útes)? */
export function onLand(state: SimState, p: Vec2): boolean {
  for (const isl of state.islands) {
    if (isl.kind === 'reef') continue
    if (pointInPoly(p, isl.poly)) return true
  }
  return false
}

/**
 * Uvázne loď na této pozici? Pevná zem vždy; útes jen když draft > depth.
 * Vrací ostrov, na kterém vázne, nebo null.
 */
export function groundingAt(state: SimState, ship: ShipState, p: Vec2): Island | null {
  const def = SHIP_CLASSES[ship.classId]
  const draft = def?.draft ?? 2
  for (const isl of state.islands) {
    if (isl.kind === 'reef') {
      if ((isl.depth ?? 0) < draft && pointInPoly(p, isl.poly)) return isl
    } else if (pointInPoly(p, isl.poly)) {
      return isl
    }
  }
  return null
}

/** Blokuje pevná zem přímku a→b (LOS / dráha koule)? */
export function blocksLine(state: SimState, a: Vec2, b: Vec2): boolean {
  for (const isl of state.islands) {
    if (isl.kind === 'reef') continue // útesy jsou pod hladinou, nekryjí
    if (segIntersectsPoly(a, b, isl.poly)) return true
  }
  return false
}

/**
 * Odpuzující vektor od nejbližšího břehu do vzdálenosti margin (pro AI/fyziku
 * — jemné odstrčení, aby loď břeh objela místo nabíjení do něj). Null = daleko.
 */
export function shoreRepulsion(state: SimState, p: Vec2, margin: number): Vec2 | null {
  let best: { d: number; away: Vec2 } | null = null
  for (const isl of state.islands) {
    if (isl.kind === 'reef') continue
    const d = distToPolyEdge(p, isl.poly)
    if (d < margin) {
      const away = pointInPoly(p, isl.poly)
        ? norm(sub(p, centroid(isl.poly)))
        : norm(sub(p, nearestEdgePoint(p, isl.poly)))
      if (!best || d < best.d) best = { d, away }
    }
  }
  return best ? scale(best.away, 1 - best.d / margin) : null
}

/** Vzdálenost bodu k nejbližší překážce, na které by loď s tímhle ponorem uvázla (0 = už na ní je). */
export function clearanceAt(state: SimState, p: Vec2, draft: number): number {
  let best = Infinity
  for (const isl of state.islands) {
    if (isl.kind === 'reef' && (isl.depth ?? 0) >= draft) continue
    if (pointInPoly(p, isl.poly)) return 0
    best = Math.min(best, distToPolyEdge(p, isl.poly))
  }
  return best
}

/** krok vzorkování dráhy vpřed a odstup od překážky, který kormidelník drží (m) */
const LOOK_STEP = 60
const LOOK_CLEAR = 70
/** o kolik se uvázlá loď odtáhne za jeden náraz (m) */
const KEDGE_STEP = 6

/**
 * Kormidelník s mapou: je-li žádaný kurz v dohledu zablokovaný souší nebo
 * mělčinou, vrátí nejbližší volný kurz. Používají ho lodě řízené AI (a bot
 * v `npm run balance`); hráč si překážky hlídá sám.
 */
export function steerClear(state: SimState, ship: ShipState, want: number): number {
  if (state.islands.length === 0) return want
  const draft = SHIP_CLASSES[ship.classId]?.draft ?? 2
  const look = 260 + len(ship.vel) * 25
  // už teď těsně u břehu: stačí, když se odstup nezmenšuje pod současný
  const here = clearanceAt(state, ship.pos, draft)
  if (here > look + LOOK_CLEAR) return want // široko daleko volná voda
  const need = Math.min(LOOK_CLEAR, here * 0.9)
  const free = (h: number): number => {
    for (let d = LOOK_STEP; d <= look; d += LOOK_STEP) {
      const c = clearanceAt(state, add(ship.pos, { x: Math.cos(h) * d, y: Math.sin(h) * d }), draft)
      if (c <= need) return d
    }
    return Infinity
  }
  // přímo proti větru plachty netáhnou — loď by na takovém kurzu jen stála u břehu
  const windFrom = state.wind.dir + Math.PI
  const dead = (h: number): boolean =>
    !ship.oaring && Math.abs(angleDiff(h, windFrom)) < (NO_GO_DEG * Math.PI) / 180
  let best = want, bestFree = dead(want) ? 0 : free(want)
  if (bestFree === Infinity) return want
  // strana, na kterou už loď míří, má přednost — jinak by kličkovala na místě
  const first = Math.sin(ship.heading - want) >= 0 ? 1 : -1
  for (let k = 1; k <= 12; k++) {
    for (const s of [first, -first]) {
      const h = want + s * k * (Math.PI / 12)
      if (dead(h)) continue
      const f = free(h)
      if (f === Infinity) return h
      if (f > bestFree) { bestFree = f; best = h }
    }
  }
  return best
}

/** Nejbližší bod obrysu polygonu k p. */
function nearestEdgePoint(p: Vec2, poly: Vec2[]): Vec2 {
  let best = poly[0], bd = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const c = closestOnSeg(p, poly[j], poly[i])
    const d = len(sub(p, c))
    if (d < bd) { bd = d; best = c }
  }
  return best
}

/**
 * Násobek síly větru v bodě kvůli závětří ostrovů (1 = plný vítr).
 * Bod ve stínu ostrova po směru větru dostane oslabení. windDir = kam vane.
 */
export function leeFactor(state: SimState, p: Vec2, windDir: Vec2, depth: number, minFactor: number): number {
  let factor = 1
  for (const isl of state.islands) {
    if (isl.kind === 'reef') continue
    const c = centroid(isl.poly)
    const rel = sub(p, c)
    // vzdálenost po směru větru za ostrovem (kladná = v závětří)
    const downwind = rel.x * windDir.x + rel.y * windDir.y
    if (downwind <= 0) continue
    // boční odchylka od osy větru
    const lateral = Math.abs(rel.x * -windDir.y + rel.y * windDir.x)
    const islandR = radiusOf(isl.poly, c)
    if (downwind < depth && lateral < islandR * 1.3) {
      const f = minFactor + (1 - minFactor) * (downwind / depth)
      factor = Math.min(factor, f)
    }
  }
  return factor
}

/** Poloměr ostrova (max vzdálenost vrcholu od těžiště) — pro cache lze rozšířit. */
export function radiusOf(poly: Vec2[], c: Vec2): number {
  let r = 0
  for (const v of poly) r = Math.max(r, len(sub(v, c)))
  return r
}

/** Bod o kus dál od nejbližší překážky (odtažení uvázlé lodi), jinak původní místo. */
export function kedgeOff(state: SimState, ship: ShipState, from: Vec2): Vec2 {
  const draft = SHIP_CLASSES[ship.classId]?.draft ?? 2
  let best = from, bestC = clearanceAt(state, from, draft)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    const p = { x: from.x + Math.cos(a) * KEDGE_STEP, y: from.y + Math.sin(a) * KEDGE_STEP }
    const c = clearanceAt(state, p, draft)
    if (c > bestC) { bestC = c; best = p }
  }
  return best
}

/** Přiblíží pozici lodi zpět na vodu, pokud najela na zem (jednoduché odstrčení). */
export function pushOffLand(state: SimState, ship: ShipState, prev: Vec2): void {
  const isl = groundingAt(state, ship, ship.pos)
  if (!isl) return
  // vrať na předchozí (vodní) pozici a zabrzdi
  ship.pos = { ...prev }
  ship.vel = scale(ship.vel, 0.2)
  // jemné odstrčení od těžiště
  const away = norm(sub(ship.pos, centroid(isl.poly)))
  ship.pos = add(ship.pos, scale(away, 1))
}
