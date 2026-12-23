/**
 * Scéna pro kontrolní snímky a video: tatáž simulace a Plot3D jako ve hře, ale
 * s vlastními hodinami, takže i pomalý stroj bez grafické karty vykreslí každý
 * snímek přesně. Ovládá se zvenku přes window.film (viz snimky.py).
 */
let fake = 1000
performance.now = () => fake

const { sim } = await import('../../src/sim/engine')
const { SCENARIOS } = await import('../../src/data/missions')
const { Plot3D } = await import('../../src/ui/plot3d')
const { SIM_DT } = await import('../../src/sim/constants')
type Order = import('../../src/sim/types').Order
type Side = import('../../src/sim/types').Side

const q = new URLSearchParams(location.search)
const st = sim.create(structuredClone(SCENARIOS[q.get('mise') ?? 'mission03']))
const plot = new Plot3D(document.getElementById('c') as HTMLCanvasElement)
const p = plot as unknown as { render(): void; dist: number; yaw: number; pitchOff: number; actors: Map<number, { stand: unknown; model: { ready: boolean } | null }>; camTarget: { x: number; z: number }; userPanned: boolean; islands: { done: Promise<void> }; renderer: { info: { render: { calls: number; triangles: number } } } }
let acc = 0, land = false

let sitter = false
const send = (): void => { if (sitter) st.contacts.player = [{ shipId: 900, pos: st.ships[0].pos, vel: st.ships[0].vel, age: 0, idQuality: 2, classGuess: st.ships[0].classId }]; plot.setState(structuredClone(st)); st.events.length = 0 }
send()

;(window as unknown as { film: unknown }).film = {
  st,
  order: (o: Order) => sim.applyOrder(st, o),
  /** posune simulaci o s sekund bez kreslení */
  skip(s: number) { for (let i = 0; i < s / SIM_DT; i++) { sim.tick(st, SIM_DT); fake += SIM_DT * 1000 } st.events.length = 0; send() },
  /** jeden snímek dlouhý dt sekund */
  frame(dt: number) {
    fake += dt * 1000; acc += dt
    let n = 0
    while (acc >= SIM_DT) { sim.tick(st, SIM_DT); acc -= SIM_DT; n++ }
    if (n) send()
    p.render()
    void p.islands.done.then(() => { land = true })
  },
  cam(o: { dist?: number; yaw?: number; pitchOff?: number }) { Object.assign(p, o) },
  look(x: number, y: number) { p.userPanned = true; p.camTarget.x = x; p.camTarget.z = -y },
  target(id: number | null) { plot.targetId = id },
  select(id: number | null) { plot.selectedId = id },
  /** jen jedna loď dané třídy, bez kreslení na hladině (pro obrázky lodí) */
  portrait(classId: string, side: Side, dir: number) {
    const o = st.ships[0]
    Object.assign(o, { id: 900, classId, side, disguise: undefined, pos: { x: 0, y: 0 }, heading: 0, vel: { x: 7, y: 0 }, sailsUp: true, nav: { kind: 'heading', heading: 0 } })
    sitter = true; st.islands = []; st.ships = [o]; st.windCfg = { baseDir: dir, baseSpeed: 8, rotationRate: 0, gustiness: 0 }
    const q = plot as unknown as { chart: { update(): void }; ocean: { setTactics(): void } }
    send(); p.render()
    q.chart.update = () => undefined; q.ocean.setTactics = () => undefined
    for (const c of (plot as unknown as { scene: { children: { renderOrder: number; visible: boolean }[] } }).scene.children) if (c.renderOrder >= 5) c.visible = false
    plot.selectedId = plot.targetId = null
  },
  ready: () => land && p.actors.size > 0 && [...p.actors.values()].every(a => !a.model || !a.stand),
  plot: p,
  info: () => ({ ...p.renderer.info.render }),
}
