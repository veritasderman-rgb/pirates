import { describe, it, expect } from 'vitest'
import { COOLDOWN, CUT, Director, pickYaw, SHOT, type Pose } from '../src/ui/three/director'
import { sinkPose, sinkTime } from '../src/ui/three/wreck'
import { FIRE_HULL, fireGoal, sideDamage, Wounds } from '../src/ui/three/damage'
import { boardingLive } from '../src/ui/three/boarding'
import { MODELS } from '../src/ui/three/ship-model'
import { sim } from '../src/sim/engine'
import { SCENARIOS } from '../src/data/missions'
import { BOARD_RANGE } from '../src/sim/constants'
import type { ShipState } from '../src/sim/types'

const base = (): Pose => ({ x: 0, z: 0, dist: 400, yaw: 3, pitch: 0.6, lookY: 5 })
const shot: Pose = { x: 200, z: -80, dist: 100, yaw: -3, pitch: 0.17, lookY: 9 }

describe('režisér filmových záběrů', () => {
  it('trvá 2,5–4 s, začne i skončí přesně v pohledu hráče', () => {
    expect(SHOT).toBeGreaterThanOrEqual(2.5); expect(SHOT).toBeLessThanOrEqual(4)
    const d = new Director()
    expect(d.request(shot, 10, 1, true)).toBe(true)
    const p = base(); expect(d.apply(p, 10)).toBe(0); expect(p).toEqual(base())
    const m = base(); expect(d.apply(m, 10 + SHOT / 2)).toBeCloseTo(1); expect(m.x).toBeCloseTo(200)
    const e = base(); d.apply(e, 10 + SHOT); expect(e).toEqual(base()); expect(d.running).toBe(false)
  })

  it('kamera nikde neskočí a otáčí se kratší cestou', () => {
    const d = new Director(); d.request(shot, 0, 1, true)
    let last = base()
    for (let t = 0; t <= SHOT + 0.1; t += 1 / 60) {
      const p = base(); d.apply(p, t)
      expect(Math.abs(p.yaw - last.yaw)).toBeLessThan(0.05)
      expect(Math.abs(p.x - last.x)).toBeLessThan(10)
      expect(Math.abs(p.yaw - 3)).toBeLessThan(0.6)   // z 3 do −3 je to 0,28 rad, ne 6
      last = p
    }
  })

  it('přeskočení vrátí pohled za zlomek vteřiny', () => {
    const d = new Director(); d.request(shot, 0, 1, true)
    expect(d.active(1.5)).toBe(true)
    d.skip(1.5)
    expect(d.active(1.5)).toBe(false); expect(d.running).toBe(true)
    const p = base(); d.apply(p, 1.5 + CUT + 0.01)
    expect(p).toEqual(base()); expect(d.running).toBe(false)
  })

  it('nechodí častěji než jednou za 20 s, ne při rychlém čase a ne, když je vypnutý', () => {
    const d = new Director()
    expect(d.request(shot, 0, 4, true)).toBe(false)
    expect(d.request(shot, 0, 1, false)).toBe(false)
    expect(d.request(shot, 0, 2, true)).toBe(true)
    d.apply(base(), SHOT + 1)
    expect(d.request(shot, COOLDOWN - 1, 1, true)).toBe(false)
    expect(d.request(shot, COOLDOWN + 1, 1, true)).toBe(true)
    d.reset()
    expect(d.request(shot, COOLDOWN + 2, 1, true)).toBe(true)   // nová bitva
  })

  it('vybere úhel nejblíž hráči a ustoupí překážce', () => {
    expect(pickYaw(0, 0.6, () => false)).toBeCloseTo(0.5)
    expect(pickYaw(0, 0.6, y => Math.abs(y - 0.5) < 0.01)).toBeCloseTo(-0.5)
    expect(pickYaw(0, 0.6, () => true)).toBeNull()
  })
})

