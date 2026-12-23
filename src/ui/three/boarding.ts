/**
 * Boj muže proti muži: háky s lany od zábradlí k zábradlí a mušketová palba.
 * Kreslí se, jen dokud v simulaci běží výsadek (`boardingTargetId`) v dosahu.
 */
import * as THREE from 'three'
import type { ShipState, SimState } from '../../sim/types'
import { BOARD_RANGE } from '../../sim/constants'
import { Kind, type Particles, type Spec } from './particles'

const ROPES = 6, SEGS = 9, PAIRS = 3
interface Side { group: THREE.Object3D; len: number; beam: number; model: { guns: { port: THREE.Vector3[] } } | null }

/** výsadek z lodi `from` právě probíhá a obě lodě jsou na dosah háků */
export function boardingLive(from: ShipState, to: ShipState | undefined): boolean {
  if (!to || from.boardingTargetId !== to.id || from.destroyed || from.surrendered || to.destroyed || to.boarded) return false
  return !!from.grappled || Math.hypot(from.pos.x - to.pos.x, from.pos.y - to.pos.y) <= BOARD_RANGE
}

const railOf = (a: Side): number => {
  let y = 0
  const g = a.model?.guns.port
  if (g) for (let i = 0; i < g.length; i++) y = Math.max(y, g[i].y)
  return (y || 3) + 1.7
}

export class Boarding {
  private ropes: THREE.InstancedMesh
  private hooks: THREE.InstancedMesh
  /** jak daleko už lana doletěla, podle útočící lodi */
  private grow = new Map<number, number>()
  private acc = 0
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private p = new THREE.Vector3(); private o = new THREE.Vector3(); private d = new THREE.Vector3()
  private inv = new THREE.Matrix4(); private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3()
  private X = new THREE.Vector3(1, 0, 0)
  private spec: Spec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, r0: 1, r1: 1, kind: Kind.Flash }

  constructor(scene: THREE.Scene, private fx: Particles, private low: boolean) {
    const rope = new THREE.CylinderGeometry(0.12, 0.12, 1, 5, 1, true).rotateZ(Math.PI / 2)
    this.ropes = new THREE.InstancedMesh(rope, new THREE.MeshStandardMaterial({ color: 0xb49a6a, roughness: 1 }), ROPES * SEGS * PAIRS)
    this.hooks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.34), new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.5, metalness: 0.6 }), ROPES * PAIRS)
    for (const m of [this.ropes, this.hooks]) { m.frustumCulled = false; m.count = 0; m.visible = false; scene.add(m) }
  }

  update(st: SimState, actor: (id: number) => Side | undefined, now: number, dt: number): void {
    let pairs = 0, n = 0, h = 0
    for (const from of st.ships) {
      const tid = from.boardingTargetId
      if (tid === undefined) { this.grow.delete(from.id); continue }
      let to: ShipState | undefined
      for (const s of st.ships) if (s.id === tid) to = s
      const A = actor(from.id), B = actor(tid)
      if (!to || !A || !B || pairs >= PAIRS || !boardingLive(from, to)) { this.grow.delete(from.id); continue }
      pairs++
      const g = Math.min(2, (this.grow.get(from.id) ?? 0) + dt / 1.5)
      this.grow.set(from.id, g)
      const ra = railOf(A), rb = railOf(B), span = Math.min(A.len * 0.7, B.len * 0.9)
      const sa = this.facing(A, B), sb = this.facing(B, A)
      this.inv.copy(B.group.matrixWorld).invert()
      for (let i = 0; i < ROPES; i++) {
        this.a.set(((i + 0.5) / ROPES - 0.5) * span, ra, sa * A.beam * 0.44).applyMatrix4(A.group.matrixWorld)
        // zachytí se tam, kde je druhá loď nejblíž, ale žádné dva háky na stejném místě
        this.b.copy(this.a).applyMatrix4(this.inv)
        this.b.set(Math.max(-0.42 + i * 0.015, Math.min(0.40 - i * 0.015, this.b.x / B.len + (i % 2 ? 0.03 : -0.03))) * B.len, rb - 0.3, sb * B.beam * 0.44).applyMatrix4(B.group.matrixWorld)
        const fly = Math.max(0, Math.min(1, g * 1.3 - i * 0.14)), L = this.a.distanceTo(this.b)
        if (fly <= 0) continue
        const sag = L * (fly < 1 ? -0.10 * (1 - fly) : 0.075 + 0.02 * Math.sin(now * 1.7 + i * 2))
        this.o.copy(this.a)
        for (let k = 1; k <= SEGS; k++) {
          const u = k / SEGS * fly
          this.p.lerpVectors(this.a, this.b, u); this.p.y -= sag * 4 * u * (1 - u)
          this.d.subVectors(this.p, this.o)
          const len = this.d.length() || 1e-3
          this.q.setFromUnitVectors(this.X, this.d.divideScalar(len))
          this.o.add(this.p).multiplyScalar(0.5)
          this.ropes.setMatrixAt(n++, this.m.compose(this.o, this.q, this.s.set(len * 1.03, 1, 1)))
          this.o.copy(this.p)
        }
        this.hooks.setMatrixAt(h++, this.m.compose(this.o, this.q, this.s.set(1.5, 1, 1)))
      }
      if (!to.surrendered && g > 0.7 && dt > 0) this.muskets(A, B, sa, sb, ra, rb, now, dt)
    }
    this.ropes.count = n; this.hooks.count = h
    this.ropes.visible = this.hooks.visible = n > 0
    if (n) this.ropes.instanceMatrix.needsUpdate = this.hooks.instanceMatrix.needsUpdate = true
  }

  /** kterým bokem je loď k druhé otočená (+1 pravobok) */
  private facing(a: Side, b: Side): number {
    this.inv.copy(a.group.matrixWorld).invert()
    return this.p.copy(b.group.position).applyMatrix4(this.inv).z >= 0 ? 1 : -1
  }

  private muskets(A: Side, B: Side, sa: number, sb: number, ra: number, rb: number, now: number, dt: number): void {
    for (this.acc = Math.min(4, this.acc + dt * (this.low ? 9 : 22)); this.acc >= 1; this.acc--) {
      const own = Math.random() < 0.5, S = own ? A : B, s = own ? sa : sb, r = own ? ra : rb
      this.p.set((Math.random() - 0.5) * 0.8 * S.len, r + Math.random() * 0.7, s * S.beam * (0.36 + Math.random() * 0.08)).applyMatrix4(S.group.matrixWorld)
      this.d.set((Math.random() - 0.5) * 0.4, 0.05, s).transformDirection(S.group.matrixWorld)
      this.shoot(now, Kind.Flash, 5, 0.13, 0.65, 1.25, 1, 0, 0)
      this.shoot(now, Kind.Spark, 40, 0.2, 0.16, 0.06, 1, 0, 0)
      this.shoot(now, Kind.Smoke, 9, 2.8 + Math.random() * 2.2, 0.4, 3.1, 0.8, 2.4, 0.6)
    }
  }
  private shoot(now: number, kind: Kind, v: number, life: number, r0: number, r1: number, alpha: number, drag: number, wind: number): void {
    const s = this.spec
    s.x = this.p.x + this.d.x * 0.6; s.y = this.p.y; s.z = this.p.z + this.d.z * 0.6
    s.vx = this.d.x * v; s.vy = this.d.y * v; s.vz = this.d.z * v
    s.kind = kind; s.life = life; s.r0 = r0; s.r1 = r1; s.alpha = alpha; s.drag = drag; s.wind = wind; s.g = 0; s.tint = 0
    this.fx.add(now, s)
  }
}
