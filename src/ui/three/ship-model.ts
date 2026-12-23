/**
 * Loď z Blenderu (tools/blender/lode.py). Plachty jsou hlavní ukazatel hry:
 * ráhna se natáčejí podle větru, plátno se nadouvá podle jeho síly, v mrtvém
 * úhlu se třepe, při stažení zmizí na ráhna a po řetězech má díry. Všechno
 * čte přímo stav simulace.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { ShipState, Side, Wind } from '../../sim/types'
import { angleDiff } from '../../sim/vec'
import { offWindAngle, sailEfficiency } from '../../sim/sail'
import { damageMaterial, hullUniforms, SEATS, type HullUniforms } from './damage'

/** Model třídy: soubor v public/models a délka a šířka trupu na vodorysce (m, model je v metrech). */
interface ModelDef { file: string; len: number; beam: number }
export const MODELS: Record<string, ModelDef> = {
  'sloop-albion': { file: 'salupa', len: 21, beam: 6.3 },
  'sloop-pirate': { file: 'salupa-pirat', len: 20.6, beam: 6.9 },
  'courier-castilla': { file: 'kuryr', len: 19.3, beam: 4.9 },
  'brig-albion': { file: 'briga', len: 29.4, beam: 8.4 },
  'brig-pirate': { file: 'briga', len: 29.4, beam: 8.4 },
  'frigate-albion': { file: 'fregata', len: 43, beam: 11.6 },
  'frigate-castilla': { file: 'fregata-castilla', len: 43, beam: 11.6 },
  'merch': { file: 'kupec', len: 33.4, beam: 11.2 },
  'qship-castilla': { file: 'qlod', len: 33.4, beam: 11.2 },
  'galleon-castilla': { file: 'galeona', len: 38, beam: 12.4 },
  'galley-corsair': { file: 'galera', len: 40.2, beam: 6.4 },
  'liner-castilla': { file: 'radova', len: 54.6, beam: 16 },
  'liner-albion': { file: 'radova-albion', len: 51.6, beam: 14.8 },
  'flagship-castilla': { file: 'corona', len: 61.8, beam: 18.4 },
  'fort-coastal': { file: 'pevnost', len: 150, beam: 130 },
}

interface Source { detail: THREE.Object3D | null; lod: THREE.Object3D | null }
const cache = new Map<string, Promise<Source>>()

function load(name: string): Promise<Source> {
  let p = cache.get(name)
  if (!p) {
    const l = new GLTFLoader()
    const one = (f: string): Promise<THREE.Object3D | null> =>
      l.loadAsync(`models/${f}.glb`).then(g => g.scene as THREE.Object3D)
        .catch(e => { console.warn(`model ${f} se nenačetl`, e); return null })
    p = Promise.all([one(name), name === 'ozdoby' ? null : one(`${name}-lod`)]).then(([detail, lod]) => ({ detail, lod }))
    cache.set(name, p)
  }
  return p
}

/** Předem stáhne model, který bude za chvíli potřeba (převlečená Q-loď). */
export const preload = (classId: string): void => { const m = MODELS[classId]; if (m) void load(m.file) }

/** Pod čí vlajkou loď pluje. Piráti jsou v simulaci na straně nepřítele, pozná je třída lodi. */
export type Faction = 'albion' | 'castilla' | 'pirat' | 'kupec'
export function faction(side: Side, classId: string): Faction {
  if (side === 'player') return 'albion'
  if (side === 'neutral') return 'kupec'
  return classId.endsWith('-pirate') || classId.endsWith('-corsair') ? 'pirat' : 'castilla'
}

/**
 * Vzhled stran. Loď se neobarvuje celá: mění se nátěr trupu, pásy u děl, obruby
 * (`trup_lem`), odstín plátna a zlacení; dřevo a paluba zůstávají dřevem, jen
 * piráti je mají zašlé. Ornament (figura, znak na zádi) je v ozdoby.glb.
 * Stejné barvy má tools/blender/nahled.py (`--strana`).
 */
