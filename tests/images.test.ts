import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { SHIP_CLASSES } from '../src/data/defs'
import { MODELS } from '../src/ui/three/ship-model'

describe('obrázky', () => {
  it('každá třída lodi má obrázek do karty a detailu', () => {
    for (const id of Object.keys(MODELS)) { expect(SHIP_CLASSES[id], id).toBeTruthy(); expect(existsSync(`public/img/ship-${id}.webp`), id).toBe(true) }
  })
  it('seznam misí s videem odpovídá souborům', () => {
    const list = [...readFileSync('src/main.ts', 'utf8').match(/BRIEF_VIDEOS = new Set\(\[(.*?)\]/)![1].matchAll(/'(\w+)'/g)].map(m => `brief-${m[1]}.mp4`)
    expect(readdirSync('public/video').filter(f => f.startsWith('brief-')).sort()).toEqual(list.sort())
  })
  it('soubory zmíněné v kódu existují a žádný obrázek nemá přes 300 kB', () => {
    for (const f of readFileSync('src/main.ts', 'utf8').matchAll(/'((?:ship|scene)-[\w-]+\.(?:jpg|webp|png))'/g)) expect(existsSync(`public/img/${f[1]}`), f[1]).toBe(true)
    for (const f of readdirSync('public/img')) if (!f.startsWith('icon-')) expect(statSync(`public/img/${f}`).size, f).toBeLessThan(300_000)
  })
})
