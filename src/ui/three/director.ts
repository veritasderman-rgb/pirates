/**
 * Režisér: krátké filmové záběry při obsazení lodi a při potopení velké lodi.
 * Čistá logika bez three.js (testy, a main.ts ji smí načíst i ve 2D). Kamera se
 * popisuje jako oblet cíle, takže nájezd i návrat obejdou loď po oblouku.
 */
const KEY = 'pirates.cinema'

export function cinemaOn(): boolean {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}
export function setCinema(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* soukromý režim */ }
}

/** Kamera kolem bodu (x, z) na hladině; lookY = výška, na kterou se míří. */
export interface Pose { x: number; z: number; dist: number; yaw: number; pitch: number; lookY: number }

/** délka záběru, nájezdu, návratu a návratu po přeskočení (s) */
export const SHOT = 3.9, EASE_IN = 1.0, EASE_OUT = 0.9, CUT = 0.3
/** nejkratší rozestup začátků dvou záběrů (s) a nejvyšší komprese času */
export const COOLDOWN = 20, MAX_COMPRESSION = 2
/** o kolik se kamera za záběr pootočí a přiblíží */
const DRIFT = 0.16, PUSH = 0.08

const ease = (v: number): number => { const t = Math.max(0, Math.min(1, v)); return t * t * t * (t * (t * 6 - 15) + 10) }
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a))

export class Director {
  private shot: Pose | null = null
  private from = 0
  private lastStart = -Infinity
  private cutAt = -1
  private cutW = 0

  /** Začne záběr; odmítne ho, když je vypnutý, moc brzy, nebo čas běží příliš rychle. */
  request(pose: Pose, now: number, compression: number, enabled = cinemaOn()): boolean {
    if (!enabled || this.shot || compression > MAX_COMPRESSION || now - this.lastStart < COOLDOWN) return false
    this.shot = { ...pose }
    this.from = this.lastStart = now
    this.cutAt = -1
    return true
  }

  /** hráč se dotkl hry: kamera se hned vrací */
  skip(now: number): void {
    if (!this.shot || this.cutAt >= 0) return
    this.cutW = this.weight(now)
    this.cutAt = now
  }

  /** nová bitva: bez návratu a bez čekání */
  reset(): void { this.shot = null; this.lastStart = -Infinity }

  /** záběr běží a ťuknutí ho má přeskočit */
  active(now: number): boolean { return !!this.shot && this.cutAt < 0 && now - this.from < SHOT }
  /** kamera ještě není zpátky */
  get running(): boolean { return this.shot !== null }

  /** cíl záběru se může hýbat */
  aim(x: number, z: number): void { if (this.shot) { this.shot.x = x; this.shot.z = z } }

  weight(now: number): number {
    if (!this.shot) return 0
    if (this.cutAt >= 0) return this.cutW * (1 - ease((now - this.cutAt) / CUT))
    const t = now - this.from
    return Math.min(ease(t / EASE_IN), ease((SHOT - t) / EASE_OUT))
  }

  /** smíchá pohled hráče se záběrem přímo do `p`; vrací váhu záběru 0..1 */
  apply(p: Pose, now: number): number {
    const s = this.shot
    if (!s) return 0
    if (this.cutAt >= 0 ? now - this.cutAt >= CUT : now - this.from >= SHOT) { this.shot = null; return 0 }
    const w = this.weight(now), t = (now - this.from) / SHOT
    p.x += (s.x - p.x) * w
    p.z += (s.z - p.z) * w
    p.dist *= Math.pow(s.dist * (1 - PUSH * t) / p.dist, w)
    p.yaw += wrap(s.yaw + DRIFT * (t - 0.5) - p.yaw) * w
    p.pitch += (s.pitch - p.pitch) * w
    p.lookY += (s.lookY - p.lookY) * w
    return w
  }
}

/** Úhel záběru: šikmo z boku, co nejblíž tomu, odkud se hráč dívá; null = všude něco překáží. */
export function pickYaw(heading: number, current: number, blocked: (yaw: number) => boolean): number | null {
  const all = [heading + 0.5, heading - 0.5, heading + Math.PI + 0.5, heading + Math.PI - 0.5]
    .sort((a, b) => Math.abs(wrap(a - current)) - Math.abs(wrap(b - current)))
  for (const y of all) if (!blocked(y)) return y
  return null
}
