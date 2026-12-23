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

/**
 * Které třídy kreslí model a v jakém měřítku. Vlastní model mají zatím jen
 * fregaty; ostatní třístěžníky si ji půjčují v jiné velikosti, dokud nebudou
 * hotové. Šalupu, brigu a galéru kreslí plot3d po staru, mají jinou siluetu.
 */
const MODELS: Record<string, { file: string; scale: number }> = {
  'frigate-albion': { file: 'fregata', scale: 1 },
  'frigate-castilla': { file: 'fregata', scale: 1 },
  'merch': { file: 'fregata', scale: 0.84 },
  'qship-castilla': { file: 'fregata', scale: 0.84 },
  'galleon-castilla': { file: 'fregata', scale: 1.05 },
  'liner-castilla': { file: 'fregata', scale: 1.28 },
  'liner-albion': { file: 'fregata', scale: 1.28 },
  'flagship-castilla': { file: 'fregata', scale: 1.42 },
}
export const modelScale = (classId: string): number => MODELS[classId]?.scale ?? 1
export const hasModel = (classId: string): boolean => classId in MODELS

/** délka trupu a šířka na vodorysce modelu (m) */
export const MODEL_LEN = 43, MODEL_BEAM = 11.6

interface Source { detail: THREE.Object3D | null; lod: THREE.Object3D | null }
const cache = new Map<string, Promise<Source>>()

function load(name: string): Promise<Source> {
  let p = cache.get(name)
  if (!p) {
    const l = new GLTFLoader()
    const one = (f: string): Promise<THREE.Object3D | null> =>
      l.loadAsync(`models/${f}.glb`).then(g => g.scene as THREE.Object3D)
        .catch(e => { console.warn(`model ${f} se nenačetl`, e); return null })
    p = Promise.all([one(name), one(`${name}-lod`)]).then(([detail, lod]) => ({ detail, lod }))
    cache.set(name, p)
  }
  return p
}

/** Barvy stran: trup, pruh děl, vlajka. Trup zůstává lodí, ne obarvenou figurkou. */
const LIVERY: Record<Side, { hull: number; band: number }> = {
  player: { hull: 0x24406e, band: 0xefe7d2 },
  enemy: { hull: 0x6d2018, band: 0xc9972f },
  neutral: { hull: 0x4a3622, band: 0xb79f74 },
}

