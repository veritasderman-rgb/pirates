/**
 * Poškození lodi: díry a ohoření boků přímo v shaderu trupu, kouř od umlčených
 * děl a požár na palubě. Vše se počítá ze stavu simulace (trup, děla po bocích,
 * vzdala se); jediné, co si pohled pamatuje, je strana, z které zásahy přišly.
 */
import * as THREE from 'three'
import type { ShipState } from '../../sim/types'
import { SHIP_CLASSES } from '../../data/defs'
import { Kind, type Particles, type Spec } from './particles'
import type { Ocean } from './ocean'

/** pod touhle částí trupu začne hořet paluba */
export const FIRE_HULL = 0.25

export const hullFraction = (sh: ShipState): number =>
  Math.max(0, Math.min(1, sh.hull / (sh.hullMax ?? SHIP_CLASSES[sh.classId]?.hullPoints ?? 100)))

/**
 * Rozbití levoboku a pravoboku 0..1. Celek odpovídá ztrátě trupu, dělí se podle
 * umlčených děl a podle strany, do které hráč viděl dopadat koule.
 */
export function sideDamage(sh: ShipState, hits: { port: number; stbd: number }, out: { port: number; stbd: number }): void {
  const lost = 1 - hullFraction(sh), gp = 1 - sh.subsystems.gunsPort, gs = 1 - sh.subsystems.gunsStbd
  const a = 1 + gp * 6 + hits.port, b = 1 + gs * 6 + hits.stbd, share = a / (a + b)
  out.port = Math.min(1, lost * (0.3 + 1.4 * share) + gp * 0.22)
  out.stbd = Math.min(1, lost * (0.3 + 1.4 * (1 - share)) + gs * 0.22)
}

/** Síla požáru, ke které oheň roste nebo hasne. */
export function fireGoal(sh: ShipState): number {
  const hp = hullFraction(sh)
  return sh.surrendered || sh.boarded || hp >= FIRE_HULL ? 0 : 0.45 + 0.55 * (1 - hp / FIRE_HULL)
}

export const SEATS = 3
export interface HullUniforms { uDmg: { value: THREE.Vector4 }; uSeat: { value: THREE.Vector3[] }; uDmgNoise: { value: THREE.Texture } }
/** uDmg = levobok, pravobok, požár, čas */
export const hullUniforms = (noise: THREE.Texture): HullUniforms => ({
  uDmg: { value: new THREE.Vector4() }, uDmgNoise: { value: noise },
  uSeat: { value: Array.from({ length: SEATS }, () => new THREE.Vector3(0, -99, 0)) },
})

/**
 * Přidá materiálu trupu díry. Bok je rozdělený na buňky, každá má svůj práh:
 * s poškozením děr přibývá a rostou, žádná se nepřestěhuje. Okraj se láme po
 * prknech a pohled dovnitř má hloubku (posun podle úhlu kamery).
 */
