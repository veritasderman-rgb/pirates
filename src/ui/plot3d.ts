/**
 * Plot3D — WebGL (three.js) pohled. Skládá moře, oblohu, lodě a efekty
 * (src/ui/three/) a implementuje stejné rozhraní jako 2D TacticalPlot, takže
 * se dá přepnout beze změny zbytku hry. Simulace o něm nic neví; vizuál se
 * mezi snapshoty extrapoluje.
 */
import * as THREE from 'three'
import type { Renderer } from './renderer'
import type { Island, ShipState, SimEvent, SimState, Vec2 } from '../sim/types'
import { SHIP_CLASSES } from '../data/defs'
import { RAKE_CONE } from '../sim/constants'
import { angleDiff } from '../sim/vec'
import { effectiveGuns, hitRadius } from '../sim/weapons'
import { hashNoise } from '../sim/rng'
import { storminess, windAt } from '../sim/wind'
import { lightFor, makeNoise, Sky, type Light } from './three/env'
import { Ocean } from './three/ocean'
import { Chart } from './three/chart'
import { Kind, Particles } from './three/particles'
import { faction, MODELS, preload, ShipModel, type Colours, type Faction } from './three/ship-model'
import { DamageFx, Wounds } from './three/damage'
import { Wrecks, type WreckEnv } from './three/wreck'
import { Boarding } from './three/boarding'
import { Director, MAX_COMPRESSION, pickYaw, type Pose } from './three/director'
import { blocksLine, onLand } from '../sim/terrain'
import { deviceTier } from './mobile'
import { SimView } from './sim-view'

const DIST_MIN = 45, DIST_MAX = 4200

const SIDE_COL: Record<string, number> = {
  player: 0x4fd0e0, enemy: 0xe06a44, neutral: 0xd8c24f,
}
const colorFor = (side: string): number => SIDE_COL[side] ?? 0xcfeef2
const rnd = (a: number, b: number): number => a + Math.random() * (b - a)

/** Kvalita: počítač naplno, telefon bez stínů a s jednodušší vodou. `?q=high|low` ji zamkne. */
interface Quality { ratio: number; shadows: boolean; water: 'high' | 'low'; lod: number; smoke: number; locked: boolean }
function pickQuality(): Quality {
  const q = new URLSearchParams(location.search).get('q')
  const dpr = window.devicePixelRatio || 1
  const low = q === 'low' || (q !== 'high' && deviceTier() === 'phone')
  return low
    ? { ratio: Math.min(1.25, dpr), shadows: false, water: 'low', lod: 70, smoke: 0.55, locked: q !== null }
    : { ratio: Math.min(2, dpr), shadows: true, water: 'high', lod: 190, smoke: 1, locked: q !== null }
}

/** Loď ve scéně: model z Blenderu, nebo zástupná geometrie. */
interface Actor {
  group: THREE.Group; model: ShipModel | null; stand: THREE.Group | null
  side: string; classId: string; len: number; beam: number
  pitch: number; roll: number; y: number
  /** zákmit trupu po vlastní salvě (rad, rad/s) */
  kick: number; kickV: number
  wounds: Wounds
  /** kreslí se jen z paměti hlídky; její zkázu nikdo nevidí */
  ghost: boolean
  /** shadery modelu se překládají stranou, do té doby je vidět zástupná loď */
  warming: boolean
}

export class Plot3D implements Renderer {
  selectedId: number | null = null
  targetId: number | null = null
  compression = 1

  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private raycaster = new THREE.Raycaster()
  private q = pickQuality()

  private state: SimState | null = null
  private dist = 170
  /** otočení kamery kolem cíle a ruční sklon (null = podle vzdálenosti) */
  private yaw = 0.6
  private pitchOff = 0
  private camTarget = new THREE.Vector3()
  /** kam kamera dojíždí po přepnutí pohledu shora; ruční zásah přejezd zruší */
  private glide: { dist: number; yaw: number; pitchOff: number } | null = null
  private beforeTop: { dist: number; yaw: number; pitchOff: number } | null = null
  private followId: number | null = null
  private userPanned = false
  private view = new SimView()
  private raf = 0
  private t0 = performance.now()
  private lastT = 0

  private actors = new Map<number, Actor>()
  private light!: Light
  private noise = makeNoise()
  private sky: Sky | null = null
  private ocean: Ocean | null = null
  private fx: Particles
  private chart: Chart
  private sun = new THREE.DirectionalLight(0xffffff, 1)
  private hemi = new THREE.HemisphereLight(0xffffff, 0x1f4a60, 1)
  private muzzle = new THREE.PointLight(0xff9a40, 0, 160, 1.6)
  private ambient = new THREE.Color()
  private windV = new THREE.Vector3()
  private storm = 0
  private rain!: THREE.LineSegments
  private rainDrops: { x: number; z: number; y: number; len: number }[] = []

  private shot!: THREE.InstancedMesh
  /** odstup koule od společného bodu výstřelu ze simulace k jejímu dělu */
  private ballOff = new Map<number, { x: number; z: number; t: number; delay: number }>()
  private seenBalls = new Set<number>()

  // poškození, vraky, boarding a filmové záběry
  private damage: DamageFx
  private wrecks: Wrecks
  private env: WreckEnv | null = null
  private boarding: Boarding
  private director = new Director()
  private shotOf: number | null = null
  private pose: Pose = { x: 0, z: 0, dist: 0, yaw: 0, pitch: 0, lookY: 0 }
  private own: { x: number; z: number; dist: number; yaw: number } = { x: 0, z: 0, dist: 0, yaw: 0 }
  private filming = 0
  private afterShotCb: (() => void) | null = null
  /** kdo na koho posílá výsadek a pod čí vlajkou obsazená loď skončila */
  private raider = new Map<number, Faction>()
  private captor = new Map<number, Faction>()
  private held = new Set<number>()

  private frames = 0
  private spent = 0
  private worst = 0
  /** nejkratší rozestup snímků (ms): kdo neudrží 60, jede rovnoměrně 30 */
  private pace = 0
  private lastDraw = 0
  private calmSince = 0
  private meter: HTMLElement | null = null

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(this.q.ratio)
    this.renderer.shadowMap.enabled = this.q.shadows
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.scene.fog = new THREE.Fog(0x8fbdcf, 1500, 7600)
    this.camera = new THREE.PerspectiveCamera(42, 1, 2, 12000)

    this.sun.castShadow = this.q.shadows
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0006
    this.sun.shadow.normalBias = 0.12
    this.scene.add(this.sun, this.sun.target, this.hemi, this.muzzle)

