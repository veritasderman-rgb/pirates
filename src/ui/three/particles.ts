/**
 * Částice počítané na grafice: kouř, plamen, jiskry, třísky, gejzíry. Jeden
 * kruhový zásobník a jedno kreslení; každá částice je jen řádek počátečních
 * hodnot, dráhu (odpor vzduchu, unášení větrem, tíže) řeší shader.
 */
import * as THREE from 'three'

export const enum Kind { Smoke = 0, Flash = 1, Spray = 2, Splinter = 3, Spark = 4, Fire = 5 }

export interface Spec {
  x: number; y: number; z: number; vx: number; vy: number; vz: number
  /** zpoždění startu a délka života (s) */
  delay?: number; life: number
  r0: number; r1: number
  kind: Kind
  /** odpor vzduchu 1/s, tíže m/s², podíl unášení větrem */
  drag?: number; g?: number; wind?: number
  /** kouř: 0 bílý, 1 hnědý, nad 1 černý z požáru; tříska: 1 kámen */
  tint?: number; alpha?: number
}

const ATTRS = ['aPos', 'aVel', 'aSize', 'aMisc'] as const

export class Particles {
  readonly mesh: THREE.Mesh
  private a: Float32Array; private b: Float32Array; private c: Float32Array; private d: Float32Array
  private geo = new THREE.InstancedBufferGeometry()
  private head = 0
  private mat: THREE.ShaderMaterial

