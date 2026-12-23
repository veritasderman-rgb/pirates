/**
 * Konec lodi. Simulace zničenou loď hned vyřadí (a kontakt na ni zmizí), pohled
 * si ji proto převezme a nechá ji dvanáct až osmnáct vteřin jít ke dnu. Trosky
 * pak ještě chvíli plavou. Pevnost se místo toho sesype a zůstanou z ní rozvaliny.
 */
import * as THREE from 'three'
import type { ShipState, Wind } from '../../sim/types'
import { Kind, type Particles, type Spec } from './particles'
import type { Ocean } from './ocean'
import type { Burning, DamageFx } from './damage'
import type { ShipModel } from './ship-model'

const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t) }
const rnd = (a: number, b: number): number => a + Math.random() * (b - a)

/** jak dlouho loď klesá (s): šalupa 12, trojpalubník 18 */
export const sinkTime = (len: number): number => 12 + 6 * Math.max(0, Math.min(1, (len - 20) / 40))
/** jak dlouho se sype pevnost */
export const CRUMBLE = 6

export interface SinkPose { y: number; pitch: number; roll: number }
/**
 * Poloha klesající lodi v čase t (0..T): nabere vodu a nakloní se na proražený
 * bok, pak jde napřed jeden konec a nakonec zmizí i stěžně. bow = přídí napřed,
 * side = +1 náklon na pravobok.
 */
export function sinkPose(t: number, T: number, len: number, bow: boolean, side: number, out: SinkPose): SinkPose {
  const k = Math.max(0, Math.min(1, t / T))
  out.roll = side * (0.16 * smooth(0, 0.3, k) + 0.30 * smooth(0.35, 1, k))
  out.pitch = (bow ? -1 : 1) * (0.07 * smooth(0, 0.35, k) + 0.62 * smooth(0.28, 0.9, k))
  const plunge = Math.max(0, (k - 0.3) / 0.7)
  out.y = -len * (0.055 * smooth(0, 0.4, k) + 1.12 * Math.pow(plunge, 2.1))
  return out
}

/** loď, kterou pohled předá vraku */
export interface Hulk extends Burning { model: ShipModel | null; pitch: number; roll: number; y: number }

interface Wreck {
  a: Hulk; sh: ShipState; fort: boolean
  t: number; T: number; bow: boolean; side: number
  x: number; z: number; vx: number; vz: number; heading: number; pitch0: number; roll0: number; y0: number
  foam: number; bubbles: number; spill: number
}

interface Flotsam { on: boolean; kind: number; slot: number; x: number; z: number; vx: number; vz: number; yaw: number; spin: number; born: number; life: number; sx: number; sy: number; sz: number; seed: number }

/** co vraky potřebují ze scény; pohled drží jeden objekt a jen mění vítr */
export interface WreckEnv { ocean: Ocean; fires: DamageFx; wind: Wind; cam: THREE.Vector3; sun: THREE.Vector3; sunCol: THREE.Color }