interface Livery { hull: number; band: number; wale: number; sail: number; gold: number; pennant: number; wood?: number; deck?: number; sailKind: 0 | 1 | 2; worn: boolean }
const LIVERY: Record<Faction, Livery> = {
  albion: { hull: 0x24406e, band: 0xefe7d2, wale: 0x15233c, sail: 0xf7f0df, gold: 0xe8ae3c, pennant: 0x24406e, sailKind: 0, worn: false },
  castilla: { hull: 0x86241a, band: 0xc9972f, wale: 0x231916, sail: 0xebd9b4, gold: 0xe8ae3c, pennant: 0x86241a, sailKind: 1, worn: false },
  pirat: { hull: 0x3b3026, band: 0x5f4c35, wale: 0x1d1813, sail: 0x5a4e41, gold: 0x7d6236, pennant: 0x141212, wood: 0x8a6a47, deck: 0x9a835f, sailKind: 2, worn: true },
  kupec: { hull: 0x74512f, band: 0xa98a5c, wale: 0x2f2318, sail: 0xd9c39a, gold: 0x9c7b3e, pennant: 0x3c6b5b, sailKind: 0, worn: false },
}

/** Co visí na zádi: vlajka strany, nebo bílá, když se loď vzdala. */
export type Colours = Faction | 'bila'
const flagTex: Partial<Record<Colours, THREE.Texture>> = {}
/** Smyšlené vlajky: Albion modrobílá s hvězdou, Castilla rudozlatá s korunou, piráti lebka, kupci zelený pruh. */
function flag(side: Colours): THREE.Texture {
  if (flagTex[side]) return flagTex[side]!
  const c = document.createElement('canvas'); c.width = 128; c.height = 80
  const x = c.getContext('2d')!
  const star = (cx: number, cy: number, r: number): void => {
    x.beginPath()
    for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, q = i % 2 ? r * 0.42 : r; x.lineTo(cx + Math.sin(a) * q, cy - Math.cos(a) * q) }
    x.closePath(); x.fill()
  }
  if (side === 'bila') {
    // prostěradlo z kapitánské kajuty: nažloutlé, se záhyby
    x.fillStyle = '#f6f3ea'; x.fillRect(0, 0, 128, 80)
    x.fillStyle = 'rgba(120,112,92,.16)'
    for (const px of [18, 47, 83, 108]) x.fillRect(px, 0, 5, 80)
  } else if (side === 'albion') {
    x.fillStyle = '#f1ece0'; x.fillRect(0, 0, 128, 80)
    x.fillStyle = '#1d3f7a'; x.fillRect(0, 0, 128, 26); x.fillRect(0, 54, 128, 26)
    x.fillStyle = '#d9a93a'; star(34, 40, 19)
  } else if (side === 'castilla') {
    x.fillStyle = '#a3201b'; x.fillRect(0, 0, 128, 80)
    x.fillStyle = '#e0ab35'; x.beginPath(); x.moveTo(0, 0); x.lineTo(52, 40); x.lineTo(0, 80); x.fill()
    x.beginPath(); x.moveTo(72, 54); x.lineTo(68, 28); x.lineTo(80, 38); x.lineTo(88, 24); x.lineTo(96, 38); x.lineTo(108, 28); x.lineTo(104, 54); x.fill()
  } else if (side === 'pirat') {
    x.fillStyle = '#121010'; x.fillRect(0, 0, 128, 80)
    x.strokeStyle = x.fillStyle = '#e4dcc6'; x.lineWidth = 6; x.lineCap = 'round'
    x.beginPath(); x.moveTo(38, 66); x.lineTo(90, 34); x.moveTo(38, 34); x.lineTo(90, 66); x.stroke()
    for (const [px, py] of [[36, 64], [40, 69], [92, 64], [88, 69], [36, 36], [40, 31], [92, 36], [88, 31]]) { x.beginPath(); x.arc(px, py, 4.5, 0, 7); x.fill() }
    x.beginPath(); x.ellipse(64, 32, 19, 18, 0, 0, 7); x.fill(); x.fillRect(54, 42, 20, 14)
    x.fillStyle = '#121010'
    for (const px of [56, 72]) { x.beginPath(); x.arc(px, 33, 5.2, 0, 7); x.fill() }
    x.beginPath(); x.moveTo(64, 38); x.lineTo(60, 45); x.lineTo(68, 45); x.fill()
    for (const px of [58, 63, 68]) x.fillRect(px, 48, 2, 8)
    // roztřepený konec
    x.globalCompositeOperation = 'destination-out'
    for (let i = 0; i < 7; i++) { x.beginPath(); x.moveTo(130, i * 12 - 2); x.lineTo(108 - (i * 37 % 17), i * 12 + 5); x.lineTo(130, i * 12 + 8); x.fill() }
  } else {
    x.fillStyle = '#d8cba4'; x.fillRect(0, 0, 128, 80)
    x.fillStyle = '#3c6b5b'; x.fillRect(0, 28, 128, 24)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.flipY = false
  t.anisotropy = 4
  return flagTex[side] = t
}