    // šikmé vyhlazení textury čte každý bod vody až 4×; telefon si vystačí bez něj
    if (this.q.water === 'low') this.noise.anisotropy = 1
    this.fx = new Particles(this.q.water === 'high' ? 5000 : 2200, this.noise)
    this.scene.add(this.fx.mesh)
    this.shot = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5, metalness: 0.4 }), 256)
    this.shot.count = 0
    this.shot.frustumCulled = false
    this.scene.add(this.shot)
    this.buildRain()
    this.chart = new Chart(this.scene, canvas.parentElement ?? document.body)
    const low = this.q.water === 'low'
    this.damage = new DamageFx(this.scene, this.fx, low)
    this.wrecks = new Wrecks(this.scene, this.fx, low)
    this.boarding = new Boarding(this.scene, this.fx, low)

    this.resize()
    // na výšku drženém telefonu začni dál, ať se loď vejde celá
    this.dist *= Math.min(2, Math.max(1, 1.05 / this.camera.aspect))
    window.addEventListener('resize', () => { this.resize(); this.calmSince = 0 })
    if (new URLSearchParams(location.search).has('fps')) {
      this.meter = document.createElement('div')
      this.meter.style.cssText = 'position:fixed;left:6px;top:50%;z-index:60;pointer-events:none;font:11px monospace;white-space:pre;color:#fff;background:#000a;padding:4px 6px'
      document.body.appendChild(this.meter)
    }
    this.bindSkip()
    this.bindInput()
  }

  private now(): number { return (performance.now() - this.t0) / 1000 }

  /** Moře a obloha vznikají až s první zprávou ze simulace (denní doba, vítr, mělčiny). */
  private buildWorld(st: SimState): void {
    this.light = lightFor(st.scenarioId)
    const l = this.light
    this.sky = new Sky(this.noise, l)
    this.scene.add(this.sky.mesh)
    this.ocean = new Ocean(this.sky.uniforms, this.noise, st.islands, st.windCfg.baseDir, this.q.water)
    this.ocean.setWind(st.wind.speed, st.wind.dir, true)
    this.scene.add(this.ocean.mesh)
    this.renderer.toneMappingExposure = l.exposure
    this.storm = storminess(st.wind.speed)
    this.sky.setStorm(this.storm)
    // odrazová mapa pro lodě z téže oblohy
    const pm = new THREE.PMREMGenerator(this.renderer)
    const env = new THREE.Scene(); env.add(this.sky.mesh)
    this.scene.environment = pm.fromScene(env, 0.02, 1, 9000).texture
    this.scene.add(this.sky.mesh)
    pm.dispose()
    this.buildIslands(st.islands, st.ships.filter(q => SHIP_CLASSES[q.classId]?.hullCode === 'FORT').map(q => q.pos))
  }

  // ---------- efekty ----------
  /** Salva: záblesky postupně po boku od přídě k zádi, kouř unáší vítr. */
  private broadside(e: SimEvent, st: SimState): void {
    const now = this.now()
    const sh = st.ships.find(s => s.id === e.shipId)
    const a = e.shipId !== undefined ? this.actors.get(e.shipId) : undefined
    const dir = e.dir ?? 0, count = e.count ?? 6
    const ox = Math.cos(dir), oz = -Math.sin(dir)
    const muzzles: THREE.Vector3[] = []
    const rel = sh ? angleDiff(dir, sh.heading) : 0
    const chaser = Math.abs(rel) < 0.6 || Math.abs(rel) > 2.5
    if (a && sh) {
      a.group.updateMatrixWorld()
      if (a.model && a.model.ready) {
        const g = a.model.guns
        const row = chaser ? [Math.abs(rel) < 0.6 ? g.bow : g.stern] : rel > 0 ? g.port : g.stbd
        for (let i = 0; i < count; i++) {
          const v = row[Math.min(row.length - 1, Math.floor((i + 0.5) / count * row.length))]
          muzzles.push(a.model.group.localToWorld(v.clone()))
        }
      } else {
        const fx = Math.cos(sh.heading), fz = -Math.sin(sh.heading)
        for (let i = 0; i < count; i++) {
          const f = (0.5 - (i + 0.5) / count) * a.len * 0.75
          const s = chaser ? a.len * 0.5 : a.beam * 0.5
          muzzles.push(new THREE.Vector3(a.group.position.x + (chaser ? 0 : fx * f) + ox * s, a.group.position.y + 2.6, a.group.position.z + (chaser ? 0 : fz * f) + oz * s))
        }
      }
    }
    if (!muzzles.length) for (let i = 0; i < Math.min(8, count); i++) muzzles.push(new THREE.Vector3((e.pos?.x ?? 0) + ox * 8, 3, -(e.pos?.y ?? 0) + oz * 8))

    const step = Math.min(0.085, 1.15 / muzzles.length)
    muzzles.forEach((m, i) => {
      const delay = i * step + rnd(0, 0.03)
      this.fx.add(now, { x: m.x + ox * 1.2, y: m.y, z: m.z + oz * 1.2, vx: ox * 20, vy: 0, vz: oz * 20, delay, life: 0.16, r0: 2.4, r1: 5.2, kind: Kind.Flash, drag: 6 })
      this.fx.add(now, { x: m.x + ox * 3.5, y: m.y, z: m.z + oz * 3.5, vx: ox * 46, vy: 0, vz: oz * 46, delay, life: 0.13, r0: 1.6, r1: 3.2, kind: Kind.Flash, drag: 5 })
      for (let j = 0; j < 4; j++) this.fx.add(now, { x: m.x, y: m.y, z: m.z, vx: ox * rnd(30, 62) + rnd(-7, 7), vy: rnd(-3, 7), vz: oz * rnd(30, 62) + rnd(-7, 7), delay, life: rnd(0.25, 0.6), r0: 0.16, r1: 0.05, kind: Kind.Spark, drag: 2.4, g: 8 })
      const puffs = Math.max(3, Math.round(8 * this.q.smoke))
      for (let j = 0; j < puffs; j++) {
        const v = 6 + j / puffs * 62 * rnd(0.85, 1.15)
        this.fx.add(now, {
          x: m.x + rnd(-0.4, 0.4), y: m.y + rnd(-0.3, 0.3), z: m.z + rnd(-0.4, 0.4),
          vx: ox * v + rnd(-2, 2), vy: rnd(0.2, 1.7), vz: oz * v + rnd(-2, 2),
          delay: delay + j * 0.012, life: rnd(6, 10.5), r0: rnd(1.0, 1.7), r1: rnd(7, 12.5), kind: Kind.Smoke, drag: 2.4, wind: 0.72, g: -0.12, alpha: 0.78,
        })
      }
    })
    if (a) a.kickV += (chaser ? 0.01 : 0.012 * count / 3) * (rel > 0 ? 1 : -1)
    this.muzzle.position.copy(muzzles[muzzles.length >> 1]).add(new THREE.Vector3(ox * 8, 3, oz * 8))
    this.muzzleUntil = now + muzzles.length * step + 0.12
    this.assignBalls(st, e, muzzles, step)
  }
  private muzzleUntil = 0

  /** Koule vzniknou v simulaci v jednom bodě; na pohled každá vyletí ze svého děla. */
  private assignBalls(st: SimState, e: SimEvent, muzzles: THREE.Vector3[], step: number): void {
    const fresh = st.balls.filter(b => b.side === e.side && !this.seenBalls.has(b.id) && !this.ballOff.has(b.id)
      && e.pos && Math.hypot(b.pos.x - e.pos.x, b.pos.y - e.pos.y) < 420).slice(0, muzzles.length)
    const now = this.now()
    fresh.forEach((b, i) => {
      const age = Math.max(0, st.t - e.t)
      const x0 = b.pos.x - b.vel.x * age, z0 = -(b.pos.y - b.vel.y * age)
      this.ballOff.set(b.id, { x: muzzles[i].x - x0, z: muzzles[i].z - z0, t: now, delay: i * step })
    })
  }

  /** Zásah trupu: třísky a prach z místa dopadu; při palbě podél osy celou palubou. */
  private hit(e: SimEvent, st: SimState): void {
    const sh = st.ships.find(s => s.id === e.shipId), a = sh && this.actors.get(sh.id)
    if (!sh || !a) return
    const now = this.now()
    const d = e.dir ?? 0, ux = Math.cos(d), uz = -Math.sin(d)
    const along = Math.abs(angleDiff(d, sh.heading)), raked = along < RAKE_CONE || along > Math.PI - RAKE_CONE
    const hx = Math.cos(sh.heading), hz = -Math.sin(sh.heading)
    const c = a.group.position
    const burst = (x: number, y: number, z: number, n: number, k: number, delay: number): void => {
      this.fx.add(now, { x, y, z, vx: 0, vy: 1, vz: 0, delay, life: 0.09, r0: 0.5 * k, r1: 1.1 * k, kind: Kind.Flash, alpha: 0.4 })
      for (let i = 0; i < n * this.q.smoke; i++) this.fx.add(now, {
        x, y, z, vx: -ux * rnd(-4, 14) + rnd(-9, 9), vy: rnd(4, 19) * k, vz: -uz * rnd(-4, 14) + rnd(-9, 9),
        delay, life: rnd(1.2, 3), r0: rnd(0.14, 0.52), r1: 0.2, kind: Kind.Splinter, drag: 0.5, g: 9.8,
      })
      for (let i = 0; i < 2; i++) this.fx.add(now, { x, y, z, vx: -ux * 5 + rnd(-3, 3), vy: rnd(1, 4), vz: -uz * 5 + rnd(-3, 3), delay, life: rnd(1.6, 3.4), r0: 0.9, r1: 5 * k, kind: Kind.Smoke, drag: 1.8, wind: 0.7, tint: 0.5, alpha: 0.55 })
    }
    if (raked) {
      // koule proletí loď po délce: vlna třísek od konce ke konci
      const s = along < Math.PI / 2 ? 1 : -1, h = rnd(-0.3, 0.3) * a.beam
      for (let i = 0; i < 6; i++) {
        const f = (-0.46 + i / 5 * 0.92) * a.len * s
        burst(c.x + hx * f - hz * h, c.y + rnd(3.4, 6), c.z + hz * f + hx * h, i === 0 ? 20 : 13, i === 0 ? 1.5 : 1.15, i * 0.045)
      }
    } else {
      const f = rnd(-0.42, 0.42) * a.len
      const side = Math.sin(angleDiff(d, sh.heading)) > 0 ? 1 : -1   // koule letí na levobok → zasáhla pravobok
      // boční vektor pravoboku v three: (−hz, hx)
      const b = a.beam * 0.5 * side
      if (side > 0) a.wounds.hits.stbd++; else a.wounds.hits.port++
      burst(c.x + hx * f - hz * b, c.y + rnd(1.2, 4.6), c.z + hz * f + hx * b, 18, 1.1, 0)
    }
  }

  /** Dopad do vody: gejzír a kruh pěny. */
  private splash(p: Vec2): void {
    const now = this.now(), x = p.x, z = -p.y, y = this.ocean?.height(x, z) ?? 0
    for (let i = 0; i < 11; i++) {
      const k = i / 11
      this.fx.add(now, { x: x + rnd(-0.5, 0.5), y, z: z + rnd(-0.5, 0.5), vx: rnd(-1.5, 1.5) * (1 + k), vy: 8 + k * 13, vz: rnd(-1.5, 1.5) * (1 + k), life: rnd(1.3, 2.3), r0: 0.7, r1: rnd(1.4, 2.8), kind: Kind.Spray, g: 9.8, drag: 0.25, wind: 0.2, alpha: 0.8 })
    }
    this.ocean?.ring(x, z, 6)
  }

  private sink(e: SimEvent): void {
    const sunk = this.state?.ships.find(s => s.id === e.shipId)
    if (!e.pos || SHIP_CLASSES[sunk?.classId ?? '']?.hullCode === 'FORT') return   // pevnost má vlastní prach
    const now = this.now(), x = e.pos.x, z = -e.pos.y
    for (let i = 0; i < 6; i++) this.fx.add(now, { x: x + rnd(-8, 8), y: 3 + i, z: z + rnd(-8, 8), vx: rnd(-4, 4), vy: 5, vz: rnd(-4, 4), delay: i * 0.09, life: 0.5, r0: 5, r1: 13, kind: Kind.Flash })
    for (let i = 0; i < 60; i++) this.fx.add(now, { x: x + rnd(-12, 12), y: 4, z: z + rnd(-12, 12), vx: rnd(-15, 15), vy: rnd(6, 26), vz: rnd(-15, 15), life: rnd(1.6, 3.6), r0: rnd(0.3, 0.8), r1: 0.3, kind: Kind.Splinter, g: 9.8, drag: 0.3 })
    for (let i = 0; i < 26; i++) this.fx.add(now, { x: x + rnd(-10, 10), y: 3, z: z + rnd(-10, 10), vx: rnd(-3, 3), vy: rnd(2, 8), vz: rnd(-3, 3), delay: rnd(0, 1.5), life: rnd(7, 13), r0: 3, r1: rnd(11, 19), kind: Kind.Smoke, drag: 0.7, wind: 0.75, tint: 0.8, alpha: 0.65 })
    for (let i = 0; i < 5; i++) this.ocean?.ring(x + rnd(-12, 12), z + rnd(-12, 12), 14)
  }

  /** Příďová tříšť v plné rychlosti. */
  private ambientFx(sh: ShipState, a: Actor, v: number): void {
    const now = this.now()
    const hx = Math.cos(sh.heading), hz = -Math.sin(sh.heading), c = a.group.position
    if (v > 6 && Math.random() < 0.28 * this.q.smoke * (v / 14)) {
      const s = Math.random() < 0.5 ? 1 : -1
      this.fx.add(now, { x: c.x + hx * a.len * 0.45, y: 0.6, z: c.z + hz * a.len * 0.45, vx: hx * v * 0.6 - hz * s * rnd(2, 5), vy: rnd(2, 5), vz: hz * v * 0.6 + hx * s * rnd(2, 5), life: rnd(0.8, 1.4), r0: 0.4, r1: 1.7, kind: Kind.Spray, g: 9.8, wind: 0.3, drag: 0.5, alpha: 0.45 })
    }
  }

  private syncBalls(st: SimState): void {
    const now = this.now(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3()
    const X = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3()
    let n = 0
    const alive = new Set<number>()
    for (const b of st.balls) {
      alive.add(b.id)
      const off = this.ballOff.get(b.id)
      const age = off ? now - off.t : 9
      if (off && age < off.delay * 0.5) continue
      if (n >= 256) break
      // k cíli se salva sbíhá jen zčásti, ať nedopadne do jednoho místa
      const w = off ? Math.max(0.35, 1 - age / 1.6) : 0
      const r = this.view.ball(b)
      p.set(r.x + (off?.x ?? 0) * w, Math.min(4.2, 0.2 + b.range * 0.028), -r.y + (off?.z ?? 0) * w)
      dir.set(b.vel.x, 0, -b.vel.y).normalize()
      q.setFromUnitVectors(X, dir)
      const thin = b.shot === 'grape' ? 0.12 : 0.24
      s.set(b.shot === 'chain' ? 0.7 : 0.6, thin, b.shot === 'chain' ? 0.7 : thin)
      this.shot.setMatrixAt(n++, m.compose(p, q, s))
    }
    this.shot.count = n
    this.shot.instanceMatrix.needsUpdate = true
    this.seenBalls = alive
    for (const id of this.ballOff.keys()) if (!alive.has(id)) this.ballOff.delete(id)
  }

  /** Déšť jako úsečky padající kolem kamery (viditelný jen za bouřky). */
  private buildRain(): void {
    const N = 900
    const pos = new Float32Array(N * 2 * 3)
    for (let i = 0; i < N; i++) {
      this.rainDrops.push({ x: (Math.random() - 0.5) * 700, z: (Math.random() - 0.5) * 700, y: Math.random() * 500, len: 8 + Math.random() * 8 })
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const mat = new THREE.LineBasicMaterial({ color: 0xcfe0e8, transparent: true, opacity: 0.35, fog: true })
    this.rain = new THREE.LineSegments(geo, mat)
    this.rain.frustumCulled = false
    this.rain.visible = false
    this.scene.add(this.rain)
  }

  private resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
    this.chart.resize(w, h)
  }

  // ---------- world (x,y sever) → three (x,0,-y) ----------
  private w3(p: Vec2, y = 0): THREE.Vector3 { return new THREE.Vector3(p.x, y, -p.y) }
  /** poloha lodi — `this.state` už ji nese plynulou (viz SimView) */
  private rpos(o: { pos: Vec2 }): Vec2 { return o.pos }

  // ---------- Renderer API ----------
  setState(state: SimState): void {
    const now = performance.now()
    if (this.state && this.state.scenarioId !== state.scenarioId) this.calmSince = 0
    if (this.state && (this.state.scenarioId !== state.scenarioId || state.t < this.state.t)) this.newBattle()
    this.view.push(state, this.compression || 0, now)
    this.state = this.view.at(this.compression || 0, now)
    if (this.followId === null) {
      const own = state.ships.find(s => s.side === 'player' && !s.destroyed)
      if (own) { this.followId = own.id; this.selectedId = own.id; this.camTarget.copy(this.w3(own.pos)) }
    }
    if (!this.ocean) this.buildWorld(state)
    for (const e of state.events) {
      if (!e.pos) continue
      if (e.kind === 'gunFire') this.broadside(e, state)
      else if (e.kind === 'ballMiss') this.splash(e.pos)
      else if (e.kind === 'ballHit') this.hit(e, state)
      else if (e.kind === 'shipDestroyed') { this.sink(e); this.film(e, state) }
      else if (e.kind === 'board') {
        const winner = this.raider.get(e.shipId ?? -1)
        if (winner && e.shipId !== undefined) this.captor.set(e.shipId, winner)
        this.film(e, state)
      }
    }
    // kdo právě lodi obsazuje: po úspěchu simulace záměr smaže
    this.raider.clear()
    for (const s of state.ships) if (s.boardingTargetId !== undefined) this.raider.set(s.boardingTargetId, faction(s.side, s.classId))
  }

  private newBattle(): void {
    this.wrecks.clear(); this.director.reset(); this.captor.clear(); this.raider.clear()
    this.shotOf = null
  }

  /** Vlajka na zádi: vlastní, bílá po kapitulaci, vítězova po obsazení. */
  private colours(sh: ShipState, classId: string): Colours {
    if (sh.boarded) return this.captor.get(sh.id) ?? (sh.side === 'player' ? 'castilla' : 'albion')
    return sh.surrendered ? 'bila' : faction(sh.side, classId)
  }

  // ---------- filmové záběry ----------
  /** Obsazená loď a potopení velké nepřátelské nebo vlastní vlajkové lodi stojí za záběr. */
  private film(e: SimEvent, st: SimState): void {
    const sh = st.ships.find(s => s.id === e.shipId), a = sh && this.actors.get(sh.id)
    if (!sh || !a || a.ghost || this.held.size || document.querySelector('.overlay, .entry, .intro')) return
    const flagship = sh.side === 'player' && sh.doctrine === 'player'
    const worth = e.kind === 'board' ? e.side === 'player' || sh.side === 'player' : flagship || (sh.side === 'enemy' && a.len >= 28)
    if (!worth) return
    const c = a.group.position, tall = this.camera.aspect < 1 ? 1.45 : 1
    const dist = Math.min(300, a.len * 2.1 + 16) * tall, pitch = 0.17
    const yaw = pickYaw(sh.heading, this.yaw, y => {
      const dx = Math.sin(y), dz = Math.cos(y), at = { x: c.x + dx * dist, y: -(c.z + dz * dist) }
      if (a.len < 100 && (onLand(st, at) || blocksLine(st, at, { x: c.x, y: -c.z }))) return true
      for (const [id, o] of this.actors) {
        if (id === sh.id) continue
        const ox = o.group.position.x - c.x, oz = o.group.position.z - c.z, along = ox * dx + oz * dz
        if (along > a.beam && along < dist + o.len && Math.abs(ox * dz - oz * dx) < o.len * 0.55) return true
      }
      return false
    })
    if (yaw === null) return
    if (this.director.request({ x: c.x, z: c.z, dist, yaw, pitch, lookY: a.len * 0.2 }, this.now(), this.compression)) this.shotOf = sh.id
  }

  /** zavolá `cb`, až žádný záběr neběží (hned, když žádný není) */
  afterShot(cb: () => void): void {
    if (!this.director.running) { cb(); return }
    this.afterShotCb = cb
    // skrytá karta nekreslí: na výsledek se nesmí čekat donekonečna
    window.setTimeout(() => this.shotDone(), 6000)
  }
  private shotDone(): void { const cb = this.afterShotCb; this.afterShotCb = null; cb?.() }

  /**
   * Ťuknutí, klávesa nebo tažení záběr přeskočí. Gesto na mapě se přitom celé
   * spolkne, jinak by na jeho konci hra zadala kurz do míst, kam hráč nemířil.
   */
  private bindSkip(): void {
    const eaten = new Set<number>()
    const stop = (e: Event): void => { e.stopImmediatePropagation() }
    window.addEventListener('pointerdown', e => {
      const on = this.director.active(this.now())
      if (on) this.director.skip(this.now())
      if (e.target !== this.canvas) return
      if (on || eaten.size) { eaten.add(e.pointerId); stop(e) } else this.held.add(e.pointerId)
    }, true)
    window.addEventListener('pointermove', e => { if (eaten.has(e.pointerId)) stop(e) }, true)
    for (const k of ['pointerup', 'pointercancel'] as const) window.addEventListener(k, e => {
      this.held.delete(e.pointerId)
      if (eaten.delete(e.pointerId)) stop(e)
    }, true)
    const skip = (): void => this.director.skip(this.now())
    window.addEventListener('keydown', skip, true)
    this.canvas.addEventListener('wheel', skip, { capture: true, passive: true })
  }

  start(): void {
    const loop = (): void => {
      this.raf = requestAnimationFrame(loop)
      const now = performance.now()
      if (now - this.lastDraw < this.pace - 4 || this.covered(now)) return
      this.lastDraw = now
      this.render()
    }
    this.raf = requestAnimationFrame(loop)
  }
  stop(): void { cancelAnimationFrame(this.raf) }

  /**
   * Pod otevřeným oknem (briefing, mapa kampaně, výsledek) scéna po načtení
   * zamrzne: hra stejně stojí a menu dostane celý výkon telefonu.
   */
  private covered(now: number): boolean {
    if (!document.querySelector('.overlay, .entry, .intro')) { this.calmSince = 0; return false }
    if (!this.ocean || [...this.actors.values()].some(a => a.model && a.stand)) { this.calmSince = 0; return false }
    if (!this.calmSince) this.calmSince = now
    return now - this.calmSince > 600
  }
  follow(id: number | null): void { this.followId = id; this.userPanned = false }

  zoomStep(factor: number): void {
    this.glide = null
    this.dist = Math.min(DIST_MAX, Math.max(DIST_MIN, this.dist / factor))
  }
  panByScreen(dxPx: number, dyPx: number): void {
    this.userPanned = true
    const h = this.canvas.clientHeight
    const wpp = (2 * this.dist * Math.tan((this.camera.fov * Math.PI / 180) / 2)) / h
    // posun po hladině podle natočení kamery, ať mapa jede za prstem
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw)
    const fy = dyPx * wpp / Math.max(0.35, Math.sin(this.pitch()))
    this.camTarget.x -= dxPx * wpp * rx + fy * -rz
    this.camTarget.z -= dxPx * wpp * rz + fy * rx
  }
  orbit(yaw: number, pitch: number): void {
    this.glide = null
    this.yaw += yaw
    this.pitchOff = Math.max(-0.9, Math.min(0.9, this.pitchOff + pitch))
  }
  toggleTop(): void {
    if (this.beforeTop) { this.glide = this.beforeTop; this.beforeTop = null; return }
    this.beforeTop = { dist: this.dist, yaw: this.yaw, pitchOff: this.pitchOff }
    // nejbližší celá otočka, ať se kamera netočí dokola
    this.glide = { dist: 1500 * Math.min(1.6, Math.max(1, 0.9 / this.camera.aspect)), yaw: Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI, pitchOff: 0.4 }
  }
  recenter(): void {
    this.userPanned = false
    this.pitchOff = this.beforeTop ? 0.4 : 0
    const f = this.state?.ships.find(s => s.id === this.followId)
    if (f) { const p = this.w3(this.rpos(f)); this.camTarget.set(p.x, 0, p.z) }
  }

  /** Sklon nad obzorem: zblízka pohled přes palubu, zdálky mapa shora. */
  private pitch(): number {
    const k = Math.max(0, Math.min(1, Math.log(this.dist / 90) / Math.log(1500 / 90)))
    return Math.max(0.10, Math.min(1.45, 0.34 + k * 0.78 + this.pitchOff))
  }

  private ray(sx: number, sy: number): void {
    const ndc = new THREE.Vector2((sx / this.canvas.clientWidth) * 2 - 1, -(sy / this.canvas.clientHeight) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
  }

  /** obrazovka → svět přes průsečík s hladinou y=0 (nad obzorem daleký bod tím směrem) */
  s2w(sx: number, sy: number): Vec2 {
    this.ray(sx, sy)
    const r = this.raycaster.ray
    const t = r.direction.y < -0.004 ? Math.min(9000, -r.origin.y / r.direction.y) : 9000
    return { x: r.origin.x + r.direction.x * t, y: -(r.origin.z + r.direction.z * t) }
  }

  /** Loď pod kurzorem: kvádr kolem lodi, zdálky zvětšený, aby šel trefit i prstem. */
  pick(sx: number, sy: number): number | null {
    if (!this.state) return null
    this.ray(sx, sy)
    let best: number | null = null, bd = Infinity
    const box = new THREE.Box3(), inv = new THREE.Matrix4(), ray = new THREE.Ray(), hit = new THREE.Vector3()
    for (const [id, a] of this.actors) {
      if (!a.group.visible) continue
      const d = this.camera.position.distanceTo(a.group.position)
      const pad = d * 0.022
      box.min.set(-a.len * 0.55 - pad, -4 - pad, -a.beam * 0.6 - pad)
      box.max.set(a.len * 0.75 + pad, a.len * 0.95 + pad, a.beam * 0.6 + pad)
      // vlastní vybraná loď zblízka zabírá půl obrazu: ťuknutí na vodu za plachtami má být kurz
      if (id === this.selectedId && d < 700) { box.min.set(-a.len * 0.5, -2, -a.beam * 0.5); box.max.set(a.len * 0.5, 7, a.beam * 0.5) }
      a.group.updateMatrixWorld()
      ray.copy(this.raycaster.ray).applyMatrix4(inv.copy(a.group.matrixWorld).invert())
      if (ray.intersectBox(box, hit) && d < bd) { bd = d; best = id }
    }
    return best
  }

  // ---------- islands ----------
  /** forts = pevnosti; kopec pod nimi se srovná, ať z něj nekouká jen maják */
  private buildIslands(islands: Island[], forts: Vec2[]): void {
    const near = (x: number, y: number): number => Math.min(1e9, ...forts.map(f => Math.hypot(f.x - x, f.y - y)))
    for (const isl of islands) {
      if (isl.poly.length < 3) continue
      const grp = new THREE.Group()
      // centroid + poloměr
      let cx = 0, cy = 0
      for (const p of isl.poly) { cx += p.x; cy += p.y }
      cx /= isl.poly.length; cy /= isl.poly.length
      let r = 0
      for (const p of isl.poly) r += Math.hypot(p.x - cx, p.y - cy)
      r /= isl.poly.length

      if (isl.kind === 'reef') continue   // mělčinu kreslí voda (barva a příboj)

      // pláž (o něco větší, písek)
      const beach = new THREE.Mesh(
        (() => { const g = new THREE.ShapeGeometry(this.islandShape(isl.poly, cx, cy, 1.1)); g.rotateX(-Math.PI / 2); return g })(),
        new THREE.MeshStandardMaterial({ color: 0xb9a678, roughness: 1 }))
      beach.position.y = 0.3; grp.add(beach)
      // travnatý podklad
      const grass = new THREE.Mesh(
        (() => { const g = new THREE.ShapeGeometry(this.islandShape(isl.poly)); g.rotateX(-Math.PI / 2); return g })(),
        new THREE.MeshStandardMaterial({ color: 0x46583a, roughness: 1 }))
      grass.position.y = 0.6; grp.add(grass)
      // hřbet: kopule rozrušená šumem, dole porost, nahoře skála (celé ostrovy
      // přijdou v dalším kroku, tohle jen nesmí rušit)
      const hillGeo = new THREE.SphereGeometry(1, 72, 28, 0, Math.PI * 2, 0, Math.PI / 2)
      const hp = hillGeo.attributes.position as THREE.BufferAttribute
      const hc = new Float32Array(hp.count * 3), green = new THREE.Color(0x3c5230), rock = new THREE.Color(0x6d6455), cc = new THREE.Color()
      const nz = (u: number, v: number): number => {
        const a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b
        const su = fu * fu * (3 - 2 * fu), sv = fv * fv * (3 - 2 * fv), seed = isl.poly.length + r
        const at = (p: number, q: number): number => hashNoise(p + 50, q + 50, seed)
        return (at(a, b) * (1 - su) + at(a + 1, b) * su) * (1 - sv) + (at(a, b + 1) * (1 - su) + at(a + 1, b + 1) * su) * sv
      }
      for (let k = 0; k < hp.count; k++) {
        const hx = hp.getX(k), hy = hp.getY(k), hz = hp.getZ(k)
        const n = nz(hx * 3, hz * 3) * 0.6 + nz(hx * 8, hz * 8) * 0.28 + nz(hx * 19, hz * 19) * 0.12
        const free = Math.max(0, Math.min(1, (near(cx + hx * r * 0.82, cy - hz * r * 0.82) - 105) / 130))
        const y = Math.pow(hy, 1.5) * (0.35 + n * 1.15) * free * free * (3 - 2 * free)
        // srovnaná plošina kolem pevnosti musí zůstat nad vlnami
        hp.setXYZ(k, hx * r * 0.82, y * r * 0.42 + (1 - free) * 4 * Math.min(1, hy * 4), hz * r * 0.82)
        cc.copy(green).lerp(rock, Math.max(0, Math.min(1, (y - 0.42) * 2.6 + (n - 0.5) * 1.6))).multiplyScalar(0.75 + n * 0.5)
        cc.toArray(hc, k * 3)
      }
      hillGeo.setAttribute('color', new THREE.BufferAttribute(hc, 3))
      hillGeo.computeVertexNormals()
      const hill = new THREE.Mesh(hillGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }))
      hill.position.set(cx, 0.6, -cy); hill.castShadow = true; hill.receiveShadow = true; grp.add(hill)
      grass.receiveShadow = true; beach.receiveShadow = true
      // stromy (kužely)
      const nT = Math.min(60, Math.max(6, Math.floor(r * 0.5)))
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x274b22, roughness: 1, flatShading: true })
      const treeGeo = new THREE.ConeGeometry(r * 0.06, r * 0.2, 6)
      const trees = new THREE.InstancedMesh(treeGeo, trunkMat, nT)
      const mtx = new THREE.Matrix4()
      for (let i = 0; i < nT; i++) {
        const ang = hashNoise(isl.poly.length, i, 1) * 6.283
        const rad = Math.sqrt(hashNoise(isl.poly.length, i, 2)) * r * 0.6
        const tx = cx + Math.cos(ang) * rad, ty = cy + Math.sin(ang) * rad
        if (near(tx, ty) < 230) { trees.setMatrixAt(i, mtx.makeScale(0, 0, 0)); continue }
        const hy = this.hillHeight(rad, r)
        mtx.makeTranslation(tx, hy + r * 0.1, -ty)
        trees.setMatrixAt(i, mtx)
      }
      trees.instanceMatrix.needsUpdate = true
      grp.add(trees)
      this.scene.add(grp)
    }
  }

  private hillHeight(rad: number, r: number): number {
    const t = Math.max(0, 1 - rad / (r * 0.72))
    return 0.6 + t * (r * 0.42)
  }

  private islandShape(poly: Vec2[], cx = 0, cy = 0, scale = 1): THREE.Shape {
    const shape = new THREE.Shape()
    poly.forEach((p, i) => {
      const x = scale === 1 ? p.x : cx + (p.x - cx) * scale
      const y = scale === 1 ? p.y : cy + (p.y - cy) * scale
      i ? shape.lineTo(x, y) : shape.moveTo(x, y)
    })
    shape.closePath()
    return shape
  }

  // ---------- ships ----------
  /** Jednoduchá loď, než se stáhne model (nebo když se stáhnout nepovede). */
  private buildShip(sh: ShipState): THREE.Group {
    const def = SHIP_CLASSES[sh.classId]
    const grp = new THREE.Group()
    grp.userData.shipId = sh.id
    const L = Math.max(9, hitRadius(sh) * 1.7)
    const B = L * 0.34
    const isFort = def?.hullCode === 'FORT'
    const col = colorFor(sh.side)

    if (isFort) {
      const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(L * 0.7, L * 0.8, L * 0.5, 6),
        new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: 1, flatShading: true }))
      stone.position.y = L * 0.25; grp.add(stone)
      grp.add(this.flag(col, L * 0.6, 0))
      return grp
    }

    // trup — boat outline (příď +x) extrudovaný do výšky
    const s = new THREE.Shape()
    s.moveTo(L * 0.5, 0)
    s.quadraticCurveTo(L * 0.32, B * 0.5, -L * 0.1, B * 0.5)
    s.lineTo(-L * 0.45, B * 0.32)
    s.quadraticCurveTo(-L * 0.5, 0, -L * 0.45, -B * 0.32)
    s.lineTo(-L * 0.1, -B * 0.5)
    s.quadraticCurveTo(L * 0.32, -B * 0.5, L * 0.5, 0)
    const hullGeo = new THREE.ExtrudeGeometry(s, { depth: B * 0.55, bevelEnabled: false })
    hullGeo.rotateX(-Math.PI / 2)             // extrude(z) → výška(y), shape-y → -z (bok)
    hullGeo.translate(0, -B * 0.2, 0)
    const hull = new THREE.Mesh(hullGeo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.7, metalness: 0.05, flatShading: true }))
    hull.userData.shipId = sh.id
    hull.castShadow = true
    grp.add(hull)
    // paluba (světlejší, nahoře)
    const deck = new THREE.Mesh(
      (() => { const d = new THREE.Shape(); d.moveTo(L * 0.42, 0); d.quadraticCurveTo(L * 0.28, B * 0.34, -L * 0.08, B * 0.34); d.lineTo(-L * 0.4, B * 0.22); d.quadraticCurveTo(-L * 0.44, 0, -L * 0.4, -B * 0.22); d.lineTo(-L * 0.08, -B * 0.34); d.quadraticCurveTo(L * 0.28, -B * 0.34, L * 0.42, 0); const g = new THREE.ShapeGeometry(d); g.rotateX(-Math.PI / 2); return g })(),
      new THREE.MeshStandardMaterial({ color: 0x8a6b45, roughness: 1 }))
    deck.position.y = B * 0.36; grp.add(deck)

    // stěžně + plachty + ráhna
    const nMast = L >= 42 ? 3 : L >= 26 ? 2 : 1
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x3a2a18, roughness: 1 })
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xf2f4ef, roughness: 0.9, side: THREE.DoubleSide, emissive: 0x3a3d38, emissiveIntensity: 0.6 })
    const sails: THREE.Mesh[] = []
    for (let m = 0; m < nMast; m++) {
      const mx = nMast === 1 ? L * 0.04 : L * 0.34 - (m / (nMast - 1)) * L * 0.72
      const mastH = L * (0.5 + 0.08 * (nMast - m))
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(L * 0.02, L * 0.025, mastH, 6), mastMat)
      mast.position.set(mx, B * 0.36 + mastH / 2, 0); mast.castShadow = true; grp.add(mast)
      const sailW = mastH * 0.72, sailY = B * 0.36 + mastH * 0.58
      // ráhno (příčný spar) nad plachtou
      const yard = new THREE.Mesh(new THREE.CylinderGeometry(L * 0.014, L * 0.014, sailW * 1.12, 6), mastMat)
      yard.rotation.x = Math.PI / 2   // podél osy z (napříč bokem)
      yard.position.set(mx, sailY + B * 0.85, 0); grp.add(yard)
      // nafouklá plachta (billow do předozadního směru)
      const sail = new THREE.Mesh(this.billowedSail(sailW, B * 1.7, B * 0.6), sailMat)
      sail.rotation.y = Math.PI / 2
      sail.position.set(mx, sailY, 0)
      sail.userData.sail = true; sail.castShadow = true
      grp.add(sail); sails.push(sail)
    }
    // čnělka (bowsprit)
    const bs = new THREE.Mesh(new THREE.CylinderGeometry(L * 0.016, L * 0.022, L * 0.35, 6), mastMat)
    bs.position.set(L * 0.6, B * 0.5, 0); bs.rotation.z = Math.PI * 0.42; grp.add(bs)
    grp.userData.sails = sails
    grp.add(this.flag(col, -L * 0.44, B * 0.36 + L * 0.2))
    return grp
  }

  /** Plane geometrie s nafouklou (billow) plachtou — vybočí do lokální osy z. */
  private billowedSail(w: number, h: number, amp: number): THREE.PlaneGeometry {
    const g = new THREE.PlaneGeometry(w, h, 8, 2)
    const pos = g.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) / w  // -0.5..0.5
      pos.setZ(i, amp * (1 - 4 * u * u))
    }
    pos.needsUpdate = true
    g.computeVertexNormals()
    return g
  }

  private flag(col: number, x: number, y: number): THREE.Mesh {
    const f = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 3),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.8, side: THREE.DoubleSide }))
    f.position.set(x - 3, y, 0)
    return f
  }

  // ---------- render loop ----------
  private render(): void {
    const st = this.state = this.view.at(this.compression || 0, performance.now())
    if (!st || !this.ocean || !this.sky) return
    const t = this.now(), dt = Math.min(0.1, t - this.lastT)
    this.adapt(t - this.lastT)
    this.lastT = t

    this.storm += (storminess(st.wind.speed) - this.storm) * 0.02
    this.windV.set(Math.cos(st.wind.dir), 0, -Math.sin(st.wind.dir)).multiplyScalar(st.wind.speed)
    this.ocean.setWind(st.wind.speed, st.wind.dir, false)
    // čas pohledu stojí s hrou, po konci mise ale vraky doklesají
    const run = this.compression > 0 || st.outcome !== 'running' ? dt : 0
    this.syncShips(st, t, dt, run)
    this.env ??= { ocean: this.ocean, fires: this.damage, wind: st.wind, cam: this.camera.position, sun: this.sky.uniforms.uSunDir.value, sunCol: this.sun.color }
    this.env.wind = st.wind
    this.wrecks.update(t, run, this.env)
    this.damage.finish(t, this.ocean)
    this.boarding.update(st, id => this.actors.get(id), t, run)
    this.updateCamera(st, dt)
    this.updateLight(t)
    this.syncBalls(st)
    this.syncTactics(st)
    this.chart.update(st, {
      selected: this.selectedId, target: this.targetId, camera: this.camera, yaw: this.yaw, dist: this.dist, now: performance.now(),
      height: (x, z) => this.ocean!.height(x, z), at: id => { const a = this.actors.get(id); return a?.group.visible ? a.group.position : null },
      w: this.canvas.clientWidth, h: this.canvas.clientHeight, quiet: this.filming > 0.25,
    })

    const live = new Map<number, { x: number; z: number; dx: number; dz: number; v: number }>()
    for (const sh of st.ships) {
      const a = this.actors.get(sh.id)
      if (!a || !a.group.visible || sh.destroyed) continue
      const v = Math.hypot(sh.vel.x, sh.vel.y), dx = Math.cos(sh.heading), dz = -Math.sin(sh.heading)
      live.set(sh.id, { x: a.group.position.x, z: a.group.position.z, dx, dz, v })
      this.ocean.trail(sh.id, a.group.position.x, a.group.position.z, dx, dz, v, a.len, a.beam)
      if (this.compression > 0) this.ambientFx(sh, a, v)
    }
    this.ocean.update(this.renderer, t, this.camTarget, this.dist, this.sky.fog, this.fogFar(), live)
    this.fx.update(t, this.windV, this.sky.uniforms.uSunDir.value, this.sun.color, this.sun.intensity * 0.32,
      this.ambient, this.sky.fog, this.fogFar(), this.camera)
    this.renderer.render(this.scene, this.camera)
    // záběr si pohled jen půjčil; ovládání dál pracuje s tím, kam se díval hráč
    if (this.filming > 0) { this.camTarget.x = this.own.x; this.camTarget.z = this.own.z; this.dist = this.own.dist; this.yaw = this.own.yaw }
    else if (this.afterShotCb && !this.director.running) this.shotDone()
  }

  /**
   * Nestíhá-li zařízení, přejde nejdřív na rovnoměrných 30 snímků (kolísání
   * mezi 30 a 60 vypadá hůř než stálých 30), pak ubírá rozlišení a stíny. Jen
   * dolů, ať obraz nepulzuje.
   */
  private adapt(frame: number): void {
    if (document.hidden || frame > 0.5) return
    this.frames++; this.spent += frame; this.worst = Math.max(this.worst, frame)
    if (this.frames < 75) return
    const mean = this.spent / this.frames * 1000
    if (this.meter) {
      const i = this.renderer.info.render
      this.meter.textContent = `${Math.round(1000 / mean)} fps${this.pace ? ' (strop 30)' : ''}\nnejhorší ${Math.round(this.worst * 1000)} ms\nrozlišení ×${this.q.ratio}\n${i.calls} volání, ${Math.round(i.triangles / 1000)} tis. △`
    }
    if (!this.pace) { if (mean > 20) this.pace = 1000 / 30 }
    else if (mean > 38 && !this.q.locked) {
      if (this.q.shadows) { this.q.shadows = false; this.sun.castShadow = false }
      else if (this.q.ratio > 0.75) { this.q.ratio = Math.max(0.75, this.q.ratio - 0.25); this.renderer.setPixelRatio(this.q.ratio); this.resize() }
    }
    this.frames = this.spent = this.worst = 0
  }

  private fogFar(): number { return 6500 - this.storm * 3300 }

  private updateLight(t: number): void {
    const s = this.storm, l = this.light, sky = this.sky!
    sky.setStorm(s)
    sky.update(t, this.camera.position)
    const dir = sky.uniforms.uSunDir.value
    this.sun.color.setHex(l.sun)
    this.sun.intensity = l.sunPower * (1 - s * 0.72)
    // stínová kamera sleduje střed dění a roste se vzdáleností
    const r = Math.max(70, Math.min(420, this.dist * 0.75)), c = this.sun.shadow.camera
    if (Math.abs(c.right - r) > r * 0.08) { c.left = c.bottom = -r; c.right = c.top = r; c.near = 10; c.far = 1800; c.updateProjectionMatrix() }
    this.sun.position.copy(this.camTarget).addScaledVector(dir, 900)
    this.sun.target.position.copy(this.camTarget)
    this.sun.target.updateMatrixWorld()
    this.hemi.color.copy(sky.uniforms.uZenith.value).lerp(sky.uniforms.uHorizon.value, 0.55)
    this.hemi.intensity = l.ambient * (1.5 - s * 0.35)
    this.ambient.copy(this.hemi.color).multiplyScalar(0.42)
    const f = this.scene.fog as THREE.Fog
    f.color.copy(sky.fog); f.near = 1200 - s * 700 + this.camera.position.y; f.far = this.fogFar() * 1.25 + this.camera.position.y
    this.renderer.setClearColor(sky.fog, 1)
    // společné světlo salvy: poblikává, dokud běží záblesky po boku
    const on = this.muzzleUntil - t
    this.muzzle.intensity = on > 0 ? rnd(500, 1300) : this.muzzle.intensity * 0.6
    if (this.muzzle.intensity < 1) this.muzzle.intensity = 0

    this.rain.visible = s > 0.8
    if (this.rain.visible) {
      ;(this.rain.material as THREE.LineBasicMaterial).opacity = (s - 0.8) / 0.2 * 0.3
      const pos = this.rain.geometry.attributes.position.array as Float32Array
      const cx = this.camera.position.x, cz = this.camera.position.z, top = this.camera.position.y + 120
      for (let i = 0; i < this.rainDrops.length; i++) {
        const d = this.rainDrops[i]
        d.y -= 5
        if (d.y < 0) d.y += 500
        const j = i * 6, y = top - 200 + d.y * 0.5
        pos[j] = cx + d.x * 0.5; pos[j + 1] = y; pos[j + 2] = cz + d.z * 0.5
        pos[j + 3] = pos[j] + this.windV.x * 0.09; pos[j + 4] = y - d.len * 0.35; pos[j + 5] = pos[j + 2] + this.windV.z * 0.09
      }
      this.rain.geometry.attributes.position.needsUpdate = true
    }
  }

  private newActor(sh: ShipState, classId: string): Actor {
    const group = new THREE.Group()
    const def = MODELS[classId], model = def ? new ShipModel(sh, this.noise, this.q.lod, classId) : null
    const stand = this.buildShip(sh)
    group.add(stand)
    if (model) group.add(model.group)
    this.scene.add(group)
    const L = Math.max(9, hitRadius(sh) * 1.7)
    if (classId !== sh.classId) preload(sh.classId)   // pravá podoba ať je po ruce, až maska spadne
    return { group, model, stand, side: sh.side, classId, len: def?.len ?? L, beam: def?.beam ?? L * 0.34, pitch: 0, roll: 0, y: 0, kick: 0, kickV: 0, wounds: new Wounds(), ghost: false, warming: false }
  }

  /** Přeloží shadery nového modelu mimo snímek; bez toho hra při každé nové lodi zamrzla. */
  private warm(a: Actor): void {
    a.warming = true
    const g = a.model!.group
    g.visible = false
    void this.renderer.compileAsync(g, this.camera, this.scene).catch(() => undefined).then(() => {
      g.visible = true
      if (a.stand) { a.group.remove(a.stand); a.stand = null }
    })
  }

  private syncShips(st: SimState, t: number, dt: number, live: number): void {
    const seen = new Set<number>()
    const o = this.ocean!
    for (const sh of st.ships) {
      if (sh.destroyed) {
        // simulace ji vyřadila; kdo ji měl na očích, uvidí ji jít ke dnu
        const a = this.actors.get(sh.id)
        if (a && !a.ghost) { this.wrecks.begin(a, sh, SHIP_CLASSES[sh.classId]?.hullCode === 'FORT', t); this.actors.delete(sh.id); o.dropTrail(sh.id) }
        continue
      }
      const con = st.contacts.player.find(c => c.shipId === sh.id)
      if (sh.side !== 'player' && !con) continue          // neviditelné nepřátele nekreslíme
      seen.add(sh.id)
      const cls = sh.disguise && MODELS[sh.disguise] ? sh.disguise : sh.classId   // maskovaná Q-loď vypadá jako kupec
      let a = this.actors.get(sh.id)
      // odhalená Q-loď změní stranu (barvy, vlajku); jiná loď zvolená v briefingu má
      // stejné id, ale jiný trup — obojí se staví znovu
      if (a && (a.side !== sh.side || a.classId !== cls)) { this.scene.remove(a.group); a.model?.dispose(); a = undefined }
      if (!a) { a = this.newActor(sh, cls); this.actors.set(sh.id, a) }
      a.ghost = sh.side !== 'player' && !!con?.memory
      if (a.stand && a.model?.ready && !a.warming) this.warm(a)
      const p = con?.memory ? con.pos : this.rpos(sh)
      const x = p.x, z = -p.y, hx = Math.cos(sh.heading), hz = -Math.sin(sh.heading)
      const L = a.len * 0.36, B = a.beam * 0.42
      const fort = SHIP_CLASSES[sh.classId]?.hullCode === 'FORT'
      const wind = windAt(st, sh.pos)
      if (fort) a.y = a.pitch = a.roll = 0
      else {
        // trup leží na skutečných vlnách; setrvačnost je tlumí
        const f = o.height(x + hx * L, z + hz * L), b = o.height(x - hx * L, z - hz * L)
        const s = o.height(x - hz * B, z + hx * B), l = o.height(x + hz * B, z - hx * B)
        const k = 1 - Math.exp(-dt * 1.7)
        a.y += ((f + b + s + l) / 4 * 0.8 - a.y) * k
        a.pitch += (Math.atan2(f - b, 2 * L) * 0.75 - a.pitch) * k
        // náklon od větru: plné plachty tlačí loď na závětrný bok
        const rel = angleDiff(wind.dir, sh.heading)
        const heel = sh.sailsUp && !sh.surrendered ? Math.sin(rel) * Math.min(0.15, wind.speed * 0.0105) * sh.trim * sh.subsystems.rigging : 0
        a.roll += (Math.atan2(l - s, 2 * B) * 0.45 - heel - a.roll) * k
        a.kickV += (-a.kick * 7 - a.kickV * 1.6) * dt
        a.kick += a.kickV * dt
      }
      a.group.position.set(x, a.y, z)
      a.group.rotation.set(a.roll + a.kick, sh.heading, a.pitch, 'YXZ')
      a.group.updateMatrixWorld()
      const far = this.camera.position.distanceTo(a.group.position)
      a.model?.update(sh, wind, t, dt, far, this.sky!.uniforms.uSunDir.value, this.sun.color, this.colours(sh, cls))
      this.damage.update(sh, a, t, live, far)
      const sails = a.stand?.userData.sails as THREE.Mesh[] | undefined
      if (sails) for (const s of sails) s.visible = sh.sailsUp && !sh.surrendered
    }
    for (const [id, a] of this.actors) {
      if (seen.has(id)) continue
      this.scene.remove(a.group); a.model?.dispose(); this.actors.delete(id); o.dropTrail(id)
    }
  }

  /** Dostřel, palebné úhly boků a návětří cíle — kreslí je sama hladina. */
  private syncTactics(st: SimState): void {
    const find = (id: number | null): ShipState | undefined =>
      id === null ? undefined : st.ships.find(s => s.id === id && !s.destroyed && this.actors.get(s.id)?.group.visible)
    const quiet = this.filming > 0.25
    const own = quiet ? undefined : find(this.selectedId), tgt = quiet ? undefined : find(this.targetId)
    const con = tgt && st.contacts.player.find(c => c.shipId === tgt.id)
    const at = (s: ShipState): THREE.Vector3 => this.actors.get(s.id)!.group.position
    const mine = own?.side === 'player' ? own : undefined
    this.ocean!.setTactics({
      windDir: st.wind.dir,
      own: mine ? {
        x: at(mine).x, z: at(mine).z, r: this.actors.get(mine.id)!.len * 0.5, range: SHIP_CLASSES[mine.classId]?.gunRange ?? 0,
        heading: mine.heading,
        port: mine.reloadPort <= 0 && effectiveGuns(mine, 'port') > 0 ? 1 : 0, stbd: mine.reloadStbd <= 0 && effectiveGuns(mine, 'stbd') > 0 ? 1 : 0,
      } : null,
      target: tgt ? {
        x: at(tgt).x, z: at(tgt).z, r: this.actors.get(tgt.id)!.len * 0.5,
        // dostřel cíle jen když hlídka třídu zná
        range: con && con.idQuality >= 1 ? SHIP_CLASSES[con.classGuess]?.gunRange ?? 0 : 0,
      } : null,
    })
  }

  private updateCamera(st: SimState, dt: number): void {
    if (this.glide) {
      const g = this.glide, k = 1 - Math.exp(-dt * 6)
      this.dist *= Math.pow(g.dist / this.dist, k)
      this.yaw += (g.yaw - this.yaw) * k
      this.pitchOff += (g.pitchOff - this.pitchOff) * k
      if (Math.abs(Math.log(g.dist / this.dist)) < 0.004 && Math.abs(g.yaw - this.yaw) < 0.004
        && Math.abs(g.pitchOff - this.pitchOff) < 0.004) this.glide = null
    }
    if (this.followId !== null && !this.userPanned) {
      const f = st.ships.find(s => s.id === this.followId)
      if (f) {
        const p = this.w3(this.rpos(f))
        // dojezd podle času, ne podle snímků, ať kamera nejede trhaně při kolísavém fps
        const k = 1 - Math.exp(-dt * 10)
        this.camTarget.x += (p.x - this.camTarget.x) * k
        this.camTarget.z += (p.z - this.camTarget.z) * k
      }
    }
    // zblízka se míří na plachty, zdálky na hladinu
    const o = this.pose
    o.x = this.camTarget.x; o.z = this.camTarget.z; o.dist = this.dist; o.yaw = this.yaw; o.pitch = this.pitch(); o.lookY = 18 * Math.max(0, 1 - this.dist / 700)
    const at = this.shotOf !== null ? this.wrecks.at(this.shotOf) ?? this.actors.get(this.shotOf)?.group.position : null
    if (at) this.director.aim(at.x, at.z)
    if (this.compression > MAX_COMPRESSION) this.director.skip(this.now())
    this.filming = this.director.apply(o, this.now())
    if (this.filming > 0) {
      // zbytek snímku (stíny, pěna, růžice) počítá s pohledem záběru, na konci se vrátí
      this.own.x = this.camTarget.x; this.own.z = this.camTarget.z; this.own.dist = this.dist; this.own.yaw = this.yaw
      this.camTarget.x = o.x; this.camTarget.z = o.z; this.dist = o.dist; this.yaw = o.yaw
    } else if (!this.director.running) this.shotOf = null
    const cp = Math.cos(o.pitch)
    this.camera.position.set(
      this.camTarget.x + cp * Math.sin(this.yaw) * this.dist,
      Math.max(5, Math.sin(o.pitch) * this.dist),
      this.camTarget.z + cp * Math.cos(this.yaw) * this.dist)
    this.camera.lookAt(this.camTarget.x, o.lookY, this.camTarget.z)
    this.camera.updateMatrixWorld()
  }

  private bindInput(): void {
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault()
      this.zoomStep(e.deltaY < 0 ? 1.12 : 1 / 1.12)
    }, { passive: false })
    // myš: tažení = posun, pravé tlačítko (nebo Alt) = otáčení a sklon kamery.
    // prst: tažení = otáčení a sklon; zoom, natočení a posun dvěma prsty řeší TouchInput
    let armed = false, moved = false, orbit = false, last = { x: 0, y: 0 }
    let active: number | null = null
    const pointers = new Set<number>()
    this.canvas.addEventListener('pointerdown', e => {
      pointers.add(e.pointerId)
      if (pointers.size === 1) {
        armed = true; moved = false; orbit = e.pointerType === 'touch' || e.button === 2 || e.altKey; active = e.pointerId
        last = { x: e.clientX, y: e.clientY }
      } else { armed = false; active = null }
    })
    window.addEventListener('pointermove', e => {
      if (!armed || e.pointerId !== active || pointers.size !== 1) return
      const dx = e.clientX - last.x, dy = e.clientY - last.y
      if (!moved && Math.hypot(dx, dy) < 5) return
      moved = true
      if (orbit) this.orbit(-dx * 0.006, dy * 0.005)
      else this.panByScreen(dx, dy)
      last = { x: e.clientX, y: e.clientY }
    })
    const release = (e: PointerEvent): void => {
      pointers.delete(e.pointerId)
      if (e.pointerId === active) { armed = false; active = null }
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    this.canvas.addEventListener('contextmenu', e => e.preventDefault())
  }
}