export function damageMaterial(m: THREE.MeshStandardMaterial, u: HullUniforms, stone: boolean): void {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey()
  m.onBeforeCompile = (sh, r) => {
    before.call(m, sh, r)
    Object.assign(sh.uniforms, u)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShip, vShipN, vShipV;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vShip = position; vShipN = normal;
        vShipV = (cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz) * mat3(modelMatrix);`)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vShip, vShipN, vShipV;
        uniform vec4 uDmg; uniform vec3 uSeat[${SEATS}]; uniform sampler2D uDmgNoise;
        vec3 dmgGlow = vec3(0.0);
        float dHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        #define PLANK ${stone ? '0.95' : '0.27'}
        // vzdálenost od okraje díry (záporná = uvnitř): do otvoru trčí zašpičatělé konce prken
        float dHole(vec2 p, float r, float seed) {
          float row = floor(p.y / PLANK), fy = 1.0 - abs(fract(p.y / PLANK) - 0.5) * 2.0;
          float w = texture2D(uDmgNoise, p * 0.23 + seed).r - 0.5;
          float half_ = sqrt(max(0.0, r * r - p.y * p.y)) * (1.15 + w);
          float tooth = dHash(vec2(row, seed + step(0.0, p.x) * 7.0));
          return max(abs(p.x) - half_ + tooth * tooth * fy * r * 1.1, abs(p.y) - r * (0.92 + w * 0.5));
        }`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        float dSide = vShip.z < 0.0 ? uDmg.x : uDmg.y;
        if (dSide + uDmg.z > 0.01) {
          vec3 dN = abs(vShipN), dV = normalize(vShipV);
          bool dAcross = dN.x > dN.z;                    // záď a příď: řez napříč
          vec2 q = dAcross ? vec2(vShip.z + 91.0, vShip.y) : vec2(vShip.x + (vShip.z < 0.0 ? 40.0 : 170.0), vShip.y);
          float n = texture2D(uDmgNoise, q * ${stone ? '0.021' : '0.085'}).r, n2 = texture2D(uDmgNoise, vec2(q.x * 0.10, q.y * 0.55)).r;
          if (max(dN.x, dN.z) > 0.45 && vShip.y > 0.1 && dSide > 0.01) {
            const vec2 C = ${stone ? 'vec2(8.4, 6.6)' : 'vec2(3.7, 2.3)'};
            vec2 g = q / C; float row = floor(g.y); g.x += dHash(vec2(row, 3.0)) * 1.0;
            vec2 id = vec2(floor(g.x), row);
            float h = dHash(id), h2 = dHash(id + 17.3), h3 = dHash(id + 41.9);
            float open = smoothstep(h * 1.15 + 0.06, h * 1.15 + 0.22, dSide);
            // pár velkých průrazů, hodně malých; dlouhé jsou po směru prken
            float r = open * mix(0.13, 0.46, h2 * h2 * h2) * C.y * (0.75 + 0.45 * dSide);
            vec2 p = (fract(g) - 0.5) * C - (vec2(h2, h3) - 0.5) * C * vec2(0.42, 0.25);
            p.y += p.x * (h3 - 0.5) * 0.5;
            float wn = texture2D(uDmgNoise, q * ${stone ? '0.035' : '0.16'} + 0.37).r - 0.5;
            float e = r > 0.02 ? dHole(p, r, h * 91.0) + wn * r * 0.9 : 9.0;
            // saze a oškrábaný nátěr kolem, nad dírou výš
            float d = length(p * vec2(0.62, p.y > 0.0 ? 0.6 : 1.0)) - r;
            float soot = open * (1.0 - smoothstep(-0.1, ${stone ? '3.4' : '1.0'}, d + (n - 0.5) * ${stone ? '3.0' : '1.3'}));
            // oškrábaný a začouzený nátěr po celém boku
            float scar = smoothstep(0.66 - dSide * 0.14, 0.84 - dSide * 0.14, n2) * smoothstep(0.40, 0.66, n + dSide * 0.15);
            vec3 bare = ${stone ? 'vec3(0.34, 0.30, 0.25)' : 'mix(vec3(0.17, 0.10, 0.055), vec3(0.46, 0.29, 0.15), dHash(vec2(floor(q.y / PLANK), floor(q.x * 0.4))))'} * (0.45 + 0.9 * n2);
            diffuseColor.rgb = mix(diffuseColor.rgb, bare * 0.75, scar * 0.62 * smoothstep(0.05, 0.3, dSide));
            float char_ = 1.0 - smoothstep(0.40, 0.68, n + (1.0 - dSide) * 0.55);
            diffuseColor.rgb *= mix(1.0, 0.34, char_) * mix(1.0, 0.24, soot * 0.8);
            // utržená prkna: kolem otvoru svítí čerstvě zlomené dřevo, šířka pásu skáče po prknech
            float strip = max(0.02, r * mix(-0.35, 0.80, dHash(vec2(floor(p.y / PLANK), h * 57.0 + step(0.0, p.x)))));
            float torn = 1.0 - smoothstep(strip * 0.75, strip, e);
            if (torn > 0.0) {
              vec3 raw = bare * mix(1.15, 0.45, smoothstep(0.0, strip, e));
              raw *= 0.55 + 0.45 * smoothstep(0.0, 0.12, abs(fract(p.y / PLANK) - 0.5) * -2.0 + 1.0);   // spáry
              diffuseColor.rgb = mix(diffuseColor.rgb, raw, torn);
              if (e < 0.0) {
                float th = ${stone ? '1.6' : '0.5'}, vn = max(0.18, dAcross ? abs(dV.x) : abs(dV.z));
                vec2 pin = p - (dAcross ? dV.zy : dV.xy) / vn * th;
                float in_ = dHole(pin, r, h * 91.0) + wn * r * 0.9;
                diffuseColor.rgb = in_ < 0.0 ? vec3(0.005, 0.004, 0.0035) : bare * 0.55 * (0.25 + 0.75 * (1.0 - smoothstep(0.0, 0.5, in_)));
                dmgGlow += vec3(1.0, 0.25, 0.04) * uDmg.z * 0.22 * smoothstep(0.5, 0.75, n) * step(in_, 0.0);
              }
            }
          } else if (dN.y > 0.6) {
            // paluba: ohořelá místa
            float dk = texture2D(uDmgNoise, vShip.xz * 0.06).r;
            float all = max(uDmg.x, uDmg.y);
            diffuseColor.rgb *= mix(1.0, 0.14, 1.0 - smoothstep(0.40, 0.62, dk + (1.0 - all) * 0.42));
          }
          if (uDmg.z > 0.01) {
            float g = 0.0, ch = 0.0;
            for (int i = 0; i < ${SEATS}; i++) {
              vec3 s = vShip - uSeat[i]; float dd = dot(s, s) * ${stone ? '0.03' : '1.0'};
              g += exp(-dd * 0.06); ch = max(ch, exp(-dd * 0.35));
            }
            float fl = 0.72 + 0.28 * sin(uDmg.w * 13.0 + vShip.x) * sin(uDmg.w * 7.7);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), ch * uDmg.z);
            dmgGlow += (diffuseColor.rgb + 0.012) * vec3(2.0, 0.72, 0.16) * g * uDmg.z * fl;
            dmgGlow += vec3(1.5, 0.30, 0.03) * ch * uDmg.z * fl * smoothstep(0.50, 0.66, texture2D(uDmgNoise, vShip.xz * 0.31 + uDmg.w * 0.01).r);
          }
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += dmgGlow;')
  }
  m.customProgramCacheKey = () => `${key.length > 40 ? '' : key}|poskozeni${stone ? 'K' : ''}`
}

