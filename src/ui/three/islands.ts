/**
 * Ostrovy: terén z obrysu mise (pláže, útesy, hřbet), džungle a palmy, městečka
 * s molem, majáky, chatrče, vraky a skály na útesech. Obrys pevné země přesně
 * odpovídá tomu, do čeho loď v simulaci narazí. Stavby jsou z ostrov.glb
 * (tools/blender/ostrov.py), palmy z palmy.glb (tools/blender/palmy.py).
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Island, Vec2 } from '../../sim/types'
import { hashNoise } from '../../sim/rng'

export type Kind = 'jungle' | 'green' | 'volcano' | 'basalt' | 'bone' | 'dry' | 'quay'

interface Style {
  /** výška hřbetu vůči poloměru a podíl útesů na pobřeží 0..1 */
  peak: number; cliff: number
  sand: number; grass: number; wood: number; rock: number
  /** hustota porostu a palem 0..1 */
  bush: number; palm: number
}
const STYLES: Record<Kind, Style> = {
  jungle: { peak: 0.25, cliff: 0.35, sand: 0xd9c596, grass: 0x6f7a40, wood: 0x46602f, rock: 0x756a5a, bush: 1, palm: 1 },
  green: { peak: 0.17, cliff: 0.5, sand: 0xcdbc92, grass: 0x7d8449, wood: 0x5d6f3c, rock: 0x7d7364, bush: 0.45, palm: 0.4 },
  volcano: { peak: 0.46, cliff: 0.5, sand: 0x6d6256, grass: 0x5d6f38, wood: 0x3b5229, rock: 0x4f4640, bush: 0.75, palm: 0.6 },
  basalt: { peak: 0.31, cliff: 0.95, sand: 0x8b7f6c, grass: 0x66713f, wood: 0x4b5a30, rock: 0x474347, bush: 0.35, palm: 0.35 },
  bone: { peak: 0.22, cliff: 0.7, sand: 0xe3d6b4, grass: 0x8d8a55, wood: 0x646a3c, rock: 0xb5a88c, bush: 0.3, palm: 0.45 },
  dry: { peak: 0.15, cliff: 0.55, sand: 0xd8c08e, grass: 0x9a8f52, wood: 0x6b7040, rock: 0x97836a, bush: 0.4, palm: 0.5 },
  quay: { peak: 0.02, cliff: 0, sand: 0x9d9280, grass: 0x8f8a6c, wood: 0x7c7f58, rock: 0x82766a, bush: 0.35, palm: 0.5 },
}

/** Co na ostrově stojí. Neuvedený ostrov je džungle bez lidí. */
export interface Plan { kind: Kind; houses?: number; church?: boolean; pier?: boolean; light?: boolean; huts?: number; wrecks?: number }
export const PLANS: Record<string, Plan> = {
  'academy-point': { kind: 'green', houses: 14, church: true, pier: true, light: true },
  turtle: { kind: 'jungle' }, boar: { kind: 'jungle' }, mist: { kind: 'jungle', wrecks: 1 },
  kettle: { kind: 'volcano' },
  negra: { kind: 'basalt', houses: 16, church: true, pier: true }, sisters: { kind: 'jungle' },
  'bone-n': { kind: 'bone', huts: 12, pier: true, wrecks: 2 }, 'bone-s': { kind: 'bone', huts: 5, wrecks: 1 },
  'beacon-n': { kind: 'green', light: true }, 'beacon-m': { kind: 'basalt', light: true }, 'beacon-s': { kind: 'green', light: true },
  gull: { kind: 'green', houses: 10, pier: true, light: true },
  wreck: { kind: 'basalt', wrecks: 5 }, twin: { kind: 'jungle' },
  'cadiz-n': { kind: 'dry', houses: 30, church: true, pier: true }, 'cadiz-s': { kind: 'dry', houses: 20, light: true },
  'inner-n': { kind: 'dry', houses: 24, church: true, pier: true }, 'inner-s': { kind: 'dry', houses: 16, pier: true },
  mole: { kind: 'quay', houses: 34, pier: true },
  'crown-n': { kind: 'dry', houses: 22, church: true }, 'crown-m': { kind: 'basalt' }, 'crown-s': { kind: 'dry', houses: 14, light: true },
  'coral-cay': { kind: 'bone', huts: 3 }, 'smug-cay': { kind: 'bone', huts: 6, pier: true },
  'beacon-rock': { kind: 'basalt', huts: 4, light: true, wrecks: 3 },
}