let flagTex: Partial<Record<Side, THREE.Texture>> = {}
/** Smyšlené vlajky obou korun: Albion modrobílá s hvězdou, Castilla rudozlatá s korunou. */
function flag(side: Side): THREE.Texture {
  if (flagTex[side]) return flagTex[side]!
  const c = document.createElement('canvas'); c.width = 128; c.height = 80
  const x = c.getContext('2d')!
  const star = (cx: number, cy: number, r: number): void => {
    x.beginPath()
    for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, q = i % 2 ? r * 0.42 : r; x.lineTo(cx + Math.sin(a) * q, cy - Math.cos(a) * q) }
    x.closePath(); x.fill()
  }
  if (side === 'player') {
    x.fillStyle = '#f1ece0'; x.fillRect(0, 0, 128, 80)
    x.fillStyle = '#1d3f7a'; x.fillRect(0, 0, 128, 26); x.fillRect(0, 54, 128, 26)
    x.fillStyle = '#d9a93a'; star(34, 40, 19)
  } else if (side === 'enemy') {
    x.fillStyle = '#a3201b'; x.fillRect(0, 0, 128, 80)
    x.fillStyle = '#e0ab35'; x.beginPath(); x.moveTo(0, 0); x.lineTo(52, 40); x.lineTo(0, 80); x.fill()
    x.beginPath(); x.moveTo(72, 54); x.lineTo(68, 28); x.lineTo(80, 38); x.lineTo(88, 24); x.lineTo(96, 38); x.lineTo(108, 28); x.lineTo(104, 54); x.fill()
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

interface SailUniforms { uTime: { value: number }; uFlap: { value: number }; uSet: { value: THREE.Vector3 }; uTorn: { value: number }; uSun: { value: THREE.Vector3 }; uSunCol: { value: THREE.Color } }

/** Plátno: třepání, svinování odspodu nahoru, díry od řetězů a prosvítání slunce. */
function sailMaterial(src: THREE.MeshStandardMaterial, u: SailUniforms, noise: THREE.Texture): THREE.MeshStandardMaterial {
  const m = src.clone()
  m.side = THREE.DoubleSide
  m.roughness = 0.95; m.metalness = 0
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u, { uNoise: { value: noise } })
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uFlap; varying vec2 vS; varying vec3 vWN;`)
      .replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>
        vS = uv; vec2 cuv = fract(uv * 4.0);
        float fl = sin(uTime * 9.0 + cuv.x * 7.0 + position.y * 0.9) * 0.55 + sin(uTime * 14.3 - cuv.y * 9.0 + position.z) * 0.45;
        float hold = cuv.y * (0.35 + 0.65 * sin(cuv.x * 3.14159));
        transformed += objectNormal * fl * hold * (uFlap * 0.95 + 0.035);
        vWN = normalize(mat3(modelMatrix) * objectNormal);`)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSet, uSun, uSunCol; uniform float uTorn; uniform sampler2D uNoise; varying vec2 vS; varying vec3 vWN;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 cuv = fract(vS * 4.0); float cell = floor(vS.y * 4.0) * 4.0 + floor(vS.x * 4.0);
        float tier = 1.0;                                   // 0 spodní, 1 košová, 2 bram
        if (cell < 5.5) tier = mod(cell, 3.0); else if (cell < 7.5) tier = cell - 5.0;
        float open = tier < 0.5 ? uSet.x : (tier < 1.5 ? uSet.y : uSet.z);
        if (cuv.y > open + 0.001) discard;
        float n = texture2D(uNoise, vS * 5.0 + cell * 0.13).r;
        float hole = n - mix(1.05, 0.54, uTorn);
        if (hole > 0.0) discard;
        diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.05, -hole));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 fN = normalize(vWN) * (gl_FrontFacing ? 1.0 : -1.0);
        totalEmissiveRadiance += diffuseColor.rgb * uSunCol * max(dot(-fN, uSun), 0.0) * 0.30;`)
  }
  m.customProgramCacheKey = () => 'platno'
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
  m.customProgramCacheKey = () => (tex ? 'vlajka' : 'plamenec')
  return m
}

interface Rig {
  root: THREE.Object3D
  yards: THREE.Object3D[]
  square: THREE.Mesh[]; fore: THREE.Mesh[]
  furled: THREE.Object3D[]
  spanker: THREE.Object3D | null; spankerFurled: THREE.Object3D | null
  flags: THREE.Object3D[]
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

  constructor(sh: ShipState, noise: THREE.Texture, private lodDist: number) {
    this.u = {
      uTime: { value: 0 }, uFlap: { value: 0 }, uSet: { value: new THREE.Vector3(1, 1, 1) },
      uTorn: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
    }
    this.group.scale.setScalar(modelScale(sh.classId))
    void load(MODELS[sh.classId].file).then(src => {
      if (src.lod) this.lod = this.prepare(src.lod, sh.side, noise)
      if (src.detail) this.detail = this.prepare(src.detail, sh.side, noise)
      this.ready = !!(this.lod || this.detail)
    })
  }

  private prepare(src: THREE.Object3D, side: Side, noise: THREE.Texture): Rig {
    const root = src.clone(true)
    const mats = new Map<string, THREE.Material>()
    const livery = LIVERY[side]
    root.traverse(o => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const old = m.material as THREE.MeshStandardMaterial
      const key = old.name + (old.name === 'latka' ? o.name : '')
      let mat = mats.get(key)
      if (!mat) {
        if (old.name === 'platno') mat = m.morphTargetInfluences ? sailMaterial(old, this.u, noise) : old
        else if (old.name === 'latka') mat = flagMaterial(old, this.u, o.name === 'vlajka' ? flag(side) : null, o.name === 'vlajka' ? null : livery.hull)
        else {
          const c = old.clone()
          if (old.name === 'trup_barva') c.color.setHex(livery.hull)
          if (old.name === 'trup_pruh') c.color.setHex(livery.band)
          if (old.name === 'zlato') { c.metalness = 0.55; c.roughness = 0.38 }
          if (old.name === 'sklo') { c.emissive.setHex(0xffb35c); c.emissiveIntensity = 0.55; c.roughness = 0.2 }
          mat = c
        }
        mats.set(key, mat)
      }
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
    this.group.add(root)
    return {
      root, yards: list(['rahna_1', 'rahna_2', 'rahna_3']),
      square: ['plachty_1', 'plachty_2', 'plachty_3'].flatMap(meshes),
      fore: [...meshes('kosatky'), ...meshes('vratiplachta')],
      furled: list(['svinute_1', 'svinute_2', 'svinute_3', 'kosatky_svinute']),
      spanker: get('vratiplachta'), spankerFurled: get('vratiplachta_svinuta'),
      flags: list(['vlajka', 'plamenec']),
    }
  }

  /** wind = místní vítr u lodi; camDist volí detailní, nebo zjednodušený model */
  update(sh: ShipState, wind: Wind, time: number, dt: number, camDist: number, sun: THREE.Vector3, sunCol: THREE.Color): void {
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
    if (rig.spanker) rig.spanker.rotation.y = boom
    if (rig.spankerFurled) rig.spankerFurled.visible = s <= 0.05
    if (rig.spanker) rig.spanker.visible = s > 0.05
    for (const f of rig.furled) f.visible = s <= 0.12
    // vlajky míří po větru (v klidu visí k zádi modelu, tedy k −X)
    for (const f of rig.flags) f.rotation.y = rel - Math.PI
  }

  dispose(): void {
    for (const r of [this.detail, this.lod]) r?.root.traverse(o => {
      const m = o as THREE.Mesh
      if (m.isMesh) (m.material as THREE.Material).dispose()
    })
  }
}
