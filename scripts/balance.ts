/**
 * Měření obtížnosti: `npm run balance` (volby: --n 20, --mise mission05, --kontrola).
 *
 * Hraje mise jednoduchým botem — pluje k nejbližšímu nepříteli, drží se na
 * dostřel a pálí plnými koulemi. Čísla jsou signál, ne pravda o lidech.
 * Bot čte mapu (nenajíždí na souš ani na mělčiny), protože to umí i hráč.
 *
 *   plán        loď přidělená admiralitou (= loď mise)
 *   šalupa      kontrola, jak moc záleží na lodi (hra ji už do větších misí nepustí)
 *   bez rozkazů přidělená loď, hráč nedělá nic
 *
 * `--kontrola` vrátí chybový kód, když mise vypadne z cílového pásma.
 */
import { sim } from '../src/sim/engine'
import { SCENARIOS } from '../src/data/missions'
import { SIM_DT } from '../src/sim/constants'
import { collectAIOrders } from '../src/sim/ai'
import { applyFlagshipLoadout } from '../src/sim/loadout'
import { desiredHeading } from '../src/sim/physics'
import { steerClear } from '../src/sim/terrain'

/** cílová pásma: podíl výher bota s plánovanou lodí a strop „bez rozkazů" */
const PASMA: Record<string, [number, number]> = {
  mission01: [0.6, 1], mission02: [0.6, 1], mission03: [0.6, 1], mission04: [0.6, 1],
  mission05: [0.3, 0.7], mission06: [0.3, 0.7], mission07: [0.3, 0.7], mission08: [0.3, 0.7],
  mission09: [0.3, 0.7], mission10: [0.3, 0.7], mission11: [0.3, 0.7],
}
const BEZ_ROZKAZU_MAX = 0.1

/** zkušební úpravy misí bez zásahu do dat: EXP='...' je JS nad objektem S (SCENARIOS) */
if (process.env.EXP) new Function('S', process.env.EXP)(SCENARIOS)

function hra(id: string, cls: string | undefined, k: number, bot: boolean): { win: boolean; t: number } {
  const sc = SCENARIOS[id]
  const st = sim.create({ ...sc, seed: (sc.seed + k * 7919) >>> 0 })
  if (cls) applyFlagshipLoadout(st, cls)
  for (let i = 0; i < 2400 / SIM_DT; i++) {
    const me = bot && i % 4 === 0 ? st.ships.find(s => s.doctrine === 'player' && !s.destroyed) : undefined
    if (me) {
      for (const o of collectAIOrders({ ...st, ships: [{ ...me, doctrine: 'attack' }] })) sim.applyOrder(st, o)
      const want = desiredHeading(st, me)
      if (want !== null) {
        const nav = me.nav
        const h = steerClear(st, me, want)
        if (h !== want) sim.applyOrder(st, { kind: 'setHeading', shipId: me.id, heading: h })
        else me.nav = nav
      }
    }
    st.events.length = 0
    sim.tick(st, SIM_DT)
    if (st.outcome !== 'running') break
  }
  if (process.env.LADENI) console.log(id, k, st.outcome, Math.round(st.t), st.ships.map(s => `${s.name}:${s.destroyed ? 'X' : s.surrendered ? 'S' : Math.round(s.hull)}`).join(' '))
  return { win: st.outcome === 'win', t: st.t }
}

const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(n)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const N = Number(arg('--n') ?? 20)
const jen = arg('--mise')?.split(',')
const kontrola = process.argv.includes('--kontrola')

let mimo = 0
console.log(`mise       plán  šalupa  bez rozkazů   (z ${N}; čas = medián výhry bota)`)
for (const id of Object.keys(SCENARIOS)) {
  if (jen ? !jen.includes(id) : !PASMA[id]) continue
  const v = (cls: string | undefined, bot: boolean): { win: boolean; t: number }[] =>
    Array.from({ length: N }, (_, k) => hra(id, cls, k, bot))
  const pocet = (r: { win: boolean }[]): number => r.filter(x => x.win).length
  const plan = v(undefined, true), nic = v(undefined, false)
  const salupa = kontrola ? null : v('sloop-albion', true)
  const casy = plan.filter(x => x.win).map(x => x.t).sort((a, b) => a - b)
  const p = pocet(plan) / N, z = pocet(nic) / N
  const pasmo = PASMA[id]
  const ok = !pasmo || (p >= pasmo[0] && p <= pasmo[1] && z <= BEZ_ROZKAZU_MAX)
  if (!ok) mimo++
  console.log(
    `${id.padEnd(10)} ${String(pocet(plan)).padStart(4)}  ${String(salupa ? pocet(salupa) : '–').padStart(6)}  ${String(pocet(nic)).padStart(11)}`
    + `   ${casy.length ? Math.round(casy[casy.length >> 1]) + ' s' : '–'}${ok ? '' : '   ← mimo pásmo'}`)
}
if (kontrola && mimo) process.exitCode = 1
