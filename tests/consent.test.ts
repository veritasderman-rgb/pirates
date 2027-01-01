import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// gtag.js čte z dataLayer jen objekty `arguments`. Příkaz vložený jako pole
// tiše přeskočí, takže by se GA načetla, ale nikdy nic nezměřila.
beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_GA_ID', 'G-TEST000000')
  vi.stubEnv('PROD', true)
  const store = new Map<string, string>([['pirates.cookieConsent.v1', 'granted']])
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
  vi.stubGlobal('window', { addEventListener: () => {} })
  vi.stubGlobal('document', { createElement: () => ({}), head: { appendChild: () => {} } })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('příkazy pro gtag jdou do dataLayer jako arguments, ne jako pole', async () => {
  const { initAnalytics } = await import('../src/ui/consent')
  initAnalytics()
  const layer = (window as unknown as { dataLayer: IArguments[] }).dataLayer
  expect(layer.map((x) => x[0])).toEqual(['consent', 'js', 'config'])
  for (const x of layer) expect(Object.prototype.toString.call(x)).toBe('[object Arguments]')
  expect(layer[2][1]).toBe('G-TEST000000')
})
