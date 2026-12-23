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
 * `--volby rourke=release,herrera=letter` přidá následky rozhodnutí z kampaně,
 * `--doprovod brig-pirate` zajatou loď po boku hráče (v misích, kam smí).
 *
 * `--kontrola` vrátí chybový kód, když mise vypadne z cílového pásma.
 */
import { sim } from '../src/sim/engine'
import { SCENARIOS } from '../src/data/missions'
import { SIM_DT } from '../src/sim/constants'
import { botKapitan, botKoule, botKorist } from './bot'
import { computeReward, pristineCondition, type PrizeShip } from '../src/data/profile'
import { prepareScenario } from '../src/data/prepare'
import { prizeValue, takePrizes } from '../src/data/prizes'
import { CHOICES } from '../src/data/choices'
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

const BOTI = { koule: botKoule, korist: botKorist, kapitan: botKapitan }
type Kdo = keyof typeof BOTI

interface Vysledek { win: boolean; t: number; dublony: number; koristi: number; vykup: number; trup: number; posadka: number }

function hra(id: string, cls: string | undefined, k: number, bot: false | Kdo): Vysledek {
  const sc = prepareScenario(SCENARIOS[id], { decisions: volby, escort: doprovod })
  const st = sim.create({ ...sc, seed: (sc.seed + k * 7919) >>> 0 })
  if (cls) applyFlagshipLoadout(st, cls)
  for (let i = 0; i < 2400 / SIM_DT; i++) {
    const me = bot && i % 4 === 0 ? st.ships.find(s => s.doctrine === 'player' && !s.destroyed && !s.surrendered) : undefined
    if (me) {
      for (const o of BOTI[bot as Kdo](st, me)) sim.applyOrder(st, o)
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
  const vlajka = st.ships.find(s => s.side === 'player' && s.name === sc.ships.find(x => x.doctrine === 'player')?.name)
  // cena obsazených lodí, jako by je hráč všechny prodal
  const kapsa = { prizes: [], pending: [] as PrizeShip[] } as unknown as Parameters<typeof takePrizes>[0]
  const vykup = st.outcome === 'win' ? takePrizes(kapsa, sc, st.ships, false).reduce((a, p) => a + prizeValue(p), 0) : 0
  const nepr = st.ships.filter(s => s.side === 'enemy')
  const win = st.outcome === 'win'
  return {
    win, t: st.t,
    dublony: computeReward({
      missionId: id, win,
      struck: nepr.filter(s => s.surrendered && !s.boarded && !s.destroyed).length,
      enemySunk: nepr.filter(s => s.destroyed).length, objectivesDone: st.objectives.filter(o => o.state === 'done').length,
    }, false).total + vykup,
    koristi: win ? kapsa.pending.length : 0, vykup,
    trup: vlajka ? Math.max(0, vlajka.hull / (vlajka.hullMax ?? 1)) : 0,
    posadka: vlajka?.subsystems.crew ?? 0,
  }
}

const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(n)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const N = Number(arg('--n') ?? 20)
const jen = arg('--mise')?.split(',')
const pilot = (arg('--bot') ?? 'kapitan') as Kdo
const volby: Record<string, string> = Object.fromEntries((arg('--volby') ?? '').split(',').filter(Boolean).map(x => x.split('=')))
for (const [k, v] of Object.entries(volby)) {
  if (!CHOICES.find(c => c.id === k)?.options.some(o => o.id === v)) throw new Error(`Neznámá volba ${k}=${v}`)
}
const trida = arg('--doprovod')
const doprovod: PrizeShip | null = trida ? { id: 'p1', name: 'Doprovod', classId: trida, condition: pristineCondition(), rate: 1 } : null
const kontrola = process.argv.includes('--kontrola')

/** `--strelivo`: celá cesta řetěz → kartáče → boarding proti samým plným koulím */
if (process.argv.includes('--strelivo')) {
  const pr = (r: Vysledek[], f: (x: Vysledek) => number): number => r.length ? r.reduce((a, x) => a + f(x), 0) / r.length : 0
  console.log(`mise        taktika  výher  čas výhry  dublony/hra  trup  posádka   (z ${N}; trup a posádka vlajkové lodi na konci)`)
  const celkem = { kapitan: [] as Vysledek[], korist: [] as Vysledek[] }
  for (const id of jen ?? Object.keys(PASMA)) for (const kdo of ['kapitan', 'korist'] as const) {
    const r = Array.from({ length: N }, (_, k) => hra(id, undefined, k, kdo))
    celkem[kdo].push(...r)
    const w = r.filter(x => x.win)
    console.log(`${id.padEnd(11)} ${kdo.padEnd(7)}  ${String(w.length).padStart(5)}  ${(Math.round(pr(w, x => x.t)) + ' s').padStart(9)}  ${String(Math.round(pr(r, x => x.dublony))).padStart(11)}  ${pr(r, x => x.trup).toFixed(2)}  ${pr(r, x => x.posadka).toFixed(2)}`)
  }
  for (const kdo of ['kapitan', 'korist'] as const) {
    const r = celkem[kdo]
    console.log(`celkem ${kdo}: výher ${Math.round(100 * r.filter(x => x.win).length / r.length)} %, ${Math.round(pr(r, x => x.dublony))} dublonů na hru, trup ${pr(r, x => x.trup).toFixed(2)}, posádka ${pr(r, x => x.posadka).toFixed(2)}`
      + `, výkup kořisti ${Math.round(r.reduce((a, x) => a + x.vykup, 0) / Math.max(1, r.reduce((a, x) => a + x.koristi, 0)))} za loď`)
  }
  process.exit(0)
}

let mimo = 0
console.log(`mise       plán  šalupa  bez rozkazů   (z ${N}; čas = medián výhry bota)`)
for (const id of Object.keys(SCENARIOS)) {
  if (jen ? !jen.includes(id) : !PASMA[id]) continue
  const v = (cls: string | undefined, bot: false | Kdo): Vysledek[] =>
    Array.from({ length: N }, (_, k) => hra(id, cls, k, bot))
  const pocet = (r: { win: boolean }[]): number => r.filter(x => x.win).length
  const plan = v(undefined, pilot), nic = v(undefined, false)
  const salupa = kontrola ? null : v('sloop-albion', pilot)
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
