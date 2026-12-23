import { describe, it, expect } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

interface Gltf { nodes: { name: string; mesh?: number; children?: number[] }[]; meshes: { primitives: { targets?: unknown[] }[] }[] }
const file = (n: string): string => resolve(__dirname, '../public/models', n)
const read = (n: string): Gltf => {
  const b = readFileSync(file(n))
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as Gltf
}

/** Hra sahá na uzly modelu podle jména; nový export je nesmí potichu ztratit. */
describe('modely lodí z Blenderu', () => {
  it('drží limity velikosti (1,2 MB zblízka, 200 kB zjednodušená)', () => {
    expect(statSync(file('fregata.glb')).size).toBeLessThanOrEqual(1_200_000)
    expect(statSync(file('fregata-lod.glb')).size).toBeLessThanOrEqual(200_000)
  })

  for (const f of ['fregata.glb', 'fregata-lod.glb']) {
    it(`${f}: má ráhna, plachty s nadouváním, vlajku a 13 děl na bok`, () => {
      const g = read(f), names = new Set(g.nodes.map(n => n.name))
      const chybi = ['trup', 'vlajka', 'plamenec', 'vratiplachta_svinuta', 'kosatky_svinute',
        ...[1, 2, 3].flatMap(i => [`stezen_${i}`, `rahna_${i}`, `svinute_${i}`]),
        ...Array.from({ length: 13 }, (_, i) => String(i + 1).padStart(2, '0')).flatMap(i => [`delo_L_${i}`, `delo_P_${i}`]),
      ].filter(n => !names.has(n))
      expect(chybi).toEqual([])
      for (const n of ['plachty_1', 'plachty_2', 'plachty_3', 'kosatky', 'vratiplachta']) {
        const node = g.nodes.find(x => x.name === n)
        expect(node?.mesh, n).toBeDefined()
        expect(g.meshes[node!.mesh!].primitives[0].targets?.length, n).toBe(1)
      }
    })
  }
})