  constructor(private max: number, noise: THREE.Texture) {
    const quad = new THREE.PlaneGeometry(2, 2)
    this.geo.index = quad.index
    this.geo.setAttribute('position', quad.attributes.position)
    const attr = (n: string): Float32Array => {
      const arr = new Float32Array(max * 4)
      this.geo.setAttribute(n, new THREE.InstancedBufferAttribute(arr, 4).setUsage(THREE.DynamicDrawUsage))
      return arr
    }
    this.a = attr('aPos')   // počátek, čas vzniku
    this.b = attr('aVel')   // rychlost, délka života (záporná = prázdné místo)
    this.c = attr('aSize')  // r0, r1, druh, odpor
    this.d = attr('aMisc')  // tíže, vítr, odstín, krytí
    for (let i = 0; i < max; i++) this.a[i * 4 + 3] = -1e6
    this.geo.instanceCount = max
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      // předem násobená alfa: kouř kryje, plamen a jiskry svítí, obojí najednou
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uTime: { value: 0 }, uWind: { value: new THREE.Vector3() }, uNoise: { value: noise },
        uSunView: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
        uAmb: { value: new THREE.Color(0.5, 0.55, 0.6) }, uFogCol: { value: new THREE.Color() }, uFogFar: { value: 6500 },
      },
      vertexShader: /* glsl */`
        attribute vec4 aPos, aVel, aSize, aMisc;
        uniform float uTime; uniform vec3 uWind;
        varying vec2 vQ; varying vec4 vI; varying float vA; varying float vSeed; varying float vDist; varying float vY;
        void main() {
          float t = uTime - aPos.w, life = aVel.w;
          float a = t / life;
          vQ = position.xy; vA = a; vSeed = fract(aPos.w * 7.31 + aPos.x * 0.137 + aPos.z * 0.071);
          vI = vec4(aSize.z, aMisc.z, aMisc.w, 0.0);
          if (t < 0.0 || a > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float k = max(aSize.w, 0.001), e = 1.0 - exp(-k * t);
          vec3 p = aPos.xyz + aVel.xyz * (e / k) + uWind * aMisc.y * (t - e / k);
          p.y -= 0.5 * aMisc.x * t * t;
          float r = mix(aSize.x, aSize.y, aSize.z < 0.5 ? 1.0 - pow(1.0 - a, 2.2) : a);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          vec2 q = position.xy;
          if (aSize.z > 1.5) {
            // letící kapky, třísky a jiskry se protahují po směru letu
            vec3 vel = aVel.xyz * exp(-k * t); vel.y -= aMisc.x * t;
            if (aSize.z > 4.5) vel = vec3(uWind.x * 0.12, 3.0, uWind.z * 0.12);   // plamen šlehá vzhůru
            vec2 dir = (viewMatrix * vec4(vel, 0.0)).xy; float s = length(dir);
            dir = s > 0.01 ? dir / s : vec2(0.0, 1.0);
            float stretch = aSize.z < 2.5 ? 1.0 + min(s * 0.05, 1.6) : (aSize.z < 3.5 ? 2.2 + vSeed * 2.4 : (aSize.z < 4.5 ? 1.0 + s * 0.08 : 1.25 + vSeed * 0.7));
            if (aSize.z > 2.5 && aSize.z < 3.5) { float w = vSeed * 40.0 * t + vSeed * 6.0; dir = vec2(cos(w), sin(w)); }
            q = dir * q.y * stretch + vec2(dir.y, -dir.x) * q.x;
          } else {
            float w = vSeed * 6.283 + t * (vSeed - 0.5) * 0.5; float cs = cos(w), sn = sin(w);
            q = mat2(cs, sn, -sn, cs) * q;
          }
          mv.xy += q * r;
          vDist = length(mv.xyz);
          // výška tohoto rohu nad hladinou — kouř se u vody rozplyne místo ostrého řezu
          vY = p.y + dot(vec3(viewMatrix[1].xyz), vec3(q * r, 0.0));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uNoise; uniform vec3 uSunView, uSunCol, uAmb, uFogCol; uniform float uFogFar;
        varying vec2 vQ; varying vec4 vI; varying float vA; varying float vSeed; varying float vDist; varying float vY;
        void main() {
          float r = length(vQ); if (r > 1.0) discard;
          vec3 col; float al, glow = 0.0;
          if (vI.x < 0.5) {
            vec2 uv = vQ * 0.17 + vSeed * vec2(7.3, 3.1);
            float n = texture2D(uNoise, uv).r * 0.65 + texture2D(uNoise, uv * 2.6 + vA * 0.12).r * 0.35;
            float body = smoothstep(1.0, 0.15, r + (0.52 - n) * 1.5);
            vec3 N = normalize(vec3(vQ + (texture2D(uNoise, uv * 1.7).gb - 0.5) * 1.4, sqrt(max(0.05, 1.0 - r * r))));
            float l = 0.5 + 0.5 * dot(N, uSunView);
            col = mix(mix(vec3(0.80, 0.81, 0.82), vec3(0.24, 0.17, 0.11), min(vI.y, 1.0)), vec3(0.035, 0.034, 0.036), clamp((vI.y - 1.0) * 3.6, 0.0, 1.0)) * (uAmb * 1.35 + mix(vec3(dot(uSunCol, vec3(0.333))), uSunCol, 0.55) * l * 0.95);
            // čerstvý kouř je zevnitř nažhavený od výstřelu
            glow = (1.0 - smoothstep(0.0, 0.055, vA)) * (1.0 - r) * max(0.0, 1.0 - vI.y);
            // černý kouř z požáru zespodu nasvítí plameny
            glow += step(1.12, vI.y) * (1.0 - smoothstep(0.0, 0.16, vA)) * (1.0 - r) * 0.30;
            al = body * vI.z * smoothstep(0.0, 0.02, vA) * pow(1.0 - vA, 1.35) * smoothstep(-0.4, 3.2, vY);
            // spodek oblaku je ve stínu, jednotlivé chuchvalce se liší
            col *= mix(0.56, 1.0, smoothstep(0.0, 11.0, vY)) * mix(0.80, 1.06, vSeed) * mix(0.78, 1.08, n);
          } else if (vI.x < 1.5) {
            float c = pow(1.0 - r, 1.6) * (1.0 - vA);
            gl_FragColor = vec4(mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.86, 0.55), c) * c * 6.0 * vI.z, c * 0.4);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            return;
          } else if (vI.x < 2.5) {
            float n = texture2D(uNoise, vQ * 0.3 + vSeed).a;
            col = vec3(0.78, 0.85, 0.87) * (uAmb + uSunCol * 0.6);
            al = smoothstep(1.0, 0.2, r + (0.5 - n) * 0.9) * vI.z * (1.0 - vA * vA) * smoothstep(-1.5, 0.3, vY);
          } else if (vI.x < 3.5) {
            if (abs(vQ.x) > 0.40 * (1.0 - vQ.y * vSeed * 0.8)) discard;
            col = mix(mix(vec3(0.74, 0.52, 0.29), vec3(0.20, 0.11, 0.06), vSeed), vec3(0.42, 0.39, 0.35) * (0.5 + vSeed), vI.y) * (uAmb + uSunCol * 0.6);
            al = vI.z * step(-0.4, vY);
          } else if (vI.x > 4.5) {
            // plamen: jazyk, který se nahoru úží a trhá, uvnitř žlutý, na kraji rudý
            float n = texture2D(uNoise, vec2(vQ.x * 0.20 + vSeed * 5.0, vQ.y * 0.13 - vA * 0.45 + vSeed * 3.0)).r * 0.6
                    + texture2D(uNoise, vec2(vQ.x * 0.52 + vSeed * 9.0, vQ.y * 0.30 - vA * 1.1)).r * 0.4;
            float up = vQ.y * 0.5 + 0.5;
            float w = 1.0 - abs(vQ.x + (n - 0.5) * 1.1 * up) / mix(0.78, 0.16, up);
            float f = smoothstep(0.0, 0.75, w + (n - 0.5) * 0.9) * smoothstep(0.0, 0.22, up) * (1.0 - smoothstep(0.45, 0.98, up + (n - 0.5) * 0.5));
            f *= smoothstep(0.0, 0.10, vA) * (1.0 - vA * vA);
            col = mix(vec3(0.95, 0.10, 0.012), vec3(1.0, 0.40, 0.06), smoothstep(0.1, 0.5, f));
            col = mix(col, vec3(1.0, 0.78, 0.34), smoothstep(0.45, 0.95, f));
            gl_FragColor = vec4(col * f * 2.6 * vI.z, f * 0.42);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            return;
          } else {
            float c = (1.0 - r) * (1.0 - vA);
            gl_FragColor = vec4(vec3(1.0, 0.55, 0.18) * c * 5.0 * vI.z, 0.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            return;
          }
          col = mix(col, uFogCol, 1.0 - exp(-pow(vDist / uFogFar, 2.0) * 2.2));
          col += vec3(1.6, 0.62, 0.16) * glow * 1.6;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * al, al);
        }`,
    })
    this.mesh = new THREE.Mesh(this.geo, this.mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
  }

  add(now: number, s: Spec): void {
    const i = this.head * 4
    this.head = (this.head + 1) % this.max
    const { a, b, c, d } = this
    a[i] = s.x; a[i + 1] = s.y; a[i + 2] = s.z; a[i + 3] = now + (s.delay ?? 0)
    b[i] = s.vx; b[i + 1] = s.vy; b[i + 2] = s.vz; b[i + 3] = s.life
    c[i] = s.r0; c[i + 1] = s.r1; c[i + 2] = s.kind; c[i + 3] = s.drag ?? 0
    d[i] = s.g ?? 0; d[i + 1] = s.wind ?? 0; d[i + 2] = s.tint ?? 0; d[i + 3] = s.alpha ?? 1
    this.fresh++
  }
  /** kolik řádků přibylo od posledního snímku */
  private fresh = 0

  update(now: number, wind: THREE.Vector3, sun: THREE.Vector3, sunCol: THREE.Color, sunPower: number,
    ambient: THREE.Color, fog: THREE.Color, fogFar: number, cam: THREE.Camera): void {
    const u = this.mat.uniforms
    u.uTime.value = now
    ;(u.uWind.value as THREE.Vector3).copy(wind)
    ;(u.uSunView.value as THREE.Vector3).copy(sun).transformDirection(cam.matrixWorldInverse)
    ;(u.uSunCol.value as THREE.Color).copy(sunCol).multiplyScalar(sunPower)
    ;(u.uAmb.value as THREE.Color).copy(ambient)
    ;(u.uFogCol.value as THREE.Color).copy(fog)
    u.uFogFar.value = fogFar
    if (this.fresh) {
      // na grafiku jdou jen nové řádky; při požáru přibývají každý snímek
      const n = Math.min(this.fresh, this.max), from = (this.head - n + this.max) % this.max, tail = Math.min(n, this.max - from)
      for (const k of ATTRS) {
        const at = this.geo.attributes[k] as THREE.InstancedBufferAttribute
        at.addUpdateRange(from * 4, tail * 4)
        if (n > tail) at.addUpdateRange(0, (n - tail) * 4)
        at.needsUpdate = true
      }
      this.fresh = 0
    }
  }
}
