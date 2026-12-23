/**
 * Moře: vlny (Gerstner) hnané větrem, odraz oblohy, odlesky slunce, pěna na
 * hřebenech, světlejší voda nad mělčinou, brázdy lodí a taktická kresba přímo
 * na hladině (dostřel, palebné úhly boků, návětří cíle). Stejnou výšku vln umí
 * spočítat i JS, takže se na nich lodě houpou doopravdy.
 */
import * as THREE from 'three'
import type { Island, ShipState } from '../../sim/types'
import { SKY_GLSL, type SkyUniforms } from './env'

/** [délka vlny m, výška při referenčním větru m, odklon od větru rad] */
const WAVES: readonly (readonly [number, number, number])[] = [
  [118, 0.80, 0.12], [74, 0.56, -0.34], [47, 0.38, 0.52], [29, 0.23, -0.75], [18, 0.115, 0.95], [11, 0.07, -0.2],
]
const N = WAVES.length

const WAVE_GLSL = /* glsl */`
uniform vec4 uWave[${N}];   // směr x, směr z, k, výška
uniform float uTime, uSwell;
vec3 waveOffset(vec2 p, float far) {
  vec3 o = vec3(0.0);
  for (int i = 0; i < ${N}; i++) {
    vec4 w = uWave[i];
    float a = w.w * uSwell * (1.0 - smoothstep(0.35, 1.0, far * w.z));
    float ph = w.z * dot(w.xy, p) - sqrt(9.81 * w.z) * uTime;
    o.y += a * sin(ph);
    o.xz += w.xy * a * 0.85 * cos(ph);
  }
  return o;
}`

const FOAM_SIZE = 1024
const TRAIL = 56

interface Trail { pts: { x: number; z: number; dx: number; dz: number; t: number; v: number }[]; len: number; beam: number }

export interface Tactics {
  own: { x: number; z: number; r: number; range: number; heading: number; port: number; stbd: number } | null
  target: { x: number; z: number; r: number; range: number } | null
  windDir: number
}

export class Ocean {
  readonly mesh: THREE.Mesh
  private u: Record<string, THREE.IUniform>
  private dirs: { x: number; z: number; k: number; a: number; w: number }[] = []
  private swell = 1
  /** 1 = volné moře, u břehu a nad útesem méně; stejný vzorec má vertex shader */
  private calm: (x: number, z: number) => number
  private time = 0