/** Co si pohled u jedné lodi pamatuje. */
export class Wounds {
  readonly hits = { port: 0, stbd: 0 }
  fire = 0
  private side = { port: 0, stbd: 0 }
  private worst = { port: 0, stbd: 0 }
  private hull = 1
  private flameAcc = 0; private smokeAcc = 0; private gunAcc = 0

  /** Díry se nezacelí jen proto, že se změnil poměr stran; po opravě trupu ano. */
  measure(sh: ShipState): { port: number; stbd: number } {
    const hp = hullFraction(sh)
    if (hp > this.hull + 0.02) { this.worst.port = this.worst.stbd = 0; if (hp > 0.98) this.hits.port = this.hits.stbd = 0 }
    this.hull = hp
    sideDamage(sh, this.hits, this.side)
    this.worst.port = Math.max(this.worst.port, this.side.port)
    this.worst.stbd = Math.max(this.worst.stbd, this.side.stbd)
    return this.worst
  }

  /** Oheň se rozhoří asi za 4 s a dohasíná 5 s. */
  burn(goal: number, dt: number): number {
    return this.fire += Math.max(-dt / 5, Math.min(dt / 4, goal - this.fire))
  }

  /** kolik částic za dt připadá na daný proud (celé číslo, zbytek se přenese) */
  take(what: 'flame' | 'smoke' | 'gun', rate: number, dt: number): number {
    const k = what === 'flame' ? 'flameAcc' : what === 'smoke' ? 'smokeAcc' : 'gunAcc'
    const v = this[k] + rate * dt, n = Math.min(6, Math.floor(v))
    this[k] = v - Math.floor(v)
    return n
  }
}

export interface Burning {
  group: THREE.Object3D; len: number; beam: number
  model: { guns: { port: THREE.Vector3[]; stbd: THREE.Vector3[] }; seats: THREE.Vector3[]; hurt(port: number, stbd: number, fire: number, t: number): void } | null
  wounds: Wounds
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a)