let emblem: THREE.Texture | null = null
/** Koruna, kterou má Castilla namalovanou na velkých plachtách. */
function emblemTex(): THREE.Texture {
  if (emblem) return emblem
  const c = document.createElement('canvas'); c.width = c.height = 128
  const x = c.getContext('2d')!
  x.fillStyle = '#000'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#fff'
  x.beginPath(); x.moveTo(24, 88); x.lineTo(12, 42); x.lineTo(38, 62); x.lineTo(46, 28); x.lineTo(64, 56); x.lineTo(82, 28); x.lineTo(90, 62); x.lineTo(116, 42); x.lineTo(104, 88); x.fill()
  x.fillRect(24, 94, 80, 12)
  for (const [px, py] of [[12, 37], [46, 22], [82, 22], [116, 37]]) { x.beginPath(); x.arc(px, py, 6.5, 0, 7); x.fill() }
  x.fillRect(60, 14, 8, 30); x.fillRect(52, 22, 24, 8)
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.anisotropy = 4
  return emblem = t
}

interface OarUniforms { uPhase: { value: number }; uRow: { value: number } }
interface SailUniforms { uTime: { value: number }; uFlap: { value: number }; uSet: { value: THREE.Vector3 }; uTorn: { value: number }; uSun: { value: THREE.Vector3 }; uSunCol: { value: THREE.Color } }

/**
 * Plátno: třepání, svinování odspodu nahoru, díry od řetězů a prosvítání slunce.
 * Buňka UV mřížky 4×4 říká, která plachta to je (viz `bunka_uv` v lode.py).
 */
function sailMaterial(src: THREE.MeshStandardMaterial, u: SailUniforms, noise: THREE.Texture, lv: Livery): THREE.MeshStandardMaterial {
  const m = src.clone()
  m.color.setHex(lv.sail)
  m.side = THREE.DoubleSide
  m.roughness = 0.95; m.metalness = 0
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u, { uNoise: { value: noise }, uEmblem: { value: lv.sailKind === 1 ? emblemTex() : null } })
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uFlap; varying vec2 vS; varying vec3 vWN;`)
      .replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>
        vS = uv; vec2 cuv = fract(uv * 4.0);
        float fl = sin(uTime * 9.0 + cuv.x * 7.0 + position.y * 0.9) * 0.55 + sin(uTime * 14.3 - cuv.y * 9.0 + position.z) * 0.45;
        float hold = cuv.y * (0.35 + 0.65 * sin(cuv.x * 3.14159));
        vec3 fd = objectNormal * fl * hold * (uFlap * 0.95 + 0.035);
        // příčné plachty (buňky 0–8 a royaly) mají za sebou stěžeň: dozadu se jen opřou, dopředu plácají
        float cv = floor(uv.y * 4.0) * 4.0 + floor(uv.x * 4.0);
        if (cv < 8.5 || (cv > 12.5 && cv < 14.5)) fd.x = max(fd.x, -0.08) + abs(min(fd.x, 0.0)) * 0.35;
        transformed += fd;
        vWN = normalize(mat3(modelMatrix) * objectNormal);`)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSet, uSun, uSunCol; uniform float uTorn; uniform sampler2D uNoise, uEmblem; varying vec2 vS; varying vec3 vWN;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 cuv = fract(vS * 4.0); float cell = floor(vS.y * 4.0) * 4.0 + floor(vS.x * 4.0);
        float tier = 1.0;                                   // 0 spodní, 1 košová, 2 bram a royal
        if (cell < 8.5) tier = mod(cell, 3.0); else if (cell > 12.5 && cell < 14.5) tier = 2.0;
        float open = tier < 0.5 ? uSet.x : (tier < 1.5 ? uSet.y : uSet.z);
        if (cuv.y > open + 0.001) discard;
        float n = texture2D(uNoise, vS * 5.0 + cell * 0.13).r;
        float hole = n - (uTorn < 0.02 ? 1.05 : mix(0.84, 0.51, pow(uTorn, 0.75)));
        if (hole > 0.0) discard;
        diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.05, -hole));
        ${lv.sailKind === 1 ? `{                              // rudá koruna na košové (řada 1) předního a hlavního stěžně
          vec2 e = (cuv - vec2(0.5, 0.56)) * vec2(2.1, 2.1) + 0.5;
          if ((cell == 1.0 || cell == 4.0) && e.x > 0.0 && e.x < 1.0 && e.y > 0.0 && e.y < 1.0)
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.33, 0.022, 0.012), texture2D(uEmblem, e).r * (0.74 + 0.26 * n));
        }` : ''}
        ${lv.sailKind === 2 ? `{                              // piráti: záplaty, špína a potrhaný spodní lem
          vec2 g = floor(cuv * vec2(7.0, 6.0) + cell * 3.7);
          float h = fract(sin(dot(g, vec2(12.99, 78.23))) * 43758.5);
          vec2 f = fract(cuv * vec2(7.0, 6.0) + cell * 3.7);
          float in_ = step(0.09, f.x) * step(f.x, 0.91) * step(0.12, f.y) * step(f.y, 0.88);
          if (h > 0.86) diffuseColor.rgb *= mix(0.6, h > 0.95 ? 1.9 : 1.35, in_);
          diffuseColor.rgb *= 0.62 + 0.75 * n;
          if (cuv.y > open - 0.10 * texture2D(uNoise, vec2(vS.x * 9.0, cell * 0.31)).r - 0.02) discard;
        }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 fN = normalize(vWN) * (gl_FrontFacing ? 1.0 : -1.0);
        totalEmissiveRadiance += diffuseColor.rgb * uSunCol * max(dot(-fN, uSun), 0.0) * 0.30;`)
  }
  m.customProgramCacheKey = () => `platno${lv.sailKind}`
  return m
}