  // brázdy a kruhy po dopadech se kreslí shora do textury, kterou voda čte jako pěnu
  private foamRT: THREE.WebGLRenderTarget
  private foamScene = new THREE.Scene()
  private foamCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1000)
  private trails = new Map<number, Trail>()
  private wakeGeo = new THREE.BufferGeometry()
  private wakePos: Float32Array
  private wakeDat: Float32Array
  private rings: { x: number; z: number; t: number; r: number; fill: number }[] = []
  private ringGeo = new THREE.BufferGeometry()
  private static MAX_SHIPS = 16
  private static MAX_RINGS = 96

  constructor(sky: SkyUniforms, noise: THREE.Texture, islands: Island[], baseWind: number, detail: 'high' | 'low') {
    for (const [len, a, off] of WAVES) {
      const k = (Math.PI * 2) / len, d = baseWind + off
      this.dirs.push({ x: Math.cos(d), z: -Math.sin(d), k, a, w: Math.sqrt(9.81 * k) })
    }
    const foamPx = detail === 'high' ? FOAM_SIZE : FOAM_SIZE / 2
    this.foamRT = new THREE.WebGLRenderTarget(foamPx, foamPx, { depthBuffer: false })
    const shallow = shallowMap(islands)
    this.calm = shallow.calm
    this.u = THREE.UniformsUtils.merge([THREE.UniformsLib.lights, {
      uTime: { value: 0 }, uSwell: { value: 1 }, uGust: { value: 0.5 },
      uWave: { value: this.dirs.map(d => new THREE.Vector4(d.x, d.z, d.k, d.a)) },
      uFoamBox: { value: new THREE.Vector3(0, 0, 600) },
      uShallowBox: { value: shallow.box },
      uFogCol: { value: new THREE.Color() }, uFogFar: { value: 6500 },
      uWindXZ: { value: new THREE.Vector2(1, 0) },
      uOwn: { value: new THREE.Vector4() }, uOwnDir: { value: new THREE.Vector4() },
      uTgt: { value: new THREE.Vector4() }, uGlow: { value: new THREE.Vector4() },
    }])
    // sdílené objekty až po merge (merge uniformy klonuje)
    this.u.uNoise = { value: noise }
    this.u.uFoam = { value: this.foamRT.texture }
    this.u.uShallow = { value: shallow.tex }
    Object.assign(this.u, { uHorizon: sky.uHorizon, uZenith: sky.uZenith, uSunCol: sky.uSunCol, uSunDir: sky.uSunDir, uStorm: sky.uStorm, uNight: sky.uNight })

    this.mesh = new THREE.Mesh(polarGrid(detail === 'high' ? 170 : 96, detail === 'high' ? 200 : 112), new THREE.ShaderMaterial({
      uniforms: this.u, lights: true, defines: detail === 'low' ? { LOW: 1 } : {},
      vertexShader: /* glsl */`
        #include <common>
        #include <shadowmap_pars_vertex>
        ${WAVE_GLSL}
        uniform sampler2D uShallow; uniform vec4 uShallowBox;
        varying vec2 vP; varying vec3 vW;
        #ifdef LOW
        varying vec4 vSl;                                // sklon vln, zpěnění hřebene, výška
        #endif
        void main() {
          vec2 p = position.xz + modelMatrix[3].xz;
          float far = length(position.xz) * 0.034;         // rozteč mřížky roste od středu
          vec3 o = waveOffset(p, far);
          // nad mělčinou se vlny srazí, jinak by v bouřce prorážely pláž
          vec2 su = (p - uShallowBox.xy) / uShallowBox.zw;
          float calm = 1.0 - 0.88 * smoothstep(0.30, 0.95, texture2D(uShallow, su).r * step(abs(su.x - 0.5), 0.5) * step(abs(su.y - 0.5), 0.5));
          o *= calm;
          vP = p;
          vec4 worldPosition = vec4(p.x + o.x, o.y, p.y + o.z, 1.0);
          vW = worldPosition.xyz;
          #ifdef LOW
          // telefon: vlny se počítají ve vrcholech, ne v každém bodě obrazu
          float cd = distance(cameraPosition, worldPosition.xyz);
          vSl = vec4(0.0);
          for (int i = 0; i < 5; i++) {
            vec4 w = uWave[i]; float a = w.w * uSwell, ph = w.z * dot(w.xy, p) - sqrt(9.81 * w.z) * uTime;
            float fade = (1.0 - smoothstep(0.004, 0.02, w.z * cd * 0.00035)) * (1.0 - smoothstep(0.35, 1.0, far * w.z));
            vSl.xy += w.xy * (w.z * a * cos(ph)) * fade;
            vSl.z += w.z * a * sin(ph) * fade; vSl.w += a * sin(ph);
          }
          #endif
          vec3 transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          #include <shadowmap_vertex>
          gl_Position = projectionMatrix * viewMatrix * worldPosition;
        }`,
      fragmentShader: /* glsl */`
        #include <common>
        #include <packing>
        #include <lights_pars_begin>
        #include <shadowmap_pars_fragment>
        #include <shadowmask_pars_fragment>
        ${SKY_GLSL}
        uniform vec4 uWave[${N}];
        uniform float uTime, uSwell, uGust, uFogFar;
        uniform sampler2D uNoise, uFoam, uShallow;
        uniform vec3 uFoamBox, uFogCol; uniform vec4 uShallowBox;
        uniform vec2 uWindXZ; uniform vec4 uOwn, uOwnDir, uTgt, uGlow;
        varying vec2 vP; varying vec3 vW;
        #ifdef LOW
        varying vec4 vSl;
        #endif

        float line(float d, float w) { float f = fwidth(d); return 1.0 - smoothstep(w, w + f * 1.1 + 0.03, abs(d)); }

        void main() {
          vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
          // normála vln + drobné čeření; v dálce se čeření ztrácí do drsnosti
          #ifdef LOW
          vec2 slope = vSl.xy; float jac = vSl.z, h = vSl.w;
          #else
          vec2 slope = vec2(0.0); float jac = 0.0, h = 0.0;
          for (int i = 0; i < ${N}; i++) {
            vec4 w = uWave[i]; float a = w.w * uSwell;
            float ph = w.z * dot(w.xy, vP) - sqrt(9.81 * w.z) * uTime;
            float fade = 1.0 - smoothstep(0.004, 0.02, w.z * dist * 0.00035);
            slope += w.xy * (w.z * a * cos(ph)) * fade;
            jac += w.z * a * sin(ph) * fade; h += a * sin(ph);
          }
          #endif
          vec2 wd = uWindXZ;
          vec4 n1 = texture2D(uNoise, vP * 0.021 - wd * uTime * 0.030);
          vec4 n2 = texture2D(uNoise, vP.yx * 0.063 + vec2(wd.y, -wd.x) * uTime * 0.022 - wd.yx * uTime * 0.05);
          vec4 n3 = texture2D(uNoise, vP * 0.0061 - wd * uTime * 0.008);
          float micro = mix(0.14, 0.46, uGust) * (1.0 / (1.0 + dist * 0.0022));
          slope += ((n1.gb - 0.5) + (n2.gb - 0.5) * 0.8) * micro * 1.6 + (n3.gb - 0.5) * micro * 0.7;
          vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

          // mělčina: 0 hluboko, 1 těsně pod hladinou
          vec2 su = (vP - uShallowBox.xy) / uShallowBox.zw;
          float inside = step(0.0, su.x) * step(su.x, 1.0) * step(0.0, su.y) * step(su.y, 1.0);
          vec2 sh2 = texture2D(uShallow, vec2(su.x, su.y)).rg * inside;
          float sh = clamp(sh2.r + (n3.r - 0.5) * 0.35 * step(0.02, sh2.r), 0.0, 1.0);

          float shadow = getShadowMask();
          float sun = 1.0 - uStorm * 0.92;
          float light = (0.42 + 0.58 * sun * mix(0.35, 1.0, shadow)) * (1.0 - uNight * 0.62);
          vec3 deep = mix(vec3(0.004, 0.040, 0.062), vec3(0.016, 0.040, 0.050), uStorm);
          vec3 body = deep + vec3(0.004, 0.062, 0.060) * mix(clamp(h * 0.5 / max(uSwell, 0.2) + 0.45, 0.0, 1.2), 0.5, smoothstep(150.0, 900.0, dist) * 0.8);
          vec3 sand = mix(vec3(0.030, 0.270, 0.270), vec3(0.260, 0.400, 0.290), sh * sh);
          body = mix(body, sand, smoothstep(0.02, 0.85, sh) * 0.92);
          // slunce prosvítající hřebenem vlny
          float back = pow(max(dot(-V, normalize(uSunDir + vec3(0.0, 0.35, 0.0))), 0.0), 3.0);
          body += uSunCol * vec3(0.02, 0.17, 0.13) * back * clamp(h * 0.7, 0.0, 1.0) * sun;
          body *= light;

          float ndv = max(dot(N, V), 0.02);
          float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
          vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.02;
          vec3 col = mix(body, skyColor(normalize(R)) * mix(0.72, 1.0, shadow), clamp(F, 0.0, 0.92));
          vec3 H = normalize(uSunDir + V);
          float gloss = mix(420.0, 90.0, clamp(dist / 1800.0, 0.0, 1.0));
          col += uSunCol * pow(max(dot(N, H), 0.0), gloss) * mix(5.5, 1.6, smoothstep(250.0, 900.0, dist)) * sun * shadow;

          // pěna: hřebeny ve větru, brázdy, příboj na mělčině, větrné pruhy
          float cells = n1.a * 0.55 + n2.a * 0.45;
          float crest = smoothstep(0.10, 0.26, jac + (n3.r - 0.5) * 0.16) * smoothstep(0.3, 0.95, uGust);
          vec2 fu = vec2((vP.x - uFoamBox.x) / uFoamBox.z + 0.5, 0.5 - (vP.y - uFoamBox.y) / uFoamBox.z);
          vec2 edge = smoothstep(vec2(0.0), vec2(0.04), fu) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - fu);
          float wake = texture2D(uFoam, fu).r * edge.x * edge.y;
          float surf = sh2.g * (0.55 + 0.45 * sin(uTime * 0.9 + n3.r * 14.0));
          float amount = clamp(max(max(crest * 0.62, wake), surf), 0.0, 1.0);
          float foam = smoothstep(1.0 - amount, 1.32 - amount * 0.75, cells + amount * 0.18) * step(0.02, amount);
          #ifndef LOW
          vec2 al = vec2(dot(vP, wd), dot(vP, vec2(-wd.y, wd.x)));
          float streak = texture2D(uNoise, vec2(al.x * 0.0028 - uTime * 0.012, al.y * 0.026)).a;
          foam = max(foam, smoothstep(0.70, 1.0, streak) * smoothstep(0.52, 0.80, cells) * smoothstep(0.46, 0.66, n3.r) * uGust * uGust * 0.55 / (1.0 + dist * 0.003));
          #endif
          col = mix(col, (vec3(0.80, 0.87, 0.88) * light + uSunCol * 0.06) * mix(1.0, 0.75, uStorm), foam * 0.86);

          // požár na palubě se leskne na vodě
          if (uGlow.w > 0.01) {
            vec2 d = vP - uGlow.xy; float g = uGlow.w * exp(-dot(d, d) / (uGlow.z * uGlow.z));
            col += vec3(1.0, 0.32, 0.06) * g * (0.02 + 0.22 * foam + 0.18 * smoothstep(0.50, 0.85, cells));
          }

          // taktika na hladině
          if (uOwn.w > 0.0) {
            vec2 d = vP - uOwn.xy; float r = length(d);
            if (r < uOwn.w * 1.03) {
            float ang = atan(-d.y, d.x) - uOwnDir.x;
            ang = atan(sin(ang), cos(ang));                 // 0 = příď, + = levobok
            float side = step(0.0, ang);
            float off = abs(abs(ang) - 1.5708);             // odklon od boku
            float ready = mix(uOwnDir.z, uOwnDir.y, side);
            float inArc = (1.0 - smoothstep(1.085, 1.1, off)) * step(uOwn.z * 1.3, r) * step(r, uOwn.w);
            vec3 cReady = mix(vec3(0.55, 0.42, 0.16), vec3(0.28, 0.80, 0.86), ready);
            float rim = pow(clamp(r / uOwn.w, 0.0, 1.0), 6.0);
            col += cReady * inArc * (0.012 + rim * mix(0.03, 0.09, ready));
            float ray = line((off - 1.1) * r, 0.18) * step(uOwn.z * 1.6, r) * step(r, uOwn.w) * step(0.42, fract(r * 0.02));
            float circ = line(r - uOwn.w, 0.5);
            col = mix(col, cReady, clamp(ray * 0.22 + circ * mix(0.12, 0.42, 1.0 - smoothstep(1.085, 1.1, off)), 0.0, 0.8));
            col = mix(col, vec3(0.35, 0.85, 0.92), line(r - uOwn.z * 1.45, 0.08) * 0.34);
            }
          }
          if (uTgt.z > 0.0) {
            vec2 d = vP - uTgt.xy; float r = length(d);
            col = mix(col, vec3(0.90, 0.24, 0.10), line(r - uTgt.z * 1.45, 0.14) * 0.62);
            if (uTgt.w > 0.0) {
              col = mix(col, vec3(0.80, 0.22, 0.10), line(r - uTgt.w, 0.5) * 0.28);
              // odkud je vůči cíli výhoda větru: šipky na návětrné straně, letí po větru k cíli
              vec2 g = vec2(dot(d, wd), dot(d, vec2(-wd.y, wd.x)));
              float up = dot(-normalize(d), wd);
              float band = smoothstep(uTgt.w * 0.20, uTgt.w * 0.30, r) * (1.0 - smoothstep(uTgt.w * 0.60, uTgt.w * 0.78, r)) * smoothstep(0.80, 0.90, up);
              float lane = abs(fract(g.y / 46.0) - 0.5) * 46.0;
              float chev = fract((g.x + lane * 0.8) / 58.0 - uTime * 0.22);
              float wpx = fwidth(g.x) / 58.0;
              float mark = smoothstep(0.0, wpx + 0.01, chev) * (1.0 - smoothstep(0.075, 0.085 + wpx, chev)) * (1.0 - smoothstep(14.0, 15.5, lane));
              col = mix(col, vec3(0.92, 0.66, 0.22), band * mark * 0.55);
            }
          }

          // opar leží u hladiny: pohled shora skrz něj nejde, jen pohled do dálky
          float fog = 1.0 - exp(-pow(max(0.0, dist - cameraPosition.y) / uFogFar, 2.0) * 2.2);
          col = mix(col, uFogCol, fog);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.receiveShadow = true

    // brázdy: pás na loď
    const quads = Ocean.MAX_SHIPS * (TRAIL - 1)
    this.wakePos = new Float32Array(Ocean.MAX_SHIPS * TRAIL * 2 * 3)
    this.wakeDat = new Float32Array(Ocean.MAX_SHIPS * TRAIL * 2 * 3)
    const idx = new Uint16Array(quads * 6)
    for (let s = 0, q = 0; s < Ocean.MAX_SHIPS; s++) for (let i = 0; i < TRAIL - 1; i++, q++) {
      const a = (s * TRAIL + i) * 2
      idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], q * 6)
    }
    this.wakeGeo.setIndex(new THREE.BufferAttribute(idx, 1))
    this.wakeGeo.setAttribute('position', new THREE.BufferAttribute(this.wakePos, 3).setUsage(THREE.DynamicDrawUsage))
    this.wakeGeo.setAttribute('aDat', new THREE.BufferAttribute(this.wakeDat, 3).setUsage(THREE.DynamicDrawUsage))
    const wake = new THREE.Mesh(this.wakeGeo, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: 'attribute vec3 aDat; varying vec3 vD; void main(){ vD=aDat; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0); }',
      // x napříč −1..1, y stáří 0..1 (záporné = podél trupu), z síla podle rychlosti
      fragmentShader: /* glsl */`varying vec3 vD;
        void main() {
          float a = abs(vD.x), age = max(vD.y, 0.0);
          // vlnky do V: úzké u zádi, slábnou rychleji než zpěněný střed
          float arms = smoothstep(0.70, 0.93, a) * (1.0 - smoothstep(0.94, 1.0, a)) * pow(1.0 - age, 3.0) * 0.62;
          float core = pow(1.0 - smoothstep(0.0, 0.80 - age * 0.30, a), 0.8) * pow(1.0 - age, 1.5) * step(0.0, vD.y);
          float hull = smoothstep(0.55, 0.85, a) * (1.0 - smoothstep(0.86, 1.0, a)) * step(vD.y, 0.0);
          gl_FragColor = vec4(max(max(arms, core * 0.70), hull * 0.66) * vD.z, 0.0, 0.0, 1.0);
        }`,
    }))
    wake.frustumCulled = false
    this.foamScene.add(wake)

    const rp = new Float32Array(Ocean.MAX_RINGS * 3), rd = new Float32Array(Ocean.MAX_RINGS * 2)
    this.ringGeo.setAttribute('position', new THREE.BufferAttribute(rp, 3).setUsage(THREE.DynamicDrawUsage))
    this.ringGeo.setAttribute('aR', new THREE.BufferAttribute(rd, 2).setUsage(THREE.DynamicDrawUsage))
    const ringPts = new THREE.Points(this.ringGeo, new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uPx: { value: 1 } },
      vertexShader: 'attribute vec2 aR; uniform float uPx; varying float vA; void main(){ vA=aR.y; gl_PointSize=aR.x*2.0*uPx; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0); }',
      fragmentShader: `varying float vA; void main(){ float r=length(gl_PointCoord-0.5)*2.0;
        if (vA > 1.5) { float a=vA-2.0; gl_FragColor=vec4((1.0-smoothstep(0.0,1.0,r))*0.85*(1.0-a)*smoothstep(0.0,0.12,a),0.0,0.0,1.0); return; }
        float k=smoothstep(0.55,0.8,r)*(1.0-smoothstep(0.85,1.0,r))+(1.0-smoothstep(0.0,0.6,r))*0.8*(1.0-vA);
        gl_FragColor=vec4(k*(1.0-vA),0.0,0.0,1.0); }`,
    }))
    ringPts.frustumCulled = false
    ringPts.name = 'rings'
    this.foamScene.add(ringPts)
    this.foamCam.up.set(0, 0, -1)
  }

  /** síla větru m/s → výška vln a zpěnění */
  setWind(speed: number, dir: number, snap: boolean): void {
    const want = Math.min(2.5, 0.25 + Math.pow(speed / 8, 1.25) * 0.85)
    this.swell += (want - this.swell) * (snap ? 1 : 0.004)
    this.u.uSwell.value = this.swell
    const g = Math.min(1, Math.max(0, (speed - 3) / 10))
    this.u.uGust.value += (g - (this.u.uGust.value as number)) * (snap ? 1 : 0.01)
    ;(this.u.uWindXZ.value as THREE.Vector2).set(Math.cos(dir), -Math.sin(dir))
  }

  /** výška hladiny v bodě (three souřadnice) */
  height(x: number, z: number): number {
    let y = 0
    for (const d of this.dirs) y += d.a * this.swell * Math.sin(d.k * (d.x * x + d.z * z) - d.w * this.time)
    return y * this.calm(x, z)
  }

  /** kruh po dopadu; fill = plná zpěněná skvrna (loď jdoucí ke dnu) */
  ring(x: number, z: number, r: number, fill = false): void {
    this.rings.push({ x, z, r, t: this.time, fill: fill ? 2 : 0 })
    if (this.rings.length > Ocean.MAX_RINGS) this.rings.shift()
  }

  /** přidá bod brázdy (x/z = střed lodi, dx/dz = směr přídě, v = rychlost) */
  trail(id: number, x: number, z: number, dx: number, dz: number, v: number, len: number, beam: number): void {
    let t = this.trails.get(id)
    if (!t) { t = { pts: [], len, beam }; this.trails.set(id, t) }
    t.len = len; t.beam = beam
    const last = t.pts[t.pts.length - 1]
    if (last && Math.hypot(last.x - x, last.z - z) > 400) t.pts.length = 0
    if (!last || Math.hypot(last.x - x, last.z - z) > 5 || this.time - last.t > 1.2) {
      t.pts.push({ x, z, dx, dz, t: this.time, v })
      if (t.pts.length > TRAIL - 6) t.pts.shift()
    }
  }
  dropTrail(id: number): void { this.trails.delete(id) }

  /** odlesk požáru: střed, dosah (m), síla 0..1 */
  setGlow(x: number, z: number, r: number, power: number): void { (this.u.uGlow.value as THREE.Vector4).set(x, z, r, power) }

  setTactics(t: Tactics): void {
    const o = this.u.uOwn.value as THREE.Vector4, od = this.u.uOwnDir.value as THREE.Vector4, g = this.u.uTgt.value as THREE.Vector4
    if (t.own) { o.set(t.own.x, t.own.z, t.own.r, t.own.range); od.set(t.own.heading, t.own.port, t.own.stbd, 0) } else o.set(0, 0, 0, 0)
    if (t.target) g.set(t.target.x, t.target.z, t.target.r, t.target.range); else g.set(0, 0, 0, 0)
  }

  update(renderer: THREE.WebGLRenderer, time: number, center: THREE.Vector3, camDist: number, fog: THREE.Color,
    fogFar: number, live: Map<number, { x: number; z: number; dx: number; dz: number; v: number }>): void {
    this.time = time
    this.u.uTime.value = time
    this.mesh.position.set(center.x, 0, center.z)
    ;(this.u.uFogCol.value as THREE.Color).copy(fog)
    this.u.uFogFar.value = fogFar

    // --- pěnová textura shora ---
    const size = Math.max(320, Math.min(1500, camDist * 3.2))
    ;(this.u.uFoamBox.value as THREE.Vector3).set(center.x, center.z, size)
    const c = this.foamCam
    c.left = -size / 2; c.right = size / 2; c.top = size / 2; c.bottom = -size / 2
    c.position.set(center.x, 500, center.z)
    c.lookAt(center.x, 0, center.z)
    c.updateProjectionMatrix()
    this.wakePos.fill(0); this.wakeDat.fill(0)
    let s = 0
    for (const [id, tr] of this.trails) {
      if (s >= Ocean.MAX_SHIPS) break
      const now = live.get(id)
      if (!now) continue
      const put = (i: number, x: number, z: number, dx: number, dz: number, half: number, age: number, k: number): void => {
        const a = (s * TRAIL + i) * 6
        this.wakePos.set([x - dz * half, 0, z + dx * half, x + dz * half, 0, z - dx * half], a)
        this.wakeDat.set([-1, age, k, 1, age, k], a)
      }
      const k0 = Math.min(1, now.v / 7)
      const L = tr.len, B = tr.beam
      // podél trupu: od přídě k zádi
      const hull: [number, number][] = [[0.52, 0.12], [0.40, 0.42], [0.15, 0.62], [-0.25, 0.64], [-0.47, 0.60]]
      hull.forEach(([f, w], i) => put(i, now.x + now.dx * L * f, now.z + now.dz * L * f, now.dx, now.dz, B * w, i === 4 ? 0 : -1, 0.25 + k0 * 0.75))
      let i = hull.length
      for (let j = tr.pts.length - 1; j >= 0 && i < TRAIL; j--) {
        const p = tr.pts[j], age = time - p.t
        const sx = p.x - p.dx * L * 0.47, sz = p.z - p.dz * L * 0.47
        // body, které loď ještě nepřeplula zádí, se přeskočí
        if ((sx - now.x) * now.dx + (sz - now.z) * now.dz > -L * 0.47) continue
        const a01 = Math.min(1, age / 26)
        put(i++, sx, sz, p.dx, p.dz, B * 0.6 + age * (0.55 + p.v * 0.09), a01, Math.min(1, p.v / 7))
      }
      // zbytek pásu srazit do posledního bodu, ať nic netrčí do počátku
      for (; i < TRAIL; i++) {
        const a = (s * TRAIL + i) * 6, b = (s * TRAIL + i - 1) * 6
        this.wakePos.copyWithin(a, b, b + 6)
        this.wakeDat.set([-1, 1, 0, 1, 1, 0], a)
      }
      s++
    }
    this.wakeGeo.setDrawRange(0, s * (TRAIL - 1) * 6)
    this.wakeGeo.attributes.position.needsUpdate = true
    this.wakeGeo.attributes.aDat.needsUpdate = true

    this.rings = this.rings.filter(r => time - r.t < 5)
    const rp = this.ringGeo.attributes.position as THREE.BufferAttribute, rd = this.ringGeo.attributes.aR as THREE.BufferAttribute
    this.rings.forEach((r, i) => {
      const a = (time - r.t) / 5
      rp.setXYZ(i, r.x, 0, r.z); rd.setXY(i, r.r * (0.4 + Math.sqrt(a) * 1.5), a + r.fill)
    })
    rp.needsUpdate = true; rd.needsUpdate = true
    this.ringGeo.setDrawRange(0, this.rings.length)
    const pts = this.foamScene.getObjectByName('rings') as THREE.Points
    ;(pts.material as THREE.ShaderMaterial).uniforms.uPx.value = this.foamRT.width / size

    const old = renderer.getRenderTarget(), oldA = renderer.getClearAlpha(), oldC = new THREE.Color()
    renderer.getClearColor(oldC)
    const sm = renderer.shadowMap.autoUpdate
    renderer.shadowMap.autoUpdate = false
    renderer.setRenderTarget(this.foamRT)
    renderer.setClearColor(0x000000, 1)
    renderer.clear()
    renderer.render(this.foamScene, this.foamCam)
    renderer.setRenderTarget(old)
    renderer.setClearColor(oldC, oldA)
    renderer.shadowMap.autoUpdate = sm
  }
}

/** Kruhová síť hustá uprostřed a řídká k obzoru. */
function polarGrid(rings: number, segs: number): THREE.BufferGeometry {
  const pos: number[] = [0, 0, 0], idx: number[] = []
  const g = Math.pow(8000 / 2, 1 / (rings - 1))
  for (let r = 0; r < rings; r++) {
    // zpočátku rovnoměrně po 1,6 m, dál geometrickou řadou
    const rad = Math.max(2 * Math.pow(g, r), (r + 1) * 1.6)
    for (let s = 0; s < segs; s++) {
      const a = ((s + (r % 2) * 0.5) / segs) * Math.PI * 2
      pos.push(Math.cos(a) * rad, 0, Math.sin(a) * rad)
    }
  }
  const at = (r: number, s: number): number => 1 + r * segs + (s % segs)
  for (let s = 0; s < segs; s++) idx.push(0, at(0, s + 1), at(0, s))
  for (let r = 0; r < rings - 1; r++) for (let s = 0; s < segs; s++) {
    const o = r % 2
    if (o === 0) idx.push(at(r, s), at(r, s + 1), at(r + 1, s), at(r, s + 1), at(r + 1, s + 1), at(r + 1, s))
    else idx.push(at(r, s), at(r + 1, s + 1), at(r + 1, s), at(r, s), at(r, s + 1), at(r + 1, s + 1))
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(idx)
  return geo
}

/** Mapa mělčin: R = jak mělko, G = příbojová pěna u břehu a na hraně útesu. */
function shallowMap(islands: Island[]): { tex: THREE.Texture; box: THREE.Vector4; calm: (x: number, z: number) => number } {
  const M = 420, S = 1024
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (const i of islands) for (const p of i.poly) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, -p.y); z1 = Math.max(z1, -p.y)
  }
  if (!islands.length) { x0 = z0 = 0; x1 = z1 = 1 }
  x0 -= M; z0 -= M; x1 += M; z1 += M
  const c = document.createElement('canvas'); c.width = c.height = S
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S)
  const sx = S / (x1 - x0), sz = S / (z1 - z0)
  ctx.setTransform(sx, 0, 0, sz, -x0 * sx, -z0 * sz)
  ctx.lineJoin = 'round'
  ctx.globalCompositeOperation = 'lighten'
  for (const isl of islands) {
    const reef = isl.kind === 'reef'
    const path = new Path2D()
    isl.poly.forEach((p, i) => i ? path.lineTo(p.x, -p.y) : path.moveTo(p.x, -p.y))
    path.closePath()
    const width = reef ? 130 : 240, top = reef ? 0.62 : 1
    for (let i = 0; i <= 24; i++) {
      const k = i / 24
      ctx.strokeStyle = `rgb(${Math.round(255 * top * k * k)},0,0)`
      ctx.lineWidth = width * 2 * (1 - k) + 1
      ctx.stroke(path)
    }
    ctx.fillStyle = `rgb(${Math.round(255 * top)},0,0)`; ctx.fill(path)
    // příboj slábne směrem od břehu, ať nekončí ostrou hranou
    for (let i = 1; i <= 8; i++) {
      ctx.strokeStyle = `rgb(0,${Math.round((reef ? 120 : 225) * i / 8)},0)`
      ctx.lineWidth = (reef ? 40 : 74) * (1 - (i - 1) / 9); ctx.stroke(path)
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.flipY = false
  tex.colorSpace = THREE.NoColorSpace
  // tatáž mapa pro výpočet na procesoru (lodě a pěna leží na stejné hladině, jaká se kreslí)
  const P = 256, small = document.createElement('canvas'); small.width = small.height = P
  const sm = small.getContext('2d', { willReadFrequently: true })!
  sm.drawImage(c, 0, 0, P, P)
  const px = sm.getImageData(0, 0, P, P).data
  const calm = (x: number, z: number): number => {
    const u = (x - x0) / (x1 - x0), v = (z - z0) / (z1 - z0)
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return 1
    const a = u * P - 0.5, b = v * P - 0.5, i = Math.floor(a), j = Math.floor(b), fu = a - i, fv = b - j
    const at = (p: number, q: number): number => px[(Math.min(P - 1, Math.max(0, q)) * P + Math.min(P - 1, Math.max(0, p))) * 4] / 255
    const r = (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv
    const t = Math.min(1, Math.max(0, (r - 0.30) / 0.65))
    return 1 - 0.88 * t * t * (3 - 2 * t)
  }
  return { tex, box: new THREE.Vector4(x0, z0, x1 - x0, z1 - z0), calm }
}
