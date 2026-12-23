/**
 * Co má hráč vyčíst z mapy, nakreslené přímo do 3D scény: plánovaný kurz
 * (skutečná dráha včetně křižování) s praporkem v cíli, dostřel známých
 * pevností, jména lodí a větrná růžice natočená podle kamery.
 */
import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { ShipState, SimState, Vec2 } from '../../sim/types'
import { predictPath } from '../../sim/physics'
import { ARRIVE_DIST, NO_GO_DEG } from '../../sim/constants'
import { offWindAngle, sailEfficiency } from '../../sim/sail'
import { SHIP_CLASSES } from '../../data/defs'
import { t } from '../../i18n/core'

/** jak daleko dopředu se dráha počítá (s) a jak často znovu (ms) */
const AHEAD = 120, EVERY = 400
/** průjezd takhle blízko (m) už se bere jako dojetí a dráha tam končí */
const PASS = 90

/** nejvíc bodů čáry kurzu; buffery se jen přepisují, nic se nevytváří za jízdy */
const MAXP = 220

const CYAN = 0x6fe0ee, RED = 0xe06a44

/** Kam vybraná loď míří: bod na mapě, nebo pronásledovaná loď. */
export function courseDest(st: SimState, sh: ShipState): Vec2 | null {
  const nav = sh.nav
  if (!nav) return null
  if (nav.kind === 'course') return nav.then?.length ? nav.then[nav.then.length - 1] : nav.dest
  if (nav.kind === 'intercept') {
    const c = st.contacts.player.find(k => k.shipId === nav.targetId)
    return c ? c.pos : null
  }
  return null
}

/** Dráha k cíli: předpověď fyzikou, a co se do ní nevejde, rovně k cíli. */
export function coursePath(st: SimState, sh: ShipState, dest: Vec2): Vec2[] {
  // předpověď si do stavu píše hlášky a příznaky, proto dostane vlastní
  const path = predictPath({ ...st, events: [], flags: { ...st.flags } }, sh, AHEAD, 1)
  const via = sh.nav?.kind === 'course' ? [sh.nav.dest, ...(sh.nav.then ?? [])] : [dest]
  // postupně první průjezd každým bodem plánu; co by loď kroužila za posledním, nikoho nezajímá
  let from = 0, done = 0
  for (const v of via) {
    const d = (k: number): number => Math.hypot(path[k].x - v.x, path[k].y - v.y)
    let k = from
    while (k < path.length && d(k) >= PASS) k++
    if (k >= path.length) break
    while (k + 1 < path.length && d(k + 1) < d(k)) k++
    from = k; done++
  }
  const thin = (a: Vec2[]): Vec2[] => a.filter((_, i) => i % 3 === 0)
  if (done === via.length) return [...thin(path.slice(0, from + 1)), dest]
  // body plánu, které předpověď ještě nestihla projet
  return [...thin(path), path[path.length - 1] ?? sh.pos, ...via.slice(done)]
}

export class Chart {
  private line: Line2
  private lineMat = new LineMaterial({ color: CYAN, linewidth: 2.6, transparent: true, opacity: 0.85, dashed: true, dashSize: 1, gapSize: 0.7, depthWrite: false })
  private flag = new THREE.Group()
  private cloth: THREE.Mesh
  private rings = new Map<number, Line2>()
  private ringMat = new LineMaterial({ color: RED, linewidth: 1.8, transparent: true, opacity: 0.6, dashed: true, dashSize: 26, gapSize: 20, depthWrite: false })
  private path: Vec2[] = []
  private pathKey = ''
  private pathAt = 0
  private labels = new Map<number, HTMLDivElement>()
  private layer: HTMLDivElement
  private rose: SVGSVGElement
  private v = new THREE.Vector3()