/** Zašlý trup pirátů: prkna z různých lodí, tu a tam cizí barva. Vzor drží na trupu, ne na obrazovce. */
function wornMaterial(m: THREE.MeshStandardMaterial): void {
  m.roughness = 0.85
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHull;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position;')
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vHull;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float row = floor(vHull.y / 0.42), h1 = fract(sin(row * 91.7) * 4375.5);
        float col = floor((vHull.x + h1 * 9.0) / 2.6), h = fract(sin(col * 12.99 + row * 78.23 + step(0.0, vHull.z) * 5.1) * 43758.5);
        diffuseColor.rgb *= 0.70 + 0.62 * h;
        if (h > 0.90) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.25, 0.18), 0.65);
        else if (h < 0.05) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.05, 0.035), 0.7);`)
  }
  m.customProgramCacheKey = () => 'zasly'
}

/** Vesla: UV.x je vzdálenost od havlinky (0) k listu (1), podle ní celé veslo zabírá. */
function oarMaterial(src: THREE.MeshStandardMaterial, u: OarUniforms): THREE.MeshStandardMaterial {
  const m = src.clone()
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u)
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uPhase, uRow;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float ph = uPhase + uv.y * 0.35;
        transformed.x += cos(ph) * 1.9 * uv.x * uRow;
        transformed.y += (max(0.0, sin(ph)) * 1.5 * uRow + (1.0 - uRow) * 1.6) * uv.x;`)
  }
  m.customProgramCacheKey = () => 'veslo'
  return m
}