/** Kouř a plameny všech lodí; jedno společné světlo svítí z nejbližšího požáru. */
export class DamageFx {
  private s: Spec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, r0: 1, r1: 1, kind: Kind.Smoke }
  private v = new THREE.Vector3()
  private light: THREE.PointLight | null = null
  private hot = 0
  private hotD = Infinity
  private hotAt = new THREE.Vector3()

  constructor(scene: THREE.Scene, private fx: Particles, private low: boolean) {
    // na telefonu světlo nahradí jen žár v shaderu trupu
    if (!low) { this.light = new THREE.PointLight(0xff7a2a, 0, 130, 1.5); scene.add(this.light) }
  }

  private emit(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, r0: number, r1: number,
    kind: Kind, drag: number, g: number, wind: number, tint: number, alpha: number): void {
    const s = this.s
    s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz; s.life = life; s.r0 = r0; s.r1 = r1
    s.kind = kind; s.drag = drag; s.g = g; s.wind = wind; s.tint = tint; s.alpha = alpha
    this.fx.add(now, s)
  }

  /** stav lodi → trup, kouř a oheň; flood = loď jde ke dnu, hoří jen nad vodou. Běží-li čas (dt 0 = pauza). */
  update(sh: ShipState, a: Burning, now: number, dt: number, camDist: number, flood = false): void {
    const w = a.wounds, d = w.measure(sh)
    const fire = w.burn(flood ? w.fire : fireGoal(sh), dt)
    a.model?.hurt(d.port, d.stbd, fire, now)
    if (dt <= 0) return
    const far = camDist > 1400 ? 0.35 : 1, q = (this.low ? 0.5 : 1) * far
    const fort = SHIP_CLASSES[sh.classId]?.hullCode === 'FORT'
    const size = fort ? 3 : Math.max(0.75, Math.min(1.6, a.len / 40))

    if (fire > 0.02) {
      const seats = a.model?.seats, n = Math.min(SEATS, 1 + Math.floor(fire * 2.6))
      for (let i = w.take('flame', 30 * n * fire * q, dt); i > 0; i--) {
        if (!this.seat(a, seats, Math.floor(Math.random() * n))) continue
        const p = this.v, s = size * rnd(0.7, 1.5) * (0.6 + 0.5 * fire)
        this.emit(now, p.x + rnd(-1.9, 1.9) * size, p.y + 0.8 * s, p.z + rnd(-1.3, 1.3) * size, 0, rnd(2.2, 4.2) * s, 0, rnd(0.55, 1.05), 1.7 * s, 1.2 * s, Kind.Fire, 0.7, 0, 0.35, 0, 1)
        if (Math.random() < 0.22) this.emit(now, p.x, p.y + 1, p.z, rnd(-2, 2), rnd(4, 9), rnd(-2, 2), rnd(0.9, 1.9), 0.13, 0.05, Kind.Spark, 0.8, 1.5, 0.6, 0, 1)
      }
      const dying = !flood && fireGoal(sh) < fire - 0.05
      for (let i = w.take('smoke', 6.5 * n * (0.4 + fire) * q, dt); i > 0; i--) {
        if (!this.seat(a, seats, Math.floor(Math.random() * n))) continue
        const p = this.v
        this.emit(now, p.x, p.y + 2.2 * size, p.z, rnd(-0.8, 0.8), rnd(4.5, 7.5), rnd(-0.8, 0.8), rnd(8, 13), 1.2 * size, rnd(8, 13) * size, Kind.Smoke, 0.28, -0.3, 0.55, dying ? 0.35 : 1.3, dying ? 0.5 : 0.8)
      }
      if (camDist < this.hotD) { this.hotD = camDist; this.hot = fire; if (seats?.length) this.hotAt.copy(seats[0]).applyMatrix4(a.group.matrixWorld); else this.hotAt.copy(a.group.position) }
    }
    if (!flood) for (let k = 0; k < 2; k++) {
      const hp = k ? sh.subsystems.gunsStbd : sh.subsystems.gunsPort, row = k ? a.model?.guns.stbd : a.model?.guns.port
      if (hp > 0.7 || !row?.length || Math.random() > 0.5) continue
      // rozbitá děla doutnají: která to jsou, určuje loď, ne náhoda
      for (let i = w.take('gun', (1 - hp) * 5 * q * (sh.surrendered ? 0.4 : 1), dt * 2); i > 0; i--) {
        const g = Math.floor(Math.random() * row.length)
        if ((g * 0.618 + sh.id * 0.37 + k * 0.5) % 1 > 1 - hp) continue
        const p = this.v.copy(row[g]).applyMatrix4(a.group.matrixWorld)
        this.emit(now, p.x, p.y + 0.3, p.z, 0, rnd(0.8, 1.8), 0, rnd(3, 5.5), 0.4 * size, rnd(2.4, 4.2) * size, Kind.Smoke, 0.5, -0.12, 0.6, 1.05, 0.5)
      }
    }
  }

  private seat(a: Burning, seats: THREE.Vector3[] | undefined, i: number): boolean {
    if (seats?.length) this.v.copy(seats[i % seats.length])
    else this.v.set((0.2 - i * 0.22) * a.len, 4, 0)
    this.v.applyMatrix4(a.group.matrixWorld)
    return this.v.y > -0.3
  }

  /** po všech lodích: světlo požáru a jeho odlesk na vodě */
  finish(now: number, ocean: Ocean): void {
    const flick = 0.75 + 0.25 * Math.sin(now * 17) * Math.sin(now * 11.3 + 1)
    if (this.light) {
      this.light.intensity = this.hot * 380 * flick
      this.light.position.copy(this.hotAt); this.light.position.y += 6
    }
    ocean.setGlow(this.hotAt.x, this.hotAt.z, 34, this.hot * flick)
    this.hot = 0; this.hotD = Infinity
  }
}
