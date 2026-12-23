/**
 * Prostředí 3D pohledu: denní doba mise, obloha s mraky, slunce a společné
 * šumové textury. Barvy oblohy čte i voda (odraz), proto je GLSL sdílené.
 */
import * as THREE from 'three'

/** Světlo mise. Azimut je směr, ODKUD slunce svítí (stupně, sim: 0 = východ, 90 = sever). */
export interface Light {
  az: number; el: number
  horizon: number; zenith: number; sun: number
  sunPower: number; ambient: number; exposure: number
}

/** běžný den: slunce z boku výchozí kamery, ať odlesk nepřekrývá bojiště */
const DEN: Light = { az: 218, el: 44, horizon: 0xb9d3dc, zenith: 0x3f7fb5, sun: 0xfff1d8, sunPower: 3.0, ambient: 0.75, exposure: 0.95 }
/** pozdní odpoledne: nízké teplé slunce, které prosvítá plachtami */
const PODVECER: Light = { az: 158, el: 21, horizon: 0xe2bf93, zenith: 0x4a7198, sun: 0xffcf94, sunPower: 3.5, ambient: 0.62, exposure: 0.98 }

/** Každá mise má mít vlastní světlo; zatím je naladěná mise 3 (vzorek ke schválení). */
const LIGHTS: Record<string, Light> = { mission03: PODVECER }
export const lightFor = (scenarioId: string): Light => LIGHTS[scenarioId] ?? DEN

export const sunVector = (l: Light): THREE.Vector3 => {
  const a = THREE.MathUtils.degToRad(l.az), e = THREE.MathUtils.degToRad(l.el)
  return new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), -Math.sin(a) * Math.cos(e))
}

/** Uniformy oblohy — tytéž objekty drží kopule i voda, mění se na jednom místě. */
export interface SkyUniforms {
  uHorizon: { value: THREE.Color }; uZenith: { value: THREE.Color }
  uSunCol: { value: THREE.Color }; uSunDir: { value: THREE.Vector3 }
  uStorm: { value: number }
  [k: string]: THREE.IUniform
}

export const SKY_GLSL = /* glsl */`
uniform vec3 uHorizon, uZenith, uSunCol, uSunDir;
uniform float uStorm;
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-h * 3.2));
  float s = max(dot(d, uSunDir), 0.0);
  float clear = 1.0 - uStorm;
  c += uSunCol * (pow(s, 6.0) * 0.10 + pow(s, 48.0) * 0.30) * clear;
  return c;
}`

/** Dlaždicový šum: R = kopce, G/B = normála, A = pěnové buňky. */
export function makeNoise(size = 256): THREE.DataTexture {
  const h = new Float32Array(size * size), f = new Float32Array(size * size)
  let seed = 7
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const octave = (out: Float32Array, cells: number, amp: number, ridged: boolean): void => {
    const g = new Float32Array(cells * cells)
    for (let i = 0; i < g.length; i++) g[i] = rnd()
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size * cells, v = y / size * cells
      const i = Math.floor(u), j = Math.floor(v)
      let a = u - i, b = v - j
      a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b)
      const at = (p: number, q: number): number => g[(q % cells) * cells + (p % cells)]
      const n = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
      out[y * size + x] += amp * (ridged ? 1 - Math.abs(n * 2 - 1) : n)
    }
  }
  for (let o = 0, c = 8, a = 0.5; o < 5; o++, c *= 2, a *= 0.5) octave(h, c, a, false)
  for (let o = 0, c = 8, a = 0.5; o < 5; o++, c *= 2, a *= 0.55) octave(f, c, a, true)
  let fMin = Infinity, fMax = -Infinity
  for (const v of f) { fMin = Math.min(fMin, v); fMax = Math.max(fMax, v) }
  const d = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (p: number, q: number): number => h[((q + size) % size) * size + ((p + size) % size)]
    const i = y * size + x
    d[i * 4] = Math.min(255, at(x, y) * 255)
    d[i * 4 + 1] = Math.max(0, Math.min(255, 127.5 + (at(x - 1, y) - at(x + 1, y)) * 900))
    d[i * 4 + 2] = Math.max(0, Math.min(255, 127.5 + (at(x, y - 1) - at(x, y + 1)) * 900))
    d[i * 4 + 3] = (f[i] - fMin) / (fMax - fMin) * 255
  }
  const t = new THREE.DataTexture(d, size, size)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

export class Sky {
  readonly uniforms: SkyUniforms
  readonly mesh: THREE.Mesh
  readonly fog = new THREE.Color()
  private base: Light
  private cTmp = new THREE.Color()

  constructor(noise: THREE.Texture, light: Light) {
    this.base = light
    this.uniforms = {
      uHorizon: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() },
      uSunCol: { value: new THREE.Color() }, uSunDir: { value: sunVector(light) },
      uStorm: { value: 0 }, uNoise: { value: noise }, uTime: { value: 0 },
    }
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(8000, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.uniforms,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        ${SKY_GLSL}
        uniform sampler2D uNoise; uniform float uTime;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColor(d);
          float s = max(dot(d, uSunDir), 0.0);
          c += uSunCol * smoothstep(0.99965, 0.99985, s) * 12.0 * (1.0 - uStorm);
          if (d.y > 0.0) {
            vec2 p = d.xz / (d.y + 0.12) * 0.10;
            float n = texture2D(uNoise, p + uTime * 0.0006).r * 0.62 + texture2D(uNoise, p * 2.7 - uTime * 0.0004).r * 0.28
              + texture2D(uNoise, p * 7.1).r * 0.10;
            float cover = mix(0.53, 0.36, uStorm);
            float a = smoothstep(cover, cover + 0.16, n) * smoothstep(0.0, 0.12, d.y);
            float thick = smoothstep(cover + 0.02, cover + 0.30, n);
            vec3 lit = mix(uHorizon * 1.15 + uSunCol * 0.22, uZenith * 0.42 + uHorizon * 0.22, thick * 0.75);
            lit += uSunCol * pow(s, 10.0) * 0.5 * (1.0 - thick);
            c = mix(c, lit * mix(1.0, 0.62, uStorm), a * 0.88);
          }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }))
    this.mesh.frustumCulled = false
    // až po moři a lodích: kreslí se jen tam, kde ji nic nezakrývá
    this.mesh.renderOrder = 4
    this.setStorm(0)
  }

  /** 0 = klid, 1 = bouřka: obloha šedne, slunce slábne. */
  setStorm(s: number): void {
    const u = this.uniforms
    u.uStorm.value = s
    u.uHorizon.value.setHex(this.base.horizon).lerp(this.cTmp.setHex(0x66757c), s * 0.85)
    u.uZenith.value.setHex(this.base.zenith).lerp(this.cTmp.setHex(0x303d47), s * 0.85)
    u.uSunCol.value.setHex(this.base.sun)
    this.fog.copy(u.uHorizon.value)
  }

  update(time: number, cam: THREE.Vector3): void {
    this.uniforms.uTime.value = time
    this.mesh.position.set(cam.x, 0, cam.z)
  }
}