describe('potápění', () => {
  for (const [id, { len }] of Object.entries(MODELS).filter(([, m]) => m.len < 100)) it(`${id} jde ke dnu 12–18 s a zmizí celá i se stěžni`, () => {
    const T = sinkTime(len), at = (t: number) => sinkPose(t, T, len, false, 1, { y: 0, pitch: 0, roll: 0 })
    expect(T).toBeGreaterThanOrEqual(12); expect(T).toBeLessThanOrEqual(18)
    expect(at(0).y).toBeCloseTo(0); expect(at(0).pitch).toBe(0); expect(at(0).roll).toBe(0)
    let last = 1
    for (let t = 0; t <= T; t += 0.1) { const y = at(t).y; expect(y).toBeLessThanOrEqual(last); last = y }
    const e = at(T)
    // nejvyšší bod: vrchol stěžně (asi délka trupu) nebo zvednutý konec
    expect(e.y + Math.cos(e.pitch) * Math.cos(e.roll) * len + Math.sin(e.pitch) * len * 0.15).toBeLessThan(0)
    expect(e.y + Math.sin(Math.abs(e.pitch)) * len * 0.75).toBeLessThan(0)
  })
  it('přídí nebo zádí napřed, náklon na zvolený bok', () => {
    const o = { y: 0, pitch: 0, roll: 0 }
    expect(sinkPose(9, 15, 40, true, -1, o).pitch).toBeLessThan(0); expect(o.roll).toBeLessThan(0)
    expect(sinkPose(9, 15, 40, false, 1, o).pitch).toBeGreaterThan(0); expect(o.roll).toBeGreaterThan(0)
  })
})

describe('poškození podle stavu simulace', () => {
  const ship = (): ShipState => { const s = structuredClone(sim.create(structuredClone(SCENARIOS.mission03)).ships[0]); s.hullMax = s.hull = 100; return s }
  const none = { port: 0, stbd: 0 }
  it('zdravá loď nemá díru, víc rozbitý je bok s horšími děly nebo víc zásahy', () => {
    const s = ship(), o = { port: 9, stbd: 9 }
    sideDamage(s, none, o); expect(o).toEqual({ port: 0, stbd: 0 })
    s.hull = 50; s.subsystems.gunsPort = 0.2
    sideDamage(s, none, o); expect(o.port).toBeGreaterThan(o.stbd); expect(o.stbd).toBeGreaterThan(0)
    s.subsystems.gunsPort = 1
    sideDamage(s, { port: 0, stbd: 9 }, o); expect(o.stbd).toBeGreaterThan(o.port)
  })
  it('díry během boje nemizí, po opravě ano', () => {
    const s = ship(), w = new Wounds()
    s.hull = 40; s.subsystems.gunsPort = 0.1
    const was = w.measure(s).port
    s.subsystems.gunsPort = 0.9; expect(w.measure(s).port).toBe(was)
    s.hull = 100; s.subsystems.gunsPort = 1; expect(w.measure(s).port).toBe(0)
  })
  it('hoří jen pod čtvrtinou trupu; oprava nebo kapitulace oheň uhasí', () => {
    const s = ship(), w = new Wounds()
    s.hull = FIRE_HULL * 100 + 1; expect(fireGoal(s)).toBe(0)
    s.hull = 10; expect(fireGoal(s)).toBeGreaterThan(0.45)
    for (let i = 0; i < 100; i++) w.burn(fireGoal(s), 0.1)
    expect(w.fire).toBeCloseTo(fireGoal(s))
    s.surrendered = true; for (let i = 0; i < 100; i++) w.burn(fireGoal(s), 0.1)
    expect(w.fire).toBeCloseTo(0)
  })
  it('lana háků jen při běžícím výsadku v dosahu', () => {
    const a = ship(), b = ship(); b.id = 99; b.pos = { x: a.pos.x + BOARD_RANGE - 5, y: a.pos.y }
    expect(boardingLive(a, b)).toBe(false)
    a.boardingTargetId = 99; expect(boardingLive(a, b)).toBe(true)
    b.pos.x += 20; expect(boardingLive(a, b)).toBe(false)
    a.grappled = true; expect(boardingLive(a, b)).toBe(true)
    b.boarded = true; expect(boardingLive(a, b)).toBe(false)
  })
})
