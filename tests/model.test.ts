import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { SHIP_CLASSES } from '../src/data/defs'
import { faction, MODELS } from '../src/ui/three/ship-model'

interface Node { name: string; mesh?: number; children?: number[]; translation?: number[]; scale?: number[] }
interface Accessor { bufferView: number; byteOffset: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }
interface Gltf {
  nodes: Node[]; accessors: Accessor[]; bufferViews: { byteOffset: number; byteStride?: number }[]; materials: { name: string }[]
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number; targets?: Record<string, number>[] }[] }[]
}
const file = (n: string): string => resolve(__dirname, '../public/models', `${n}.glb`)

class Model {
  readonly g: Gltf
  private bin: DataView
  private parent = new Map<number, number>()
  constructor(name: string) {
    const b = readFileSync(file(name)), len = b.readUInt32LE(12)
    this.g = JSON.parse(b.subarray(20, 20 + len).toString('utf8')) as Gltf
    this.bin = new DataView(b.buffer, b.byteOffset + 28 + len)
    this.g.nodes.forEach((n, i) => n.children?.forEach(c => this.parent.set(c, i)))
  }
  node(name: string): Node | undefined { return this.g.nodes.find(n => n.name === name) }
  parentOf(name: string): string | undefined {
    const p = this.parent.get(this.g.nodes.findIndex(n => n.name === name))
    return p === undefined ? undefined : this.g.nodes[p].name
  }
  pos(name: string): number[] {
    let i: number | undefined = this.g.nodes.findIndex(n => n.name === name)
    const out = [0, 0, 0]
    for (; i !== undefined; i = this.parent.get(i)) this.g.nodes[i].translation?.forEach((v, k) => { out[k] += v })
    return out
  }
  /** meze trupu */
  box(name: string): { min: number[]; max: number[] } {
    const out = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }
    for (const p of this.g.meshes[this.node(name)!.mesh!].primitives) {
      const a = this.g.accessors[p.attributes.POSITION]
      a.min!.forEach((v, k) => { out.min[k] = Math.min(out.min[k], v) }); a.max!.forEach((v, k) => { out.max[k] = Math.max(out.max[k], v) })
    }
    return out
  }
  /** počet nekonečných a NaN hodnot ve všech plovoucích polích */
  broken(): number {
    let bad = 0
    for (const a of this.g.accessors) {
      if (a.componentType !== 5126) continue
      const k = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type]!, o = this.g.bufferViews[a.bufferView].byteOffset + a.byteOffset
      for (let i = 0; i < a.count * k; i++) if (!Number.isFinite(this.bin.getFloat32(o + i * 4, true))) bad++
    }
    return bad
  }
}

const pad = (i: number): string => String(i).padStart(2, '0')
/** stěžně se čtvercovými plachtami, další plachty a kusy, které hra podle jména ovládá */
const RIG: Record<string, { masts: number; square: number[]; sails: string[]; extra?: string[] }> = {
  'salupa': { masts: 1, square: [], sails: ['kosatky', 'vratiplachta'], extra: ['vesla_L', 'vesla_P'] },
  'salupa-pirat': { masts: 1, square: [1], sails: ['kosatky', 'vratiplachta'], extra: ['vesla_L', 'vesla_P'] },
  'kuryr': { masts: 1, square: [1], sails: ['kosatky', 'vratiplachta'], extra: ['vesla_L', 'vesla_P'] },
  'briga': { masts: 2, square: [1, 2], sails: ['kosatky', 'vratiplachta'] },
  'fregata': { masts: 3, square: [1, 2, 3], sails: ['kosatky', 'vratiplachta'] },
  'fregata-castilla': { masts: 3, square: [1, 2, 3], sails: ['kosatky', 'vratiplachta'] },
  'kupec': { masts: 3, square: [1, 2], sails: ['kosatky', 'vratiplachta'] },
  'qlod': { masts: 3, square: [1, 2], sails: ['kosatky', 'vratiplachta'] },
  'galeona': { masts: 3, square: [1, 2], sails: ['kosatky', 'latina_3'] },
  'radova': { masts: 3, square: [1, 2, 3], sails: ['kosatky', 'vratiplachta'] },
  'radova-albion': { masts: 3, square: [1, 2, 3], sails: ['kosatky', 'vratiplachta'] },
  'corona': { masts: 3, square: [1, 2, 3], sails: ['kosatky', 'vratiplachta'] },
  'galera': { masts: 2, square: [], sails: ['latina_1', 'latina_2'], extra: ['vesla_L', 'vesla_P'] },
  'pevnost': { masts: 0, square: [], sails: [] },
}