const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v))
const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }

/** Hladký šum 0..1. */
function noise2(u: number, v: number, seed: number): number {
  const a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b
  const su = fu * fu * (3 - 2 * fu), sv = fv * fv * (3 - 2 * fv)
  const at = (p: number, q: number): number => hashNoise(p + 500, q + 500, seed)
  return (at(a, b) * (1 - su) + at(a + 1, b) * su) * (1 - sv) + (at(a, b + 1) * (1 - su) + at(a + 1, b + 1) * su) * sv
}

/**
 * Terén jednoho ostrova. Souřadnice jsou simulační (x východ, y sever),
 * výška v metrech nad hladinou; břeh leží na obrysu z mise nebo do 15 m před ním.
 */
export class Terrain {
  readonly cx: number
  readonly cy: number
  /** průměrný poloměr */
  readonly r: number
  /** střed městečka a směr k moři (jen když ostrov městečko má) */
  readonly town: { x: number; y: number; dx: number; dy: number } | null
  private seed: number

  constructor(readonly poly: Vec2[], readonly plan: Plan, private forts: Vec2[], front: Vec2) {
    let cx = 0, cy = 0
    for (const p of poly) { cx += p.x; cy += p.y }
    this.cx = cx /= poly.length; this.cy = cy /= poly.length
    this.r = poly.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / poly.length
    this.seed = Math.round(Math.abs(cx * 7 + cy * 13)) % 997 + 1
    const lived = plan.houses || plan.huts
    if (lived) {
      const a = Math.atan2(front.y - cy, front.x - cx), e = this.edge(a) - (plan.kind === 'quay' ? 150 : 95)
      this.town = { x: cx + Math.cos(a) * e, y: cy + Math.sin(a) * e, dx: Math.cos(a), dy: Math.sin(a) }
    } else this.town = null
  }

  /** vzdálenost od středu k obrysu ve směru a */
  edge(a: number): number {
    const dx = Math.cos(a), dy = Math.sin(a)
    let best = 0
    for (let i = 0, j = this.poly.length - 1; i < this.poly.length; j = i++) {
      const p = this.poly[j], ex = this.poly[i].x - p.x, ey = this.poly[i].y - p.y
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-9) continue
      const px = p.x - this.cx, py = p.y - this.cy
      const t = (px * ey - py * ex) / den, u = (px * dy - py * dx) / den
      if (t > best && u >= -1e-6 && u <= 1 + 1e-6) best = t
    }
    return best
  }

  /** vzdálenost ke břehu, uvnitř kladná */
  shore(x: number, y: number): number {
    let best = Infinity, inside = false
    const P = this.poly
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[j], b = P[i], ex = b.x - a.x, ey = b.y - a.y
      const t = clamp(((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1))
      best = Math.min(best, Math.hypot(x - a.x - ex * t, y - a.y - ey * t))
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside
    }
    return inside ? best : -best
  }

  /** 0 = písečná pláž, 1 = útes přímo z moře */
  private cliffAt(x: number, y: number): number {
    const k = STYLES[this.plan.kind].cliff
    if (!k) return 0
    const n = noise2(x / 210, y / 210, this.seed + 5)
    let c = smooth(0.92 - k * 0.62, 1.02 - k * 0.5, n)
    if (this.town) c *= smooth(150, 260, Math.hypot(x - this.town.x, y - this.town.y))
    return c
  }

  height(x: number, y: number): number {
    // břeh se kousek vlní ven z obrysu, ať není složený z rovných hran
    const d = this.shore(x, y) + noise2(x / 34, y / 34, this.seed + 8) * 13 + noise2(x / 11, y / 11, this.seed + 9) * 4 - 2
    if (d <= 0) return Math.max(-9, d * (0.16 + this.cliffAt(x, y) * 0.5))
    const s = STYLES[this.plan.kind], S = this.seed
    if (this.plan.kind === 'quay') return smooth(0, 7, d) * 3.2 + smooth(20, 90, d) * 3
    const n = noise2(x / 170, y / 170, S) * 0.55 + noise2(x / 71, y / 71, S + 1) * 0.29 + noise2(x / 29, y / 29, S + 2) * 0.16
    const ridge = 1 - Math.abs(noise2(x / 240 + 3, y / 240, S + 3) * 2 - 1)
    const c = this.cliffAt(x, y)
    const inland = smooth(18, this.r * 0.72, d)
    let h = Math.min(d, 30) * 0.105 + c * smooth(0, 15, d) * (9 + 22 * n)
    h += this.r * s.peak * Math.pow(inland, 1.25) * (0.28 + n * 0.62 + ridge * 0.42)
    if (this.plan.kind === 'volcano') {
      const q = Math.hypot(x - this.cx, y - this.cy) / this.r
      h += this.r * 0.2 * Math.pow(clamp(1 - q / 0.62), 1.5)
      const rim = 0.17 + (n - 0.5) * 0.05
      if (q < rim) h -= this.r * 0.24 * smooth(0, 1, 1 - q / rim)
    }
    if (this.town) {
      const w = 1 - smooth(105, 230, Math.hypot(x - this.town.x, y - this.town.y))
      h += (Math.min(h, 2.6 + Math.max(0, d - 14) * 0.075) - h) * w
    }
    // pevnost má vlastní skálu; kopec pod ní se srovná, ať z něj nekouká jen maják
    for (const f of this.forts) {
      const free = smooth(105, 235, Math.hypot(x - f.x, y - f.y))
      h = h * free + Math.min(h, 4) * (1 - free)
    }
    return h
  }
}