/** Vlajka a plamenec vlají pořád, síla podle větru. */
function flagMaterial(src: THREE.MeshStandardMaterial, u: SailUniforms, tex: THREE.Texture | null, col: number | null): THREE.MeshStandardMaterial {
  const m = src.clone()
  m.side = THREE.DoubleSide
  if (tex) { m.map = tex; m.color.setHex(0xffffff) }
  if (col !== null) m.color.setHex(col)
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uTime: u.uTime })
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float along = clamp(-position.x / 4.0, 0.0, 3.0);
        transformed.z += sin(uTime * 7.0 + position.x * 1.7) * 0.32 * along;
        transformed.y += sin(uTime * 5.1 + position.x * 1.1) * 0.10 * along;`)
  }
  if (tex) m.alphaTest = 0.5
  m.customProgramCacheKey = () => (tex ? 'vlajka' : 'plamenec')
  return m
}

/** Ozdoby stran (figury a znaky), společné pro všechny lodě. */
const loadOrnaments = (): Promise<THREE.Object3D | null> => load('ozdoby').then(s => s.detail)

let stump: THREE.CylinderGeometry | null = null
const stumpGeo = (): THREE.CylinderGeometry => stump ??= new THREE.CylinderGeometry(0.75, 1, 1, 7).translate(0, 0.5, 0)

interface Rig {
  root: THREE.Object3D
  yards: THREE.Object3D[]
  square: THREE.Mesh[]; fore: THREE.Mesh[]
  furled: THREE.Object3D[]
  /** vratiplachta a latinské plachty: otáčejí se kolem stěžně na závětrnou stranu */
  gaffs: THREE.Object3D[]; gaffsFurled: THREE.Object3D[]
  oars: THREE.Object3D[]
  masts: { node: THREE.Object3D; stump: THREE.Object3D }[]
  flags: THREE.Object3D[]
  /** plátno vlajky na zádi (kvůli výměně) */
  cloth: THREE.MeshStandardMaterial | null
  /** jen pevnost: zdi, které se sesypou */
  walls: THREE.Object3D[]
}

const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t) }

export class ShipModel {
  readonly group = new THREE.Group()
  /** ústí děl v souřadnicích lodi, od přídě k zádi */
  readonly guns: { port: THREE.Vector3[]; stbd: THREE.Vector3[]; bow: THREE.Vector3; stern: THREE.Vector3 } =
    { port: [], stbd: [], bow: new THREE.Vector3(26, 5, 0), stern: new THREE.Vector3(-22, 6, 0) }
  ready = false
  private detail: Rig | null = null
  private lod: Rig | null = null
  private u: SailUniforms
  private brace = 0
  private belly = 0
  private set = 1
  private flap = 0
  private first = true
  private oar: OarUniforms = { uPhase: { value: 0 }, uRow: { value: 0 } }
  /** průběh pádu stěžně podle pořadí od přídě: 0 stojí, 1 je přes palubu */
  private fallen: number[] = []
  private fallSide = 1
  /** místa na palubě, kde může hořet, od přídě k zádi */
  readonly seats: THREE.Vector3[] = []
  private hull: HullUniforms
  private shown: Colours
  /** výměna vlajky: 1 vlaje, 0 je dole */
  private hoist = 1
  private ruin = 0
  private side: Faction
  private len: number

  constructor(sh: ShipState, noise: THREE.Texture, private lodDist: number, classId = sh.classId) {
    this.side = faction(sh.side, classId)
    this.len = MODELS[classId].len
    this.shown = this.side
    this.hull = hullUniforms(noise)
    this.u = {
      uTime: { value: 0 }, uFlap: { value: 0 }, uSet: { value: new THREE.Vector3(1, 1, 1) },
      uTorn: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
    }
    void Promise.all([load(MODELS[classId].file), loadOrnaments()]).then(([src, orn]) => {
      if (this.gone) return
      if (src.lod) this.lod = this.prepare(src.lod, noise, null)
      if (src.detail) this.detail = this.prepare(src.detail, noise, orn)
      this.ready = !!(this.lod || this.detail)
    })
  }

  private prepare(src: THREE.Object3D, noise: THREE.Texture, orn: THREE.Object3D | null): Rig {
    const root = src.clone(true)
    const mats = new Map<string, THREE.Material>()
    const livery = LIVERY[this.side]
    // ozdoby strany: figura pod čelen, znak na záď
    if (orn) for (const [hook, kind] of [['figura', 'figura'], ['znak_zad', 'znak']]) {
      const at = root.getObjectByName(hook), o = orn.getObjectByName(`${kind}_${this.side}`)
      if (at && o) at.add(o.clone(true))
    }
    const walls: THREE.Object3D[] = [], fort = this.len > 100
    root.traverse(o => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const inHull = o.name === 'trup' || o.parent?.name === 'trup'
      const old = m.material as THREE.MeshStandardMaterial
      const key = old.name + (old.name === 'latka' ? o.name : old.name === 'platno' && m.morphTargetInfluences ? 'dme' : '') + (inHull ? '#' : '')
      let mat = mats.get(key)
      if (!mat) {
        if (old.name === 'platno') {
          if (m.morphTargetInfluences) mat = sailMaterial(old, this.u, noise, livery)
          else { const c = old.clone(); c.color.setHex(livery.sail); mat = c }
        } else if (old.name === 'latka') mat = flagMaterial(old, this.u, o.name === 'vlajka' ? flag(this.side) : null, o.name === 'vlajka' ? null : livery.pennant)
        else if (old.name === 'veslo') mat = oarMaterial(old, this.oar)
        else {
          const c = old.clone()
          if (old.name === 'trup_barva') c.color.setHex(livery.hull)
          if (old.name === 'trup_pruh') c.color.setHex(livery.band)
          if (old.name === 'trup_lem') c.color.setHex(livery.wale)
          if (old.name === 'drevo' && livery.wood) c.color.setHex(livery.wood)
          if (old.name === 'paluba' && livery.deck) c.color.setHex(livery.deck)
          if (livery.worn && /^trup_/.test(old.name)) wornMaterial(c)
          if (old.name === 'zlato') { c.color.setHex(livery.gold); c.metalness = livery.worn ? 0.3 : 0.55; c.roughness = livery.worn ? 0.6 : 0.38 }
          if (old.name === 'sklo') { c.emissive.setHex(0xffb35c); c.emissiveIntensity = 0.55; c.roughness = 0.2 }
          // díry a ohoření jen na trupu; skála pod pevností zůstane celá
          if (inHull && !/^(lano|skala|trava|kov)$/.test(old.name)) damageMaterial(c, this.hull, fort)
          mat = c
        }
        mats.set(key, mat)
      }
      if (fort && inHull && !/^(skala|trava)$/.test(old.name)) walls.push(m)
      if (inHull && !this.seats.length && /^(paluba|dlazba)$/.test(old.name)) this.findSeats(m, fort)
      m.material = mat
      m.castShadow = old.name !== 'lano'
      m.receiveShadow = true
      // nadmuté plátno přesahuje klidové obaly
      if (m.morphTargetInfluences) m.frustumCulled = false
    })
    const get = (n: string): THREE.Object3D | null => root.getObjectByName(n) ?? null
    const meshes = (n: string): THREE.Mesh[] => {
      const out: THREE.Mesh[] = []
      get(n)?.traverse(o => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).morphTargetInfluences) out.push(o as THREE.Mesh) })
      return out
    }
    const list = (ns: string[]): THREE.Object3D[] => ns.map(get).filter((o): o is THREE.Object3D => !!o)
    if (!this.guns.port.length) {
      root.updateMatrixWorld(true)
      for (let i = 1; i <= 40; i++) {
        const nn = String(i).padStart(2, '0'), l = get(`delo_L_${nn}`), p = get(`delo_P_${nn}`)
        if (!l || !p) break
        this.guns.port.push(l.getWorldPosition(new THREE.Vector3()))
        this.guns.stbd.push(p.getWorldPosition(new THREE.Vector3()))
      }
      get('stihaci_prid')?.getWorldPosition(this.guns.bow)
      get('stihaci_zad')?.getWorldPosition(this.guns.stern)
    }
    // pahýl, který zůstane po padlém stěžni
    const wood = mats.get('drevo') ?? new THREE.MeshStandardMaterial({ color: 0xc79f66 })
    const masts = list(['stezen_1', 'stezen_2', 'stezen_3']).map(node => {
      const k = this.len, stump = new THREE.Mesh(stumpGeo(), wood)
      stump.position.copy(node.position); stump.scale.set(k * 0.011, k * 0.05, k * 0.011); stump.visible = false; stump.castShadow = true
      root.add(stump)
      return { node, stump }
    })
    const cloth = root.getObjectByName('vlajka') as THREE.Mesh | undefined
    this.group.add(root)
    return {
      walls, cloth: (cloth?.material as THREE.MeshStandardMaterial | undefined) ?? null,
      root, yards: list(['rahna_1', 'rahna_2', 'rahna_3']), masts,
      square: ['plachty_1', 'plachty_2', 'plachty_3'].flatMap(meshes),
      fore: ['kosatky', 'vratiplachta', 'latina_1', 'latina_2', 'latina_3'].flatMap(meshes),
      furled: list(['svinute_1', 'svinute_2', 'svinute_3', 'kosatky_svinute']),
      gaffs: list(['vratiplachta', 'latina_1', 'latina_2', 'latina_3']),
      gaffsFurled: list(['vratiplachta_svinuta', 'latina_1_svinuta', 'latina_2_svinuta', 'latina_3_svinuta']),
      oars: list(['vesla_L', 'vesla_P']),
      flags: list(['vlajka', 'plamenec']),
    }
  }

  /** Ohniska požáru: vrcholy paluby nejblíž ose lodi, ve třech místech podél trupu. */
  private findSeats(deck: THREE.Mesh, fort: boolean): void {
    const p = deck.geometry.attributes.position, v = new THREE.Vector3()
    for (const f of [0.06, -0.24, 0.3].slice(0, SEATS)) {
      let best = Infinity
      const at = new THREE.Vector3()
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p as THREE.BufferAttribute, i)
        // z více palub nad sebou ta nejvyšší
        const d = Math.abs(v.x - f * this.len * (fort ? 0.5 : 1)) + Math.abs(v.z) * 0.6 - v.y * 1.5
        if (d < best) { best = d; at.copy(v) }
      }
      at.z *= 0.4
      this.seats.push(at)
    }
    this.seats.forEach((s, i) => this.hull.uSeat.value[i].copy(s))
  }

  /** rozbití levoboku a pravoboku a síla požáru (0..1) */
  hurt(port: number, stbd: number, fire: number, time: number): void { this.hull.uDmg.value.set(port, stbd, fire, time % 1000) }

  /** pevnost se sype: 0 stojí, 1 rozvaliny */
  crumble(k: number): void {
    this.ruin = k
    for (const r of [this.detail, this.lod]) if (r) {
      r.walls.forEach((w, i) => { w.scale.y = 1 - (0.68 + (i % 4) * 0.05) * k; w.position.y = 11 * (1 - w.scale.y); w.rotation.z = Math.sin(i * 2.4) * 0.05 * k; w.rotation.x = Math.cos(i * 1.7) * 0.05 * k })
    }
    this.hull.uDmg.value.set(Math.max(this.hull.uDmg.value.x, k), Math.max(this.hull.uDmg.value.y, k), this.hull.uDmg.value.z, this.hull.uDmg.value.w)
  }

  /** Stará vlajka jde dolů, nová nahoru; plamenec nese jen loď, která ještě bojuje. */
  private updateFlag(sh: ShipState, rig: Rig, want: Colours, dt: number, first: boolean): void {
    if (first) { this.shown = want; this.hoist = 1 }
    if (this.shown !== want) { this.hoist = Math.max(0, this.hoist - dt / 1.4); if (this.hoist === 0) this.shown = want } else this.hoist = Math.min(1, this.hoist + dt / 1.8)
    if (rig.cloth && rig.cloth.map !== flag(this.shown)) rig.cloth.map = flag(this.shown)
    for (const f of rig.flags) {
      if (f.name === 'vlajka') { f.scale.setScalar(Math.max(0.01, this.hoist)); f.visible = this.hoist > 0.02 && this.ruin < 0.15 } else f.visible = !sh.surrendered && !sh.boarded
    }
  }

  /** wind = místní vítr u lodi; camDist volí detailní, nebo zjednodušený model */
  update(sh: ShipState, wind: Wind, time: number, dt: number, camDist: number, sun: THREE.Vector3, sunCol: THREE.Color, colours: Colours = this.side): void {
    const near = camDist < this.lodDist
    const rig = near ? this.detail ?? this.lod : this.lod ?? this.detail
    if (!rig) return
    if (this.detail) this.detail.root.visible = rig === this.detail
    if (this.lod) this.lod.root.visible = rig === this.lod

    // kam fouká vůči lodi: 0 = do zad, ±π = přímo do přídě; kladné = vane na levobok
    const rel = angleDiff(wind.dir, sh.heading)
    const eff = sailEfficiency(offWindAngle(sh.heading, wind))
    const strength = Math.min(1.1, Math.pow(wind.speed / 9, 0.7))
    const setWant = sh.sailsUp && !sh.surrendered ? Math.max(0.05, sh.trim) : 0
    const braceWant = Math.max(-1.02, Math.min(1.02, rel * 0.5))
    const luff = 1 - smooth(0.02, 0.42, eff)
    const bellyWant = (0.12 + 0.95 * strength * smooth(0, 0.6, eff)) * (1 - luff * 0.9)
    const k = (rate: number): number => this.first ? 1 : 1 - Math.exp(-rate * dt)
    this.brace += (braceWant - this.brace) * k(0.9)
    this.belly += (bellyWant - this.belly) * k(1.6)
    this.set += (setWant - this.set) * k(0.8)
    this.flap += (luff * (0.35 + 0.65 * Math.min(1, wind.speed / 8)) - this.flap) * k(2)
    this.updateFlag(sh, rig, colours, dt, this.first)
    this.first = false

    const s = this.set
    this.u.uTime.value = time + sh.id * 3.7
    this.u.uFlap.value = this.flap
    // ubírání plátna: nejdřív brámové, pak spodní, nakonec košové
    this.u.uSet.value.set(smooth(0.3, 0.55, s), smooth(0.04, 0.3, s), smooth(0.5, 0.72, s))
    this.u.uTorn.value = 1 - Math.max(0, Math.min(1, sh.subsystems.rigging))
    this.u.uSun.value.copy(sun)
    this.u.uSunCol.value.copy(sunCol)

    const breathe = 1 + Math.sin(time * 1.3 + sh.id) * 0.04
    for (const y of rig.yards) y.rotation.y = this.brace
    for (const m of rig.square) { m.morphTargetInfluences![0] = this.belly * breathe; m.visible = s > 0.05 }
    // kosatky a vratiplachta se vzdouvají na závětrnou stranu (+Z = pravobok)
    const lee = rel > 0 ? -1 : 1
    const foreBelly = lee * this.belly * smooth(0.15, 0.7, Math.abs(rel)) * breathe
    for (const m of rig.fore) { m.morphTargetInfluences![0] = foreBelly; m.visible = s > 0.05 }
    const boom = Math.abs(rel) > 2.9 ? 0 : -Math.sign(rel || 1) * (0.18 + 0.75 * smooth(0, 1, 1 - Math.abs(rel) / Math.PI))
    for (const g of rig.gaffs) { g.rotation.y = boom; g.visible = s > 0.05 }
    for (const g of rig.gaffsFurled) g.visible = s <= 0.05
    this.updateMasts(sh, rig, lee, dt)
    // vesla: galéra je má venku pořád, šalupy je vystrčí jen při veslování
    const row = sh.oaring && !sh.surrendered ? 1 : 0
    this.oar.uRow.value += (row - this.oar.uRow.value) * k(1.5)
    this.oar.uPhase.value += dt * 2.6
    for (const o of rig.oars) o.visible = sh.classId === 'galley-corsair' || this.oar.uRow.value > 0.03
    for (const f of rig.furled) f.visible = s <= 0.12
    // vlajky míří po větru (v klidu visí k zádi modelu, tedy k −X)
    for (const f of rig.flags) f.rotation.y = rel - Math.PI
  }

  /**
   * Rozstřílené ráhnoví bere stěžně: pod 35 % jde přes palubu zadní, pod 12 % další.
   * Padá celý uzel stěžně, tedy i s ráhny, plachtami a stěhy; po dopadu zmizí a zůstane
   * pahýl. Přední stěžeň vícestěžníku stojí, drží na něm stěhy ostatních i kosatky.
   */
  private updateMasts(sh: ShipState, rig: Rig, lee: number, dt: number): void {
    const n = rig.masts.length, hp = sh.subsystems.rigging
    const down = n > 1 ? Math.min(n - 1, hp < 0.12 ? 2 : hp < 0.35 ? 1 : 0) : hp < 0.12 ? 1 : 0
    for (let i = 0; i < n; i++) {
      const falls = i >= n - down, was = this.fallen[i] ?? (falls ? 1 : 0)
      if (falls && was === 0) this.fallSide = lee
      const f = this.fallen[i] = falls ? Math.min(1, was + dt / 3.2) : 0
      const { node, stump } = rig.masts[i]
      node.visible = f < 1
      stump.visible = f > 0
      // vlajka na padlém stěžni (Corona) se vztyčí znovu na zádi
      if (f >= 1) for (const g of rig.flags) if (g.name === 'vlajka' && g.parent === node) { rig.root.add(g); g.position.set(-this.len * 0.53, this.len * 0.42, 0) }
      // zrychluje jako kácený strom, na závětrnou stranu a trochu k zádi
      node.rotation.x = this.fallSide * f * f * 1.85
      node.rotation.z = f * f * 0.25
      node.position.y = stump.position.y - Math.max(0, f - 0.7) * 14
    }
  }

  private gone = false
  dispose(): void {
    this.gone = true
    for (const r of [this.detail, this.lod]) r?.root.traverse(o => {
      const m = o as THREE.Mesh
      if (m.isMesh) (m.material as THREE.Material).dispose()
    })
  }
}
