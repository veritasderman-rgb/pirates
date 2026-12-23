/**
 * Plynulý pohled na simulaci. Worker posílá stav 20× za sekundu, ale svět se
 * v něm pohne jen jednou za krok (SIM_DT = 0,25 s). Kdyby se pozice dopočítávala
 * od posledního snapshotu, loď by se při každé zprávě vracela a na krocích
 * poskakovala. Proto si obraz drží vlastní souvislé hodiny a lodě kreslí mezi
 * dvěma známými kroky, o chlup pozadu.
 */
import type { SimState, Vec2 } from '../sim/types'
import { SIM_DT } from '../sim/constants'
import { angleDiff } from '../sim/vec'

interface Pose { x: number; y: number; h: number; vx: number; vy: number }
interface Frame { t: number; ships: Map<number, Pose> }

/** kroků v paměti; víc než jich přijde za jedno zpoždění obrazu */
const KEEP = 12
/** o kolik reálných sekund se může zpráva opozdit, než dojdou data */
const JITTER = 0.07
/** větší skok za jeden krok už není plavba, ale přesun */
const TELEPORT = 120

export class SimView {
  private raw: SimState | null = null
  private frames: Frame[] = []
  /** čas simulace, který teď ukazují hodiny obrazu */
  private clock = 0
  private last = 0
  /** o kolik je obraz za hodinami (s simulace); s rychlostí času se mění jen pozvolna */
  private lag = 0

  /** nový snapshot z workeru */
  push(state: SimState, compression: number, now: number): void {
    const prev = this.raw
    this.raw = state
    const known = this.frames[this.frames.length - 1]
    if (!prev || !known || state.scenarioId !== prev.scenarioId || state.t < known.t) {
      this.frames = [frameOf(state)]
      this.clock = state.t
      this.last = now
      this.lag = SIM_DT + compression * JITTER
      return
    }
    if (state.t === known.t) return
    this.advance(compression, now)
    this.frames.push(frameOf(state))
    if (this.frames.length > KEEP) this.frames.shift()
    // hodiny jemně dohánějí simulaci; skočí jen po skutečném výpadku
    const err = state.t - this.clock
    this.clock += Math.abs(err) > Math.max(1, compression * 0.6) ? err : err * 0.12
  }

  private advance(compression: number, now: number): void {
    const step = Math.min(0.5, Math.max(0, (now - this.last) / 1000)) * compression
    this.clock += step
    // přepnutí rychlosti nesmí loď vrátit ani hodit dopředu: zpoždění se dorovná za jízdy
    const want = SIM_DT + compression * JITTER - this.lag
    this.lag += Math.max(-step * 0.5, Math.min(step * 0.5, want))
    this.last = now
    // když worker nestíhá, obraz počká místo toho, aby lodě uplavaly
    const newest = this.frames[this.frames.length - 1]
    if (newest) this.clock = Math.min(this.clock, newest.t + SIM_DT + compression * JITTER)
  }

  /** stav pro vykreslení v čase now: lodě mají plynulou polohu a kurz */
  at(compression: number, now: number): SimState | null {
    const st = this.raw
    if (!st) return null
    this.advance(compression, now)
    const f = this.frames, t = this.clock - this.lag
    let i = f.length - 1
    while (i > 0 && f[i - 1].t >= t) i--
    const b = f[i], a = f[Math.max(0, i - 1)]
    const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1
    return {
      ...st,
      ships: st.ships.map(s => {
        const q = b.ships.get(s.id)
        if (!q) return s
        const p = a.ships.get(s.id) ?? q
        const w = Math.hypot(q.x - p.x, q.y - p.y) > TELEPORT ? 1 : k
        return {
          ...s,
          pos: { x: p.x + (q.x - p.x) * w, y: p.y + (q.y - p.y) * w },
          vel: { x: p.vx + (q.vx - p.vx) * w, y: p.vy + (q.vy - p.vy) * w },
          heading: p.h + angleDiff(q.h, p.h) * w,
        }
      }),
    }
  }

  /** koule letí rovně a rychle: ty se dopočítávají dopředu od posledního kroku */
  ball(b: { pos: Vec2; vel: Vec2 }): Vec2 {
    const dt = this.raw ? Math.max(-SIM_DT, Math.min(SIM_DT * 1.5, this.clock - this.raw.t)) : 0
    return { x: b.pos.x + b.vel.x * dt, y: b.pos.y + b.vel.y * dt }
  }
}

function frameOf(st: SimState): Frame {
  return { t: st.t, ships: new Map(st.ships.map(s => [s.id, { x: s.pos.x, y: s.pos.y, h: s.heading, vx: s.vel.x, vy: s.vel.y }])) }
}