/** Kruhová síť od středu k obrysu a dva prstence pod hladinu. */
function terrainMesh(t: Terrain, fine: boolean, mat: THREE.Material): THREE.Mesh {
  const A = fine ? 132 : 72, k = fine ? 26 : 15
  const rings: number[] = []
  for (let i = 0; i <= k; i++) { const u = i / k; rings.push(1 - Math.pow(1 - u, 1.7)) }   // hustší u břehu
  const pos: number[] = [], idx: number[] = []
  const N = k + 4
  for (let a = 0; a < A; a++) {
    const ang = a / A * Math.PI * 2, e = t.edge(ang), dx = Math.cos(ang), dy = Math.sin(ang)
    for (let i = 0; i < N; i++) {
      const q = i <= k ? e * rings[i] : e + (i - k) * (i - k < 2 ? 14 : 24), x = t.cx + dx * q, y = t.cy + dy * q
      pos.push(x, t.height(x, y), -y)
    }
  }
  for (let a = 0; a < A; a++) for (let i = 0; i < N - 1; i++) {
    const p = a * N + i, q = ((a + 1) % A) * N + i
    if (i) idx.push(p, p + 1, q)
    idx.push(p + 1, q + 1, i ? q : p)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  const m = new THREE.Mesh(g, mat)
  m.receiveShadow = true
  return m
}

/** Povrch: písek u vody, tráva a porost podle výšky, na strmém svahu skála. */
function terrainMaterial(s: Style, noise: THREE.Texture, fine: boolean): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  const c = (h: number): THREE.IUniform => ({ value: new THREE.Color(h) })
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uSand: c(s.sand), uGrass: c(s.grass), uWood: c(s.wood), uRock: c(s.rock), uN: { value: noise } })
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGp; varying vec3 vGn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGp = position; vGn = normal;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGp; varying vec3 vGn; uniform vec3 uSand, uGrass, uWood, uRock; uniform sampler2D uN;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 gA = texture2D(uN, vGp.xz * 0.0052), gB = texture2D(uN, vGp.zx * 0.031);
        vec3 gn = normalize(vGn);
        float up = gn.y + (gB.r - 0.5) * 0.22;
        // na útesu se šum táhne po výšce, ať jsou vidět vrstvy
        float strata = texture2D(uN, vec2((vGp.x + vGp.z) * 0.012, vGp.y * 0.055)).r;
        vec3 ground = mix(uGrass, uWood, smoothstep(0.38, 0.62, gA.r + (vGp.y - 24.0) * 0.004));
        ground = mix(uSand * (0.88 + gB.r * 0.24), ground, smoothstep(3.0, 5.4, vGp.y + (gA.r - 0.5) * 5.0));
        vec3 stone = uRock * (0.55 + strata * 0.55 + gB.a * 0.35);
        vec3 gc = mix(stone, ground * (0.78 + gB.r * 0.44), smoothstep(0.70, 0.86, up));
        gc *= mix(0.55, 1.0, smoothstep(-0.4, 1.6, vGp.y));          // mokrý pruh u vody
        diffuseColor.rgb = gc;`)
    if (fine) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 gd = (gA.gb - 0.5) * 0.55 + (gB.gb - 0.5) * 0.75;
        normal = normalize(normal + (viewMatrix * vec4(-gd.x, 0.0, -gd.y, 0.0)).xyz);`)
  }
  m.customProgramCacheKey = () => `ostrov-${fine}`
  return m
}

