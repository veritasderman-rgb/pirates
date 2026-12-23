/**
 * Zavaděč: podle volby hráče (?r=3d, která se zapamatuje, nebo uložený přepínač) stáhne 2D, nebo 3D
 * renderer a teprve pak spustí hru. Když 3D nejde načíst nebo chybí WebGL,
 * hra naběhne ve 2D.
 */
import { setRenderer } from './ui/active-renderer'

const want3d = (): boolean => {
  const q = new URLSearchParams(location.search).get('r')
  if (q) {
    // hra mezi misemi přechází na čistou adresu; bez uložení by se 3D z odkazu ztratilo
    try { localStorage.setItem('r3d', q === '3d' ? '1' : '0') } catch { /* ignore */ }
    return q === '3d'
  }
  try { return localStorage.getItem('r3d') === '1' } catch { return false }
}

const hasWebGL = (): boolean => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  } catch { return false }
}

async function boot(): Promise<void> {
  let ok = false
  if (want3d() && hasWebGL()) {
    try {
      setRenderer((await import('./ui/plot3d')).Plot3D, true)
      ok = true
    } catch (e) { console.warn('3D se nenačetlo, jedu ve 2D', e) }
  }
  if (!ok) setRenderer((await import('./ui/plot')).TacticalPlot, false)
  await import('./main')
}
void boot()