  constructor(private scene: THREE.Scene, host: HTMLElement) {
    const g = new LineGeometry()
    g.setPositions(new Float32Array(MAXP * 3))
    this.line = new Line2(g, this.lineMat)
    this.line.computeLineDistances()
    this.line.frustumCulled = false; this.line.renderOrder = 6; this.line.visible = false
    // praporek: kroužek na vodě, tyč a vlaječka; velikost drží na obrazovce
    const mat = new THREE.MeshBasicMaterial({ color: CYAN, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false, fog: false })
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 40).rotateX(-Math.PI / 2), mat)
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 6).translate(0, 1.7, 0), mat)
    this.cloth = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 3.4, 0, 0, 2.2, 0, 1.9, 2.8, 0], 3)), mat)
    this.flag.add(ring, pole, this.cloth)
    this.flag.traverse(o => { o.renderOrder = 7 })
    this.flag.visible = false
    scene.add(this.line, this.flag)

    this.layer = document.createElement('div')
    this.layer.id = 'labels3d'
    host.appendChild(this.layer)
    const box = document.createElement('div')
    box.id = 'rose3d'
    const a = (NO_GO_DEG * Math.PI) / 180, x = Math.sin(a) * 40, y = Math.cos(a) * 40
    // růžice se kreslí s větrem vanoucím nahoru; celá se pak natočí
    box.innerHTML = `<svg viewBox="-46 -46 92 92"><circle r="42" class="ro-bg"/>`
      + `<g data-r="wind"><path d="M0 0 L${-x} ${y} A40 40 0 0 0 ${x} ${y} Z" class="ro-no"/>`
      + `<path d="M0 30 L0 -20" class="ro-wl"/><path d="M0 -33 L-8 -17 L8 -17 Z" class="ro-wa"/></g>`
      + `<g data-r="ship"><path d="M0 -36 L-5 -22 L-5 8 L5 8 L5 -22 Z" class="ro-sh"/></g></svg>`
    host.appendChild(box)
    this.rose = box.firstElementChild as SVGSVGElement
  }

  resize(w: number, h: number): void {
    this.lineMat.resolution.set(w, h); this.ringMat.resolution.set(w, h)
  }

  update(st: SimState, o: {
    selected: number | null; target: number | null; camera: THREE.PerspectiveCamera; yaw: number; dist: number
    now: number; height: (x: number, z: number) => number; at: (id: number) => THREE.Vector3 | null; w: number; h: number
    /** filmový záběr: kresba na vodě zmizí, jména a růžice zůstanou */
    quiet?: boolean
  }): void {
    const own = st.ships.find(s => s.id === o.selected && s.side === 'player' && !s.destroyed && !s.surrendered)
    this.course(st, o.quiet ? undefined : own, o)
    this.forts(st, o.target)
    for (const r of this.rings.values()) r.visible = !o.quiet
    this.names(st, o)
    this.compass(st, own, o.yaw)
  }

  private course(st: SimState, own: ShipState | undefined, o: { camera: THREE.Camera; now: number; dist: number; height: (x: number, z: number) => number; at: (id: number) => THREE.Vector3 | null }): void {
    const dest = own && courseDest(st, own), from = own && o.at(own.id)
    const far = !!dest && !!from && Math.hypot(dest.x - from.x, -dest.y - from.z) > ARRIVE_DIST
    this.line.visible = far
    this.flag.visible = far && own!.nav?.kind === 'course'   // pronásledovaná loď už má svůj kroužek
    if (!far || !own || !dest || !from) { this.pathKey = ''; return }

    const key = `${own.id}|${JSON.stringify(own.nav)}`
    if (key !== this.pathKey || o.now - this.pathAt > EVERY) {
      this.path = coursePath(st, own, dest)
      this.pathKey = key; this.pathAt = o.now
    }
    const x = dest.x, z = -dest.y
    const size = this.v.set(x, 0, z).distanceTo(o.camera.position) * 0.013
    // hladina se vlní, čára po ní klouže; body, které loď právě míjí, vynech
    const pts: number[] = []
    const lift = 1 + o.dist * 0.0025
    const put = (px: number, pz: number): void => {
      // do kroužku v cíli už čára nezasahuje
      if (pts.length >= MAXP * 3 || (this.flag.visible && pts.length > 3 && Math.hypot(px - x, pz - z) < size)) return
      pts.push(px, Math.max(0, o.height(px, pz)) + lift, pz)
    }
    put(from.x, from.z)
    let lx = from.x, lz = from.z
    const fx = Math.cos(own.heading), fz = -Math.sin(own.heading)
    this.path.forEach((p, i) => {
      const nx = p.x, nz = -p.y
      if (i < 6 && (nx - from.x) * fx + (nz - from.z) * fz < 8) return
      // dlouhé rovné úseky rozděl, ať neprojdou vlnou
      const d = Math.hypot(nx - lx, nz - lz), n = Math.min(24, Math.max(1, Math.round(d / 60)))
      for (let k = 1; k <= n; k++) put(lx + (nx - lx) * k / n, lz + (nz - lz) * k / n)
      lx = nx; lz = nz
    })
    if (pts.length < 6) pts.push(x, pts[1], z)
    this.write(pts)
    this.lineMat.dashScale = 1 / Math.max(5, o.dist * 0.022)

    this.flag.position.set(x, Math.max(0, o.height(x, z)) + 0.6 + size * 0.14, z)
    this.flag.scale.setScalar(size * (1 + Math.sin(o.now * 0.004) * 0.05))
    // vlaječka vždy bokem ke kameře, jinak by z některých úhlů zmizela
    this.cloth.rotation.y = Math.atan2(o.camera.position.x - x, o.camera.position.z - z)
  }

  private write(pts: number[]): void {
    const g = this.line.geometry
    const seg = (g.attributes.instanceStart as THREE.InterleavedBufferAttribute).data
    const len = (g.attributes.instanceDistanceStart as THREE.InterleavedBufferAttribute).data
    const a = seg.array as Float32Array, d = len.array as Float32Array, n = pts.length / 3 - 1
    let run = 0
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 6; k++) a[i * 6 + k] = pts[i * 3 + k]
      d[i * 2] = run
      run += Math.hypot(pts[i * 3 + 3] - pts[i * 3], pts[i * 3 + 5] - pts[i * 3 + 2])
      d[i * 2 + 1] = run
    }
    seg.needsUpdate = len.needsUpdate = true
    ;(g as unknown as THREE.InstancedBufferGeometry).instanceCount = n
  }

  /** Dostřel pobřežních baterií, které hlídka poznala (cíl už kreslí hladina). */
  private forts(st: SimState, target: number | null): void {
    const want = new Set<number>()
    for (const sh of st.ships) {
      const def = SHIP_CLASSES[sh.classId]
      if (def?.hullCode !== 'FORT' || sh.destroyed || sh.surrendered || sh.side === 'player' || sh.id === target) continue
      const con = st.contacts.player.find(c => c.shipId === sh.id)
      if (!con || con.idQuality < 1) continue
      want.add(sh.id)
      if (this.rings.has(sh.id)) continue
      const pts: number[] = []
      for (let i = 0; i <= 120; i++) { const a = i / 120 * Math.PI * 2; pts.push(sh.pos.x + Math.cos(a) * def.gunRange, 3, -sh.pos.y + Math.sin(a) * def.gunRange) }
      const g = new LineGeometry(); g.setPositions(pts)
      const l = new Line2(g, this.ringMat)
      l.computeLineDistances(); l.renderOrder = 6; l.frustumCulled = false
      this.scene.add(l); this.rings.set(sh.id, l)
    }
    for (const [id, l] of this.rings) if (!want.has(id)) { this.scene.remove(l); l.geometry.dispose(); this.rings.delete(id) }
  }

  private names(st: SimState, o: { camera: THREE.Camera; at: (id: number) => THREE.Vector3 | null; w: number; h: number; selected: number | null }): void {
    const seen = new Set<number>()
    for (const sh of st.ships) {
      if (sh.destroyed) continue
      const con = st.contacts.player.find(c => c.shipId === sh.id)
      if (sh.side !== 'player' && !con) continue
      const at = o.at(sh.id)
      if (!at) continue
      const d = at.distanceTo(o.camera.position)
      // vlastní loď zblízka popisek nepotřebuje
      if (sh.id === o.selected && d < 700) continue
      const p = this.v.set(at.x, 0, at.z).project(o.camera)
      if (p.z > 1 || Math.abs(p.x) > 1.02 || Math.abs(p.y) > 1.02) continue
      seen.add(sh.id)
      let el = this.labels.get(sh.id)
      if (!el) { el = document.createElement('div'); this.layer.appendChild(el); this.labels.set(sh.id, el) }
      const known = sh.side === 'player' || con!.idQuality >= 1
      const txt = known ? `${sh.name}${con?.memory ? ' (?)' : sh.surrendered ? ` ${t('(colours struck)')}` : ''}` : t(con?.memory ? 'lost contact' : 'unknown')
      if (el.textContent !== txt) el.textContent = txt
      const cls = `${sh.side}${con?.memory ? ' lost' : ''}`
      if (el.className !== cls) el.className = cls
      el.style.transform = `translate(${((p.x + 1) / 2 * o.w).toFixed(1)}px,${((1 - p.y) / 2 * o.h).toFixed(1)}px) translate(-50%,-34px)`
    }
    for (const [id, el] of this.labels) if (!seen.has(id)) { el.remove(); this.labels.delete(id) }
  }

  /** Nahoře je směr, kterým se dívá kamera, takže šipka ukazuje tam, kam vítr vane v obraze. */
  private compass(st: SimState, own: ShipState | undefined, yaw: number): void {
    const turn = (dir: number): number => 90 - ((dir - yaw) * 180) / Math.PI
    const set = (k: string, deg: number): void => {
      const g = this.rose.querySelector(`[data-r="${k}"]`)!, v = `rotate(${deg.toFixed(1)})`
      if (g.getAttribute('transform') !== v) g.setAttribute('transform', v)
    }
    set('wind', turn(st.wind.dir))
    const ship = this.rose.querySelector<SVGElement>('[data-r="ship"]')!
    ship.style.display = own ? '' : 'none'
    if (!own) return
    set('ship', turn(own.heading))
    const eff = sailEfficiency(offWindAngle(own.heading, st.wind))
    const cls = eff <= 0.05 ? 'bad' : eff > 0.85 ? 'good' : ''
    if (ship.getAttribute('class') !== cls) ship.setAttribute('class', cls)
  }
}