/** Koruny stromů: listí ze šumu a roztřepený obrys, ať to nejsou hladké balony. */
function foliage(noise: THREE.Texture): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })
  m.onBeforeCompile = sh => {
    sh.uniforms.uN = { value: noise }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLp;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vLp = (instanceMatrix * vec4(position, 1.0)).xyz;`)
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLp; uniform sampler2D uN;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 l1 = texture2D(uN, vLp.xz * 0.085 + vLp.y * 0.05), l2 = texture2D(uN, vec2(vLp.x + vLp.z, vLp.y) * 0.19);
        float lf = l1.a * 0.55 + l2.a * 0.45;
        diffuseColor.rgb *= 0.38 + smoothstep(0.25, 0.75, lf) * 0.95;
        float rim = dot(normalize(vNormal), normalize(vViewPosition));
        if (rim < (lf - 0.28) * 0.95) discard;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(l1.g - 0.5, l2.b - 0.5, l1.b - 0.5, 0.0)).xyz * 1.5);`)
  }
  m.customProgramCacheKey = () => 'koruny'
  return m
}

// ---------- stavby a porost z Blenderu ----------

interface Part { geo: THREE.BufferGeometry; glow: THREE.BufferGeometry | null }
interface Kit { part: Map<string, Part>; palms: { geo: THREE.BufferGeometry; mat: THREE.Material }[] }
let kit: Promise<Kit | null> | null = null

/** Díl složí do jedné sítě: barva materiálu přejde do barev vrcholů. Svítící části zvlášť. */
function flatten(node: THREE.Object3D): Part {
  const out = [[], []] as { g: THREE.BufferGeometry; c: THREE.Color }[][]
  node.traverse(o => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const mat = m.material as THREE.MeshStandardMaterial
    out[mat.name === 'ohen' ? 1 : 0].push({ g: m.geometry, c: mat.color })
  })
  const join = (list: { g: THREE.BufferGeometry; c: THREE.Color }[]): THREE.BufferGeometry => {
    const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = []
    for (const { g, c } of list) {
      const z = pos.length / 3, P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color
      for (let i = 0; i < P.count; i++) {
        pos.push(P.getX(i), P.getY(i), P.getZ(i)); nor.push(N.getX(i), N.getY(i), N.getZ(i))
        col.push(c.r * (C ? C.getX(i) : 1), c.g * (C ? C.getY(i) : 1), c.b * (C ? C.getZ(i) : 1))
      }
      const I = g.index!
      for (let i = 0; i < I.count; i++) idx.push(I.getX(i) + z)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.setIndex(idx)
    return g
  }
  return { geo: join(out[0]), glow: out[1].length ? join(out[1]) : null }
}

function loadKit(): Promise<Kit | null> {
  const l = new GLTFLoader()
  return kit ??= Promise.all([l.loadAsync('models/ostrov.glb'), l.loadAsync('models/palmy.glb')]).then(([o, p]) => {
    const part = new Map<string, Part>()
    for (const n of o.scene.children) part.set(n.name, flatten(n))
    const palms: Kit['palms'] = []
    p.scene.traverse(q => {
      const m = q as THREE.Mesh
      if (!m.isMesh) return
      const mat = m.material as THREE.MeshStandardMaterial
      mat.roughness = 0.95
      palms.push({ geo: m.geometry, mat })
    })
    return { part, palms }
  }).catch(e => { console.warn('ostrovy: model se nenačetl', e); kit = null; return null })
}