export class Wrecks {
  private list: Wreck[] = []
  private items: Flotsam[] = []
  private meshes: THREE.InstancedMesh[]
  private next = [0, 0]
  private pose: SinkPose = { y: 0, pitch: 0, roll: 0 }
  private s: Spec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, r0: 1, r1: 1, kind: Kind.Smoke }
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private p = new THREE.Vector3(); private sc = new THREE.Vector3()
  private clock = 0
  private per: number

  constructor(private scene: THREE.Scene, private fx: Particles, low: boolean) {
    this.per = low ? 0.5 : 1
    // prkna a ráhna jsou kvádry, sudy a kusy stěžňů válce; barvu má každý kus svou
    const box = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 9).rotateZ(Math.PI / 2)
    const c = new THREE.Color()
    this.meshes = [[box, low ? 40 : 90], [cyl, low ? 18 : 40]].map(([g, n], kind) => {
      const im = new THREE.InstancedMesh(g as THREE.BufferGeometry, new THREE.MeshStandardMaterial({ roughness: 0.85 }), n as number)
      im.frustumCulled = false; im.castShadow = !low; im.receiveShadow = !low; im.visible = false
      for (let i = 0; i < (n as number); i++) {
        im.setMatrixAt(i, this.m.makeScale(0, 0, 0))
        im.setColorAt(i, c.setHex([0x8a6238, 0x5a3d22, 0x2b1f16, 0xa88350][Math.floor(Math.random() * 4)]))
        this.items.push({ on: false, kind, slot: i, x: 0, z: 0, vx: 0, vz: 0, yaw: 0, spin: 0, born: 0, life: 0, sx: 1, sy: 1, sz: 1, seed: Math.random() * 6 })
      }
      scene.add(im)
      return im
    })
  }

  /** střed klesajícího vraku (pro kameru) */
  at(id: number): THREE.Vector3 | null { return this.list.find(w => w.sh.id === id)?.a.group.position ?? null }

  begin(a: Hulk, sh: ShipState, fort: boolean, now: number): void {
    const p = a.group.position, hits = a.wounds.measure(sh)
    // ke dnu jde i s posledním stavem ráhnoví, ale zadní stěžeň to neustojí
    const last: ShipState = { ...sh, subsystems: { ...sh.subsystems, rigging: Math.min(sh.subsystems.rigging, 0.3) }, oaring: false }
    this.list.push({
      a, sh: last, fort, t: 0, T: fort ? CRUMBLE : sinkTime(a.len), bow: (sh.id * 7 + Math.round(sh.pos.x)) % 3 === 0,
      side: hits.stbd >= hits.port ? 1 : -1, x: p.x, z: p.z, vx: sh.vel.x, vz: -sh.vel.y, heading: sh.heading,
      pitch0: a.pitch, roll0: a.roll, y0: a.y, foam: 0, bubbles: 0, spill: 0,
    })
    if (fort) this.dust(p, now)
    else this.scatter(p.x, p.z, a.len, a.beam, Math.round(10 * this.per + a.len * 0.12), now)
  }

  clear(): void {
    for (const w of this.list) this.drop(w)
    this.list.length = 0
    for (const f of this.items) if (f.on) { f.on = false; this.meshes[f.kind].setMatrixAt(f.slot, this.m.makeScale(0, 0, 0)); this.meshes[f.kind].instanceMatrix.needsUpdate = true }
    for (const m of this.meshes) m.visible = false
  }
  private drop(w: Wreck): void { this.scene.remove(w.a.group); w.a.model?.dispose() }

  /** dt = 0, když hra stojí */
  update(now: number, dt: number, o: WreckEnv): void {
    this.clock += dt
    for (let i = this.list.length - 1; i >= 0; i--) {
      const w = this.list[i], g = w.a.group, d = o.cam.distanceTo(g.position)
      w.t += dt
      if (w.fort) this.crumble(w, now, dt)
      else {
        const k = w.t / w.T
        if (k >= 1.35) { this.drop(w); this.list.splice(i, 1); continue }
        this.sinkShip(w, now, dt, o.ocean, k)
        // plachty po ráně splasknou
        w.sh.trim = Math.max(0.2, w.sh.trim - dt * 0.12)
      }
      if (!g.visible) continue
      g.updateMatrixWorld()
      w.a.model?.update(w.sh, o.wind, now, dt, d, o.sun, o.sunCol)
      o.fires.update(w.sh, w.a, now, dt, d, true)
    }
    this.drift(o.ocean, dt)
  }

  private sinkShip(w: Wreck, now: number, dt: number, ocean: Ocean, k: number): void {
    const a = w.a, slow = Math.exp(-dt * 0.45)
    w.vx *= slow; w.vz *= slow; w.x += w.vx * dt; w.z += w.vz * dt
    const s = sinkPose(w.t, w.T, a.len, w.bow, w.side, this.pose), keep = Math.exp(-w.t * 0.5)
    const float_ = ocean.height(w.x, w.z) * 0.6 * (1 - smooth(0.3, 0.7, k)) * (1 - keep)
    a.group.position.set(w.x, s.y + w.y0 * keep + float_, w.z)
    a.group.rotation.set(s.roll + w.roll0 * keep, w.heading, s.pitch + w.pitch0 * keep, 'YXZ')
    a.group.visible = k < 1
    if (dt <= 0) return
    const fx = Math.cos(w.heading), fz = -Math.sin(w.heading), lead = w.bow ? 1 : -1
    // zpěněná voda kolem trupu, nejsilnější ve chvíli, kdy jde pod hladinu
    const boil = 0.35 + 1.0 * smooth(0.25, 0.7, k) - 1.25 * smooth(0.95, 1.35, k)
    for (w.foam += dt * 7 * boil * this.per; w.foam >= 1; w.foam--) {
      // plovoucí část se s ponorem zkracuje k vyčnívajícímu konci
      const f = rnd(-0.48 + 0.55 * smooth(0.3, 0.8, k) * (1 - smooth(0.85, 1, k)), 0.48) * -lead * a.len, b = rnd(-0.75, 0.75) * a.beam
      ocean.ring(w.x + fx * f - fz * b, w.z + fz * f + fx * b, rnd(0.4, 0.95) * a.beam, true)
    }
    // bubliny a vzduch vyražený z podpalubí
    for (w.bubbles += dt * 38 * Math.max(0, boil) * this.per; w.bubbles >= 1; w.bubbles--) {
      const f = rnd(-0.45, 0.45) * a.len * (1 - 0.4 * k), b = rnd(-0.6, 0.6) * a.beam
      const x = w.x + fx * f - fz * b, z = w.z + fz * f + fx * b, up = k > 0.55 ? rnd(2.5, 8) : rnd(1.2, 3.6)
      this.emit(now, x, ocean.height(x, z) - 0.2, z, rnd(-0.8, 0.8), up, rnd(-0.8, 0.8), rnd(0.6, 1.5), rnd(0.35, 0.7), rnd(0.9, 2.2), Kind.Spray, 0.4, 9.8, 0.15, 0, 0.6)
    }
    for (w.spill += dt * (k > 0.35 && k < 1.1 ? 3.2 : 0.5) * this.per; w.spill >= 1; w.spill--) this.scatter(w.x, w.z, a.len, a.beam, 1, now)
  }

  /** Pevnost: hradby se propadnou do vlastního prachu, skála zůstane. */
  private crumble(w: Wreck, now: number, dt: number): void {
    const k = smooth(0, 1, w.t / w.T), p = w.a.group.position
    w.a.model?.crumble(k)
    p.x = w.x + (k < 1 ? Math.sin(now * 61) * 0.35 * (1 - k) : 0)
    if (dt <= 0) return
    const smoke = w.t < w.T ? 26 : w.t < 50 ? 2.5 * (1 - w.t / 50) : 0
    for (w.foam += dt * smoke * this.per; w.foam >= 1; w.foam--) {
      const dusty = w.t < w.T
      this.emit(now, w.x + rnd(-50, 50), 14 + rnd(0, 34) * (1 - k), w.z + rnd(-36, 36), rnd(-5, 5), dusty ? rnd(1, 6) : rnd(3, 6), rnd(-5, 5),
        rnd(9, 16), rnd(6, 11), rnd(24, 40), Kind.Smoke, 0.5, -0.05, 0.6, dusty ? 0.42 : 1.15, dusty ? 0.92 : 0.55)
    }
    for (w.spill += dt * (w.t < w.T * 0.8 ? 40 : 0) * this.per; w.spill >= 1; w.spill--)
      this.emit(now, w.x + rnd(-48, 48), 16 + rnd(0, 30) * (1 - k), w.z + rnd(-36, 36), rnd(-14, 14), rnd(4, 18), rnd(-14, 14), rnd(1.6, 3.4), rnd(0.5, 1.5), 0.5, Kind.Splinter, 0.2, 9.8, 0, 1, 1)
  }

  private dust(p: THREE.Vector3, now: number): void {
    for (let i = 0; i < 80 * this.per; i++) {
      const a = rnd(0, 6.283), r = rnd(18, 62)
      this.emit(now, p.x + Math.cos(a) * r, rnd(10, 26), p.z + Math.sin(a) * r * 0.75, Math.cos(a) * rnd(3, 16), rnd(0, 7), Math.sin(a) * rnd(3, 16), rnd(9, 17), rnd(4, 8), rnd(26, 44), Kind.Smoke, 0.7, 0, 0.45, 0.45, 0.95, rnd(0, 1.8))
    }
  }

  private emit(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, r0: number, r1: number,
    kind: Kind, drag: number, g: number, wind: number, tint: number, alpha: number, delay = 0): void {
    const s = this.s
    s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz; s.life = life; s.r0 = r0; s.r1 = r1
    s.kind = kind; s.drag = drag; s.g = g; s.wind = wind; s.tint = tint; s.alpha = alpha; s.delay = delay
    this.fx.add(now, s)
  }

  // ---------- trosky na hladině ----------
  private scatter(x: number, z: number, len: number, beam: number, n: number, now: number): void {
    for (let i = 0; i < n; i++) {
      const kind = Math.random() < 0.7 ? 0 : 1, all = this.items, size = this.meshes[kind].count, base = kind ? this.meshes[0].count : 0
      const f = all[base + this.next[kind]++ % size]
      const a = rnd(0, 6.283), r = Math.sqrt(Math.random())
      f.on = true; f.born = this.clock; f.life = rnd(38, 65)
      f.x = x + Math.cos(a) * r * len * 0.42; f.z = z + Math.sin(a) * r * len * 0.42
      const out = rnd(0.3, 1.5); f.vx = Math.cos(a) * out; f.vz = Math.sin(a) * out
      f.yaw = rnd(0, 6.283); f.spin = rnd(-0.25, 0.25)
      const spar = Math.random() < 0.28
      if (kind === 0) { f.sx = rnd(1.4, 4.2); f.sy = rnd(0.12, 0.2); f.sz = rnd(0.3, 0.75) }
      else if (spar) { f.sx = rnd(0.14, 0.3) * len; f.sy = f.sz = Math.max(0.28, beam * 0.045) }
      else { f.sx = 1.25; f.sy = f.sz = 0.95 }
    }
    if (n > 2) this.emit(now, x, 1, z, 0, 3, 0, 1.2, 2, 5, Kind.Spray, 0.5, 6, 0.2, 0, 0.5)
  }

  private drift(ocean: Ocean, dt: number): void {
    let any = false
    for (const f of this.items) {
      if (!f.on) continue
      any = true
      const im = this.meshes[f.kind], age = this.clock - f.born
      if (age > f.life) { f.on = false; im.setMatrixAt(f.slot, this.m.makeScale(0, 0, 0)); im.instanceMatrix.needsUpdate = true; continue }
      const slow = Math.exp(-dt * 0.25)
      f.vx *= slow; f.vz *= slow; f.x += f.vx * dt; f.z += f.vz * dt; f.yaw += f.spin * dt
      const cs = Math.cos(f.yaw), sn = Math.sin(f.yaw), L = Math.min(3, f.sx * 0.5)
      const h = ocean.height(f.x, f.z), e = ocean.height(f.x + cs * L, f.z - sn * L)
      // vyplave, houpe se a nakonec nasákne a potopí se
      const y = h + f.sy * 0.12 - 1.6 * (1 - smooth(0, 0.8, age)) - 1.8 * smooth(f.life - 8, f.life, age)
      this.e.set(Math.sin(this.clock * 0.9 + f.seed) * 0.12, f.yaw, Math.atan2(e - h, L), 'YXZ')
      im.setMatrixAt(f.slot, this.m.compose(this.p.set(f.x, y, f.z), this.q.setFromEuler(this.e), this.sc.set(f.sx, f.sy, f.sz)))
      im.instanceMatrix.needsUpdate = true
    }
    for (const m of this.meshes) m.visible = any
  }
}