/** Hra sahá na uzly modelu podle jména; nový export je nesmí potichu ztratit. */
describe('modely lodí z Blenderu', () => {
  it('každá třída má svůj model a nikdo si nepůjčuje fregatu', () => {
    expect(Object.keys(SHIP_CLASSES).filter(id => !MODELS[id])).toEqual([])
    expect(Object.keys(MODELS).filter(id => MODELS[id].file.startsWith('fregata')).sort()).toEqual(['frigate-albion', 'frigate-castilla'])
    // sdílet smí jen briga: stejná loď pod dvěma vlajkami
    const files = Object.entries(MODELS).filter(([id]) => id !== 'brig-pirate').map(([, m]) => m.file)
    expect(new Set(files).size).toBe(files.length)
  })

  it('piráti se poznají podle třídy, ostatní podle strany', () => {
    expect(faction('player', 'brig-albion')).toBe('albion')
    expect(faction('enemy', 'liner-castilla')).toBe('castilla')
    expect(faction('enemy', 'brig-pirate')).toBe('pirat')
    expect(faction('enemy', 'galley-corsair')).toBe('pirat')
    expect(faction('neutral', 'merch')).toBe('kupec')
  })

  it('ozdoby mají figuru a znak pro všechny tři strany', () => {
    const m = new Model('ozdoby')
    for (const s of ['albion', 'castilla', 'pirat']) for (const k of ['figura', 'znak']) expect(m.node(`${k}_${s}`)?.mesh, `${k}_${s}`).toBeDefined()
    expect(m.broken()).toBe(0)
    expect(statSync(file('ozdoby')).size).toBeLessThanOrEqual(200_000)
  })

  for (const { file: name, len, beam } of new Map(Object.values(MODELS).map(m => [m.file, m])).values()) {
    const guns = Object.entries(MODELS).filter(([, m]) => m.file === name).map(([id]) => SHIP_CLASSES[id].gunsPerBroadside)
    for (const lod of ['', '-lod']) {
      describe(name + lod, () => {
        const m = new Model(name + lod), rig = RIG[name]

        it('drží limit velikosti (1,2 MB zblízka, 200 kB zjednodušená)', () => {
          expect(existsSync(file(name + lod))).toBe(true)
          expect(statSync(file(name + lod)).size).toBeLessThanOrEqual(lod ? 200_000 : 1_200_000)
        })

        it('má povinné uzly a plachty s nadouváním', () => {
          const furled = (s: string): string => (s === 'kosatky' ? 'kosatky_svinute' : `${s}_svinuta`)
          const want = ['trup', 'vlajka', 'stihaci_prid', 'stihaci_zad', ...(rig.masts ? ['plamenec'] : []), ...(rig.extra ?? []),
            ...Array.from({ length: rig.masts }, (_, i) => [`stezen_${i + 1}`, `rahna_${i + 1}`]).flat(),
            ...rig.square.flatMap(i => [`plachty_${i}`, `svinute_${i}`]), ...rig.sails.flatMap(s => [s, furled(s)])]
          expect(want.filter(n => !m.node(n))).toEqual([])
          for (const n of [...rig.square.map(i => `plachty_${i}`), ...rig.sails]) {
            const mesh = m.node(n)!.mesh
            expect(mesh, n).toBeDefined()
            expect(m.g.meshes[mesh!].primitives.map(p => p.targets?.length), n).toEqual([1])
          }
          // s padlým stěžněm musí jít celá jeho takeláž
          for (const i of rig.square) expect(m.parentOf(`plachty_${i}`)).toBe(`rahna_${i}`)
          for (let i = 1; i <= rig.masts; i++) expect(m.parentOf(`rahna_${i}`)).toBe(`stezen_${i}`)
          for (const s of rig.sails) expect(m.parentOf(s), s).toMatch(/^stezen_/)
        })

        it('má tolik děl na bok, kolik jich pálí v simulaci, seřazených od přídě', () => {
          for (const s of ['L', 'P']) {
            const n = m.g.nodes.filter(x => x.name.startsWith(`delo_${s}_`)).length
            for (const want of guns) expect(n).toBe(want)
            const p = Array.from({ length: n }, (_, i) => m.pos(`delo_${s}_${pad(i + 1)}`))
            for (const [i, q] of p.entries()) {
              expect(Math.sign(q[2])).toBe(s === 'P' ? 1 : -1)
              if (i) expect(q[0]).toBeLessThan(p[i - 1][0])
            }
          }
        })

        it('má příď na +X, sedí na hladině a odpovídá zapsaným rozměrům', () => {
          expect(m.pos('stihaci_prid')[0]).toBeGreaterThan(5)
          expect(m.pos('stihaci_zad')[0]).toBeLessThan(-5)
          const b = m.box('trup')
          expect(b.min[1]).toBeLessThan(-1); expect(b.max[1]).toBeGreaterThan(2)
          expect(b.max[0] - b.min[0]).toBeGreaterThan(len * 0.95)
          expect(b.max[2] - b.min[2]).toBeGreaterThan(beam * 0.95)
          if (rig.masts) expect(b.max[0]).toBeGreaterThan(-b.min[0])   // čelen (u galéry ostruha) přečnívá příď
        })

        it('nemá NaN ani nekonečna', () => { expect(m.broken()).toBe(0) })
      })
    }
  }
})