/** Slepí stavby jednoho ostrova do jediné sítě. */
class Builder {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private idx: number[] = []
  private v = new THREE.Vector3()
  constructor(private kit: Kit) {}
  put(name: string, m: THREE.Matrix4, tint = 1, glow = false): void {
    const p = this.kit.part.get(name), g = glow ? p?.glow : p?.geo
    if (!g) return
    const z = this.pos.length / 3, P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, I = g.index!
    for (let i = 0; i < P.count; i++) {
      this.v.fromBufferAttribute(P, i).applyMatrix4(m); this.pos.push(this.v.x, this.v.y, this.v.z)
      this.v.fromBufferAttribute(N, i).transformDirection(m); this.nor.push(this.v.x, this.v.y, this.v.z)
      this.col.push(C.getX(i) * tint, C.getY(i) * tint, C.getZ(i) * tint)
    }
    for (let i = 0; i < I.count; i++) this.idx.push(I.getX(i) + z)
  }
  mesh(mat: THREE.Material): THREE.Mesh | null {
    if (!this.idx.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setIndex(this.idx)
    const m = new THREE.Mesh(g, mat)
    m.receiveShadow = true
    return m
  }
}

export interface Placed { name: string; x: number; y: number; h: number; rot: number; scale: number }

/** Rozmístění staveb (souřadnice simulace); bez kreslení, aby šlo otestovat. */
export function layout(t: Terrain): Placed[] {
  const out: Placed[] = [], p = t.plan, S = Math.round(t.cx + t.cy * 3)
  const rnd = (i: number, k: number): number => hashNoise(i * 1.7 + k * 31, k * 5.3 + i, S)
  const put = (name: string, x: number, y: number, rot: number, scale = 1, h = t.height(x, y)): void => { out.push({ name, x, y, h, rot, scale }) }
  const T = t.town
  if (T) {
    const ux = -T.dy, uy = T.dx, face = Math.atan2(T.dy, T.dx)       // u = podél břehu
    const at = (along: number, out: number): Vec2 => ({ x: T.x + ux * along + T.dx * out, y: T.y + uy * along + T.dy * out })
    const taken: { x: number; y: number; r: number }[] = []
    const free = (q: Vec2, r: number): boolean => t.shore(q.x, q.y) > 12 + r * 0.6 && taken.every(o => Math.hypot(o.x - q.x, o.y - q.y) > o.r + r)
    if (p.pier) {
      // molo začíná na břehu v ose městečka
      let o = 40; while (o < 240 && t.shore(at(0, o).x, at(0, o).y) > 5) o += 2
      const sections = p.huts ? 2 : 4
      for (let i = 0; i < sections; i++) { const q = at(0, o + i * 12); put('molo', q.x, q.y, face, 1, 0.2) }
      const c = at(-9, o - 14); put(p.huts ? 'bedny' : 'jerab', c.x, c.y, face)
      const b = at(8, o - 12); put('bedny', b.x, b.y, face + 0.5)
      for (let q = 0; q < 6; q++) { const w = at(0, o - q * 14); taken.push({ x: w.x, y: w.y, r: 5 }) }
      if (!p.huts) for (const s of [-1, 1]) { const w = at(s * 27, o - 32); if (free(w, 9)) { taken.push({ x: w.x, y: w.y, r: 11 }); put('sklad', w.x, w.y, face + Math.PI / 2) } }
    }
    if (p.church) { const c = at(4, -34); taken.push({ x: c.x, y: c.y, r: 15 }); put('kostel', c.x, c.y, face, 1.15) }
    const want = p.houses ?? p.huts ?? 0
    // řady podél břehu, domy čelem k moři
    for (let i = 0, n = 0; i < want * 14 && n < want; i++) {
      const row = Math.floor(rnd(i, 1) * 6), along = (rnd(i, 2) + rnd(i, 3) - 1) * (60 + want * 4)
      const q = at(along, 62 - row * 19 + (rnd(i, 4) - 0.5) * 6)
      if (!free(q, p.huts ? 5 : 6)) continue
      taken.push({ x: q.x, y: q.y, r: p.huts ? 5 : 6 }); n++
      if (p.huts) put(n % 6 === 0 ? 'hlidka' : 'chatrc', q.x, q.y, face + (rnd(i, 5) - 0.5) * 1.4)
      else put(`dum_${1 + Math.floor(rnd(i, 5) * 3)}`, q.x, q.y, face + Math.PI / 2 + (rnd(i, 6) - 0.5) * 0.35, 0.95 + rnd(i, 7) * 0.25)
    }
  }
  if (p.light) {
    // na mysu stranou městečka, co nejblíž k otevřené vodě
    const a = T ? Math.atan2(T.dy, T.dx) + 0.8 : Math.atan2(-t.cy, -t.cx)
    const e = t.edge(a) - 34, x = t.cx + Math.cos(a) * e, y = t.cy + Math.sin(a) * e
    put('majak', x, y, a, 1.25)
  }
  for (let i = 0; i < (p.wrecks ?? 0); i++) {
    const a = Math.atan2(-t.cy, -t.cx) + (i - ((p.wrecks ?? 1) - 1) / 2) * 0.42 + (T ? 0.7 : 0)
    const e = t.edge(a) - 5 - rnd(i, 8) * 6
    put('vrak', t.cx + Math.cos(a) * e, t.cy + Math.sin(a) * e, a + 0.9 + rnd(i, 9), 0.9 + rnd(i, 10) * 0.35, 0.3)
  }
  return out
}

export class Islands {
  readonly group = new THREE.Group()
  /** porost podle vzdálenosti kamery: zblízka podrobný, zdálky jednoduchý nebo žádný */
  private near: { o: THREE.Object3D; x: number; z: number; from: number; to: number }[] = []
  private lamps: { s: THREE.Sprite; phase: number }[] = []
  /** hotovo včetně modelů */
  readonly done: Promise<void>
  private terrains: Terrain[] = []

