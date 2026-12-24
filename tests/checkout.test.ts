import { describe, expect, it } from 'vitest'
import { safeOrigin, safePath } from '../api/create-checkout'

describe('návratová adresa po platbě', () => {
  it('drží se hostu požadavku', () => {
    expect(safeOrigin('https://weathergage.io', 'weathergage.io')).toBe('https://weathergage.io')
    expect(safeOrigin('https://jinde.example', 'weathergage.io')).toBe('https://weathergage.io')
    expect(safeOrigin(undefined, 'weathergage.io')).toBe('https://weathergage.io')
    expect(safeOrigin('nesmysl', 'weathergage.io')).toBe('https://weathergage.io')
  })
  it('přijme jen cestu v rámci webu', () => {
    expect(safePath('/')).toBe('/')
    expect(safePath('/hra/')).toBe('/hra/')
    for (const p of ['//jinde.example', '@jinde.example', '/?a=1', '/#x', '/\\\\x', 5, '']) expect(safePath(p)).toBe('/')
  })
})