  /**
   * @param night 0 den … 1 noc (majáky a jejich záře)
   * @param compile přeloží shadery mimo snímek, než se věc objeví
   */
  constructor(islands: Island[], forts: Vec2[], noise: THREE.Texture, private fine: boolean, night: number, compile: (o: THREE.Object3D) => Promise<unknown>) {
    this.group.name = 'ostrovy'
    const mats = new Map<Kind, THREE.Material>()
    const terrains = this.terrains, reefs: Island[] = []
    for (const i of islands) {
      if (i.poly.length < 3) continue
      if (i.kind === 'reef') { reefs.push(i); continue }
      const plan = PLANS[i.id] ?? { kind: 'jungle' as const }
      // městečko hledí k nejbližší pevnosti, jinak k místu, odkud připlouvá hráč
      const c = i.poly[0], fort = forts.find(f => Math.hypot(f.x - c.x, f.y - c.y) < 1600 && !insideOf(i.poly, f))
      const t = new Terrain(i.poly, plan, forts, fort && plan.church ? { x: fort.x - 700, y: fort.y } : { x: 0, y: 0 })
      terrains.push(t)
      let m = mats.get(plan.kind)
      if (!m) mats.set(plan.kind, m = terrainMaterial(STYLES[plan.kind], noise, fine))
      this.group.add(terrainMesh(t, fine, m))
    }
    this.done = loadKit().then(async k => {
      if (!k) return
      const g = new THREE.Group()
      const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })
      const leaf = foliage(noise)
      const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.72, 0.36).multiplyScalar(1 + night * 2.2) })
      for (const t of terrains) this.dress(g, t, k, solid, leaf, glow, night)
      for (const r of reefs) this.reef(g, r, k, solid)
      await compile(g).catch(() => undefined)
      this.group.add(g)
    })
  }

  private dress(g: THREE.Group, t: Terrain, k: Kit, solid: THREE.Material, leaf: THREE.Material, glow: THREE.Material, night: number): void {
    const s = STYLES[t.plan.kind], S = Math.round(t.cx * 3 + t.cy)
    const rnd = (i: number, q: number): number => hashNoise(i * 0.77 + q * 17, q * 3.1 + i * 1.3, S)
    const m = new THREE.Matrix4(), e = new THREE.Euler(), quat = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3()
    const place = (x: number, h: number, y: number, rot: number, a: number, b = a): THREE.Matrix4 =>
      m.compose(v.set(x, h, -y), quat.setFromEuler(e.set(0, rot, 0)), sc.set(a, b, a))
    const things = layout(t)
    const town = new Builder(k), lit = new Builder(k)
    for (const o of things) {
      place(o.x, o.h, o.y, o.rot, o.scale)
      if (o.name === 'vrak') m.multiply(new THREE.Matrix4().makeRotationX(0.32))
      town.put(o.name, m)
      lit.put(o.name, m, 1, true)
      if (o.name === 'majak') {
        const lamp = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo(), color: 0xffc878, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }))
        lamp.position.set(o.x, o.h + 26.8 * o.scale, -o.y)
        lamp.scale.setScalar(30 + night * 90)
        lamp.userData.max = 0.18 + night * 0.8
        this.lamps.push({ s: lamp, phase: rnd(1, 1) * 6 })
        g.add(lamp)
      }
    }
    // skály u paty útesů a na plážích
    const rocks = this.fine ? 34 : 16
    for (let i = 0; i < rocks; i++) {
      const a = rnd(i, 1) * 6.283, d = t.edge(a) + (rnd(i, 2) - 0.45) * 26, x = t.cx + Math.cos(a) * d, y = t.cy + Math.sin(a) * d
      if (t.town && Math.hypot(x - t.town.x, y - t.town.y) < 130) continue
      const q = 0.35 + rnd(i, 3) ** 2 * 1.5
      place(x, Math.max(-0.8, t.height(x, y)), y, rnd(i, 4) * 6.283, q)
      town.put(`skala_${1 + i % 3}`, m, 0.8 + rnd(i, 5) * 0.4)
    }
    for (const o of [town.mesh(solid), lit.mesh(glow)]) if (o) { o.castShadow = this.fine; g.add(o) }

    // porost: koruny v ostrůvcích podle šumu, ne na skále, na pláži ani mezi domy
    const clear = (x: number, y: number, r: number): boolean => things.every(o => Math.hypot(o.x - x, o.y - y) > r + (o.name === 'kostel' ? 14 : 8))
    const slope = (x: number, y: number, h: number): number => Math.hypot(t.height(x + 6, y) - h, t.height(x, y + 6) - h) / 6
    const spots = (want: number, tag: number, min: number, ok: (h: number, d: number, x: number, y: number) => boolean): [number, number, number, number][] => {
      const list: [number, number, number, number][] = []
      for (let i = 0; i < want * 5 && list.length < want; i++) {
        const a = rnd(i, tag) * 6.283, d = t.edge(a) * Math.sqrt(rnd(i, tag + 1)) * 0.985, x = t.cx + Math.cos(a) * d, y = t.cy + Math.sin(a) * d
        const sh = t.shore(x, y)
        if (sh < min) continue
        const h = t.height(x, y)
        if (h < 2 || !ok(h, sh, x, y) || slope(x, y, h) > 0.75 || !clear(x, y, tag === 20 ? 12 : 5)) continue
        list.push([x, y, h, rnd(i, tag + 2)])
      }
      return list
    }
    const area = clamp(t.r / 640, 0.4, 1.3)
    const bushes = spots(Math.round(s.bush * area * (this.fine ? 620 : 190)), 20, 24, (_h, _d, x, y) => noise2(x / 120, y / 120, S + 9) > 0.60 - s.bush * 0.30)
    for (const b of [1, 2]) {
      const list = bushes.filter((_, i) => i % 2 === b - 1), geos = this.fine ? [`dzungle_${b}`, `dzungle_${b}_lod`] : [`dzungle_${b}_lod`]
      if (!list.length) continue
      const col = new THREE.Color()
      geos.forEach((name, n) => {
        const part = k.part.get(name)
        if (!part) return
        const im = new THREE.InstancedMesh(part.geo, leaf, list.length)
        list.forEach(([x, y, h, q], i) => {
          const a = (this.fine ? 0.75 : 1.15) + q * 0.6
          im.setMatrixAt(i, place(x, h - 1.6 * a, y, q * 37, a * 1.1, a * (0.85 + (q * 7 % 1) * 0.5)))
          const w = 0.78 + (q * 13 % 1) * 0.4
          im.setColorAt(i, col.setRGB(w * (1 + (q * 5 % 1) * 0.35), w, w * 0.9))
        })
        im.computeBoundingSphere(); im.receiveShadow = true; im.castShadow = this.fine && n === 0
        g.add(im)
        const swap = t.r + 900
        if (this.fine) this.near.push(n ? { o: im, x: t.cx, z: -t.cy, from: swap, to: 1e9 } : { o: im, x: t.cx, z: -t.cy, from: 0, to: swap })
      })
    }
    const palms = spots(Math.round(s.palm * area * (this.fine ? 130 : 44)), 40, 13, (h, d, x, y) => (d < 95 || h < 16) && noise2(x / 60, y / 60, S + 4) > 0.36)
    k.palms.forEach((p, n) => {
      const list = palms.filter((_, i) => i % k.palms.length === n)
      if (!list.length) return
      const im = new THREE.InstancedMesh(p.geo, p.mat, list.length)
      list.forEach(([x, y, h, q], i) => im.setMatrixAt(i, place(x, h - 0.2, y, q * 91, 0.72 + q * 0.5)))
      im.computeBoundingSphere(); im.castShadow = this.fine
      g.add(im)
      this.near.push({ o: im, x: t.cx, z: -t.cy, from: 0, to: t.r + (this.fine ? 2600 : 1300) })
    })
  }

  /** Útes: tmavé kameny, které v příboji koukají nad hladinu. */
  private reef(g: THREE.Group, r: Island, k: Kit, mat: THREE.Material): void {
    let cx = 0, cy = 0
    for (const p of r.poly) { cx += p.x / r.poly.length; cy += p.y / r.poly.length }
    const t = new Terrain(r.poly, { kind: 'basalt' }, [], { x: 0, y: 0 })
    // písčina má jen pár kamenů, skalnatý útes jich má víc
    const sandy = /shallow|shoal|sandbar/i.test(r.name ?? '')
    const b = new Builder(k), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler()
    const n = sandy ? 7 : 26
    for (let i = 0; i < n; i++) {
      const rnd = (j: number): number => hashNoise(i * 2.3 + j * 7, j * 1.9, Math.round(cx + cy))
      const a = rnd(1) * 6.283, d = t.edge(a) * (0.15 + 0.78 * Math.sqrt(rnd(2)))
      const s = (sandy ? 0.3 : 0.45) + rnd(3) ** 2 * (sandy ? 0.5 : 1.5)
      m.compose(new THREE.Vector3(cx + Math.cos(a) * d, -0.9 - rnd(4) * 1.1, -(cy + Math.sin(a) * d)), q.setFromEuler(e.set(rnd(5) - 0.5, rnd(6) * 6.283, rnd(7) - 0.5)), new THREE.Vector3(s, s * (sandy ? 0.8 : 1.25), s))
      b.put(`skala_${1 + i % 3}`, m, 0.62 + rnd(8) * 0.25)
    }
    const o = b.mesh(mat)
    if (o) { o.castShadow = this.fine; g.add(o) }
  }

  /** Nejnižší výška kamery v bodě scény, aby se nezanořila do kopce. */
  floor(x: number, z: number): number {
    const t = this.terrains.find(q => Math.hypot(x - q.cx, -z - q.cy) < q.r * 1.5)
    return t ? t.height(x, -z) + 9 : -Infinity
  }

  update(time: number, cam: THREE.Vector3): void {
    for (const n of this.near) {
      const d = Math.hypot(cam.x - n.x, cam.y, cam.z - n.z)
      n.o.visible = d >= n.from && d < n.to
    }
    // maják se otáčí: záře pravidelně zesílí
    for (const l of this.lamps) {
      const f = Math.pow(Math.max(0, Math.sin(time * 0.9 + l.phase)), 12)
      ;(l.s.material as THREE.SpriteMaterial).opacity = (l.s.userData.max as number) * (0.5 + 0.5 * f)
    }
  }
}

function insideOf(poly: Vec2[], p: Vec2): boolean {
  let q = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) q = !q
  }
  return q
}

let haloTex: THREE.Texture | null = null
function halo(): THREE.Texture {
  if (haloTex) return haloTex
  const c = document.createElement('canvas'); c.width = c.height = 128
  const x = c.getContext('2d')!, g = x.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.12, 'rgba(255,255,255,.55)'); g.addColorStop(0.4, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)')
  x.fillStyle = g; x.fillRect(0, 0, 128, 128)
  return haloTex = new THREE.CanvasTexture(c)
}
