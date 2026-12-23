/**
 * Mobilní UX vrstva — aktivuje se jen na dotykových telefonech (nebo přes
 * ?ui=mobile). Sdílí simulaci i renderer s desktopem; nahrazuje jen HUD a
 * ovládání. Filozofie: mapa je hra, text → infografika. Žádné dlouhé popisky,
 * jen barevné ikonové ukazatele, palcová lišta akcí a bublinové hlášky.
 */
import type { Hud, PanelAction, UiState } from './panels'
import { namedInText, speakerName } from './panels'
import type { Renderer } from './renderer'
import type { ShipState, SimState, ShotType } from '../sim/types'
import { put } from './dom'
import { SHIP_CLASSES } from '../data/defs'
import { weatherGage, rakeAvailable, bestBroadside, bestChaser } from '../sim/weapons'
import { boardingOdds } from '../sim/surrender'
import { BOARD_RANGE } from '../sim/constants'
import { dist } from '../sim/vec'
import { t, tp } from '../i18n/core'

export type DeviceTier = 'phone' | 'tablet' | 'desktop'

/**
 * Vrstva UX podle zařízení. Telefon → infografický dotykový HUD; tablet (iPad)
 * → bohaté desktopové panely, ale s dotykovou úpravou (větší terče, gesta);
 * desktop → panely a myš. Přepínatelné přes ?ui=phone|mobile / tablet / desktop.
 * Práh: dotykový ukazatel a kratší strana < 700 px = telefon, jinak tablet.
 */
export function deviceTier(): DeviceTier {
  const q = new URLSearchParams(location.search).get('ui')
  if (q === 'mobile' || q === 'phone') return 'phone'
  if (q === 'tablet') return 'tablet'
  if (q === 'desktop') return 'desktop'
  if (!matchMedia('(pointer: coarse)').matches) return 'desktop'
  return Math.min(window.innerWidth, window.innerHeight) < 700 ? 'phone' : 'tablet'
}

/** Telefon = infografický dotykový HUD (jinak panely). */
export function isMobileUX(): boolean { return deviceTier() === 'phone' }

const esc = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

/** 0..1 → barva (červená → jantar → zelená). */
const gaugeCol = (v: number): string => v > 0.66 ? '#5cc98a' : v > 0.33 ? '#d8b24f' : '#e0603a'

const SHOT_ICON: Record<ShotType, string> = { round: '⚫', chain: '⛓', grape: '🔴' }
const SHOT_TAG: Record<ShotType, string> = { round: 'hull', chain: 'sails', grape: 'crew' } // t() při renderu

/** Malý svislý ukazatel: ikona + barevný sloupec (bez textu). */
function pip(icon: string, v: number, title: string): string {
  const h = Math.round(Math.max(0, Math.min(1, v)) * 100)
  return `<div class="mh-pip" title="${title}"><div class="mh-pipbar"><i style="height:${h}%;background:${gaugeCol(v)}"></i></div>`
    + `<span class="mh-pipi">${icon}</span></div>`
}

/** Kompas větru: kruh + šipka směru (kam vane) + uzly. */
function windDial(dir: number, kn: number): string {
  const deg = Math.round(-dir * 90 / Math.PI) * 2 // po 2°, svět y nahoru → obrazovka
  return `<div class="mh-wind"><svg viewBox="-12 -12 24 24" width="34" height="34">`
    + `<circle r="11" class="mh-wind-c"/>`
    + `<g transform="rotate(${deg})"><path d="M9 0 L-4 -5 L-1 0 L-4 5 Z" class="mh-wind-a"/></g>`
    + `</svg><span class="mh-wind-kn">${kn}</span></div>`
}

/** Prstenec šance (0..1) — SVG kruh s dash. */
function ring(v: number, label: string, cls: string): string {
  const R = 13, C = 2 * Math.PI * R, on = Math.round(C * Math.max(0, Math.min(1, v)))
  return `<div class="mh-ring ${cls}"><svg viewBox="-16 -16 32 32" width="34" height="34">`
    + `<circle r="${R}" class="mh-ring-bg"/>`
    + `<circle r="${R}" class="mh-ring-fg" stroke-dasharray="${on} ${C - on}" transform="rotate(-90)"/>`
    + `</svg><span class="mh-ring-t">${label}</span></div>`
}

const COACH_KEY = 'pirates.mobileCoach'

export class MobileHud implements Hud {
  private root: HTMLElement
  private top: HTMLElement
  private status: HTMLElement
  private target: HTMLElement
  private actions: HTMLElement
  private toasts: HTMLElement
  private sheet: HTMLElement
  private sheetMode: 'own' | 'target' | null = null
  private lastState: SimState | null = null
  private lastUi: UiState | null = null
  private lastBuzz = 0
  private coachShown = false

  constructor(private onAction: (a: PanelAction) => void) {
    document.body.classList.add('mobile')
    this.root = document.createElement('div')
    this.root.id = 'mhud'
    this.root.innerHTML =
      '<div id="mh-top"></div><div id="mh-status"></div><div id="mh-toasts"></div>'
      + '<div id="mh-target"></div><div id="mh-actions"></div>'
      + '<div id="mh-sheet"></div>'
    document.body.appendChild(this.root)
    this.top = this.root.querySelector('#mh-top')!
    this.status = this.root.querySelector('#mh-status')!
    this.target = this.root.querySelector('#mh-target')!
    this.actions = this.root.querySelector('#mh-actions')!
    this.toasts = this.root.querySelector('#mh-toasts')!
    this.sheet = this.root.querySelector('#mh-sheet')!
    const handler = (e: Event): void => {
      const t = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null
      if (t && !t.hasAttribute('disabled')) {
        e.preventDefault(); this.buzz(8, false); this.onAction(t.dataset.act as PanelAction)
      }
    }
    for (const el of [this.top, this.target, this.actions]) el.addEventListener('pointerdown', handler)
    // ťuknutí na infografiku vlastní lodi / cíle → detailní list s čísly
    this.status.addEventListener('pointerdown', e => { e.preventDefault(); this.openSheet('own') })
    this.target.addEventListener('pointerdown', e => {
      if ((e.target as HTMLElement).closest('.mh-t-main')) { e.preventDefault(); this.openSheet('target') }
    })
    // list se zavírá ťuknutím na pozadí nebo křížek
    this.sheet.addEventListener('pointerdown', e => {
      if ((e.target as HTMLElement).closest('[data-sheet="close"]')) { e.preventDefault(); this.closeSheet() }
    })
  }

  render(state: SimState, ui: UiState): void {
    this.lastState = state; this.lastUi = ui
    // legenda ikon až u prvního BĚŽÍCÍHO snímku boje (ne na mapě/briefingu);
    // po dobu čtení pozastavíme simulaci a po „Got it“ ji zase rozjedeme
    if (!this.coachShown && ui.compression > 0) {
      this.coachShown = true
      if (this.maybeCoach()) this.onAction('comp-0')
    }
    this.renderTop(state, ui)
    this.renderStatus(state, ui)
    this.renderTarget(state, ui)
    this.renderActions(state, ui)
    this.pumpHaptics(state)
    this.pumpToasts(state)
    if (this.sheetMode) this.renderSheet(state, ui)
  }

  private renderTop(state: SimState, ui: UiState): void {
    const kn = Math.round(state.wind.speed * 1.94)
    const running = ui.compression > 0
    const speeds = [1, 2, 4]
    const spd = speeds.map(s =>
      `<button data-act="comp-${s}" class="mh-sp ${ui.compression === s ? 'on' : ''}">${s}×</button>`).join('')
    const m = Math.floor(state.t / 60), sec = Math.floor(state.t % 60)
    const objs = state.objectives.map(o => {
      const mk = o.state === 'done' ? '■' : o.state === 'failed' ? '✗' : '□'
      return `<div class="mh-obj ${o.state}">${mk} ${esc(o.text)}</div>`
    }).join('')
    // každý díl zvlášť: tikající čas a vítr nesmí přestavovat tlačítka vedle
    if (!this.top.firstChild) this.top.innerHTML = '<span></span><span class="mh-time"></span><span class="mh-spd"></span><span></span><div class="mh-objs"></div>'
    const [play, time, speed, wind, goals] = [...this.top.children]
    put(play, `<button data-act="comp-${running ? 0 : 1}" class="mh-play">${running ? '❚❚' : '▶'}</button>`)
    put(time, `${m}:${sec.toString().padStart(2, '0')}`)
    put(speed, spd)
    put(wind, windDial(state.wind.dir, kn))
    put(goals, objs)
  }

  private renderStatus(state: SimState, ui: UiState): void {
    const sh = state.ships.find(s => s.id === ui.selectedId)
    if (!sh) { put(this.status, ''); return }
    const def = SHIP_CLASSES[sh.classId]
    const hp = sh.hullMax ?? def?.hullPoints ?? 100
    const ss = sh.subsystems
    const guns = (ss.gunsPort + ss.gunsStbd) / 2
    put(this.status,
      pip('🛡', sh.hull / hp, t('hull')) + pip('⛵', ss.rigging, t('rigging')) + pip('🧭', ss.rudder, t('rudder'))
      + pip('💥', guns, t('Guns')) + pip('👥', ss.crew, t('crew')) + pip('🚩', sh.morale, t('morale')))
  }

  private renderTarget(state: SimState, ui: UiState): void {
    const tgt = ui.targetId !== null ? state.ships.find(s => s.id === ui.targetId) : undefined
    if (!tgt || tgt.destroyed) { put(this.target, ''); return }
    const con = state.contacts.player.find(c => c.shipId === tgt.id)
    const known = !!(con && con.idQuality >= 1)
    // živá data (trup, gage, rake, šance) jen u aktuálně viditelného a
    // identifikovaného cíle — u ztraceného (memory) kontaktu senzory drží jen
    // poslední polohu, ne aktuální stav, tak ho nesmíme prozrazovat
    const live = !!(con && con.idQuality >= 1 && !con.memory) && tgt.side !== 'player'
    const hp = tgt.hullMax ?? SHIP_CLASSES[tgt.classId]?.hullPoints ?? 100
    const flag = state.ships.find(s => s.doctrine === 'player' && !s.destroyed)
    const bits: string[] = []
    if (flag && live) {
      const gage = weatherGage(flag.pos, tgt.pos, state.wind.dir)
      bits.push(`<span class="mh-t-ic ${gage > 0.55 ? 'on' : gage < 0.3 ? 'bad' : ''}" title="weather gage">⚑</span>`)
      bits.push(`<span class="mh-t-ic ${rakeAvailable(flag, tgt) ? 'on' : ''}" title="raking">🎯</span>`)
    }
    const badge = tgt.boarded ? '⚓' : tgt.surrendered ? '⚑' : ''
    const oddsRing = flag && live && !tgt.surrendered
      ? ring(boardingOdds(flag, tgt), `${Math.round(boardingOdds(flag, tgt) * 100)}%`,
          dist(flag.pos, tgt.pos) <= BOARD_RANGE ? 'near' : '')
      : ''
    const body = live
      ? `<div class="mh-t-bar"><i style="width:${Math.round(Math.max(0, tgt.hull / hp) * 100)}%"></i></div>`
        + `<div class="mh-t-ics">${bits.join('')}</div>`
      : `<div class="mh-t-lost">${t(con?.memory ? 'contact lost' : 'unidentified')}</div>`
    put(this.target,
      `<div class="mh-t-main"><div class="mh-t-name">${esc(known ? tgt.name : t('Unknown contact'))} ${badge}</div>`
      + body + `</div>`
      + oddsRing)
  }

  private renderActions(state: SimState, ui: UiState): void {
    const sh = state.ships.find(s => s.id === ui.selectedId)
    if (!sh || sh.side !== 'player') { put(this.actions, ''); return }
    const def = SHIP_CLASSES[sh.classId]
    const auto = sh.fireControl.mode === 'auto'
    const hasTgt = ui.targetId !== null
    const tgt = hasTgt ? state.ships.find(s => s.id === ui.targetId) : undefined
    // FIRE když nese nabitý bok, nebo (v honičce) nabité stíhací dělo podél osy
    const bearSide = tgt && !tgt.destroyed ? bestBroadside(sh, tgt) : null
    const broadsideReady = bearSide === 'port' ? sh.reloadPort <= 0
      : bearSide === 'stbd' ? sh.reloadStbd <= 0 : false
    const chaseEnd = tgt && !tgt.destroyed && !bearSide ? bestChaser(sh, tgt) : null
    const chaseReady = chaseEnd === 'bow' ? sh.reloadBow <= 0
      : chaseEnd === 'stern' ? sh.reloadStern <= 0 : false
    const canFire = broadsideReady || chaseReady
    const btn = (act: PanelAction, icon: string, label: string, on = false, dis = false): string =>
      `<button data-act="${act}" class="mh-btn ${on ? 'on' : ''}" ${dis ? 'disabled' : ''}>`
      + `<span class="mh-bi">${icon}</span><span class="mh-bl">${label}</span></button>`
    // výzva a boarding mají stálé místo; dřív se objevily až s cílem a posunuly celou lištu
    const foe = !!tgt && tgt.side !== 'player' && !tgt.destroyed
    const ctx = btn('demand', '⚑', t('surr'), false, !foe || !!tgt?.surrendered)
      + btn('board', '⚓', t('Board').toLowerCase(), false, !foe || !!tgt?.boarded)
    put(this.actions,
      btn('toggle-sails', '⛵', t('sails'), sh.sailsUp)
      + btn('toggle-oars', '🚣', t('oars'), sh.oaring, !def?.canRow)
      + btn('shot-cycle', SHOT_ICON[ui.shot], t(SHOT_TAG[ui.shot]))
      + btn('fire', '🔥', t('FIRE'), false, !canFire)
      + btn('toggle-auto', auto ? '🎯' : '✋', t(auto ? 'auto' : 'hold'), auto)
      + ctx)
  }

  private openSheet(mode: 'own' | 'target'): void {
    this.sheetMode = mode
    // skořápku postavíme JEN jednou — snapshoty (à 50 ms) pak přepisují pouhá
    // čísla uvnitr, takže se úvodní animace nerestartuje a scroll listu drží
    this.sheet.innerHTML =
      `<div class="mh-sh-bd" data-sheet="close"></div>`
      + `<div class="mh-sh-card"><div class="mh-sh-body"></div>`
      + `<button class="mh-sh-x" data-sheet="close">${t('Close')}</button></div>`
    this.sheet.classList.add('open')
    if (this.lastState && this.lastUi) this.renderSheet(this.lastState, this.lastUi)
  }

  private closeSheet(): void {
    this.sheetMode = null
    this.sheet.classList.remove('open')
    this.sheet.innerHTML = ''
  }

  /** Aktualizuje jen čísla v otevřeném listu (skořápka + animace + scroll zůstávají). */
  private renderSheet(state: SimState, ui: UiState): void {
    const body = this.sheet.querySelector('.mh-sh-body')
    if (!body) return
    put(body, this.sheetMode === 'target'
      ? this.buildTargetSheet(state, ui)
      : this.buildOwnSheet(state, ui))
  }

  /** Řádek listu: štítek + hodnota, volitelně barevný proužek dle podílu. */
  private row(label: string, value: string, frac?: number): string {
    const bar = frac === undefined ? ''
      : `<div class="mh-sh-bar"><i style="width:${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%;`
        + `background:${gaugeCol(frac)}"></i></div>`
    return `<div class="mh-sh-row"><span class="mh-sh-l">${esc(label)}</span>`
      + `<span class="mh-sh-v">${esc(value)}</span></div>${bar}`
  }

  private buildOwnSheet(state: SimState, ui: UiState): string {
    const sh = state.ships.find(s => s.id === ui.selectedId)
    if (!sh) return `<div class="mh-sh-h">${t('No ship')}</div>`
    const def = SHIP_CLASSES[sh.classId]
    const hp = sh.hullMax ?? def?.hullPoints ?? 100
    const ss = sh.subsystems
    const kn = Math.round(Math.hypot(sh.vel.x, sh.vel.y) * 1.94)
    const pct = (v: number): string => `${Math.round(v * 100)}%`
    return `<div class="mh-sh-h">${esc(t(def?.name ?? sh.name))}</div>`
      + this.row(t('Hull'), `${Math.round(sh.hull)} / ${Math.round(hp)}`, sh.hull / hp)
      + this.row(t('Rigging'), pct(ss.rigging), ss.rigging)
      + this.row(t('Rudder'), pct(ss.rudder), ss.rudder)
      + this.row(t('Guns (port)'), pct(ss.gunsPort), ss.gunsPort)
      + this.row(t('Guns (stbd)'), pct(ss.gunsStbd), ss.gunsStbd)
      + this.row(t('Crew'), pct(ss.crew), ss.crew)
      + this.row(t('Morale'), pct(sh.morale), sh.morale)
      + this.row(t('Ammo'), `${sh.ammo}`)
      + this.row(t('Speed'), `${kn} kn`)
      + this.row(t('Sails'), t(sh.sailsUp ? 'set' : 'furled'))
      + (def?.canRow ? this.row(t('Oars'), t(sh.oaring ? 'out' : 'shipped')) : '')
  }

  private buildTargetSheet(state: SimState, ui: UiState): string {
    const tgt = ui.targetId !== null ? state.ships.find(s => s.id === ui.targetId) : undefined
    if (!tgt) return `<div class="mh-sh-h">${t('No target')}</div>`
    const con = state.contacts.player.find(c => c.shipId === tgt.id)
    const known = !!(con && con.idQuality >= 1)
    const live = !!(con && con.idQuality >= 1 && !con.memory) && tgt.side !== 'player'
    const def = SHIP_CLASSES[tgt.classId]
    const hp = tgt.hullMax ?? def?.hullPoints ?? 100
    const flag = state.ships.find(s => s.doctrine === 'player' && !s.destroyed)
    const head = `<div class="mh-sh-h">${esc(known ? tgt.name : t('Unknown contact'))}</div>`
    if (!live) {
      return head + `<div class="mh-sh-note">${t(con?.memory ? 'Contact lost — last known position only.' : 'Not yet identified.')}</div>`
    }
    const gage = flag ? weatherGage(flag.pos, tgt.pos, state.wind.dir) : 0
    const rng = flag ? Math.round(dist(flag.pos, tgt.pos)) : 0
    const odds = flag && !tgt.surrendered ? boardingOdds(flag, tgt) : 0
    return head
      + (known ? this.row(t('Class'), t(def?.name ?? tgt.classId)) : '')
      + this.row(t('Hull'), `${Math.round(Math.max(0, tgt.hull / hp) * 100)}%`, tgt.hull / hp)
      + this.row(t('Range'), `${rng} m`)
      + (flag ? this.row(t('Weather gage'), `${Math.round(gage * 100)}%`, gage) : '')
      + (flag ? this.row(t('Raking'), t(rakeAvailable(flag, tgt) ? 'yes — aligned' : 'no')) : '')
      + (flag && !tgt.surrendered ? this.row(t('Boarding odds'), `${Math.round(odds * 100)}%`, odds) : '')
      + (tgt.surrendered ? this.row(t('Status'), t('surrendered')) : '')
  }

  /** První spuštění na telefonu → jednorázová legenda ikon. Vrací true, když se zobrazila. */
  private maybeCoach(): boolean {
    let seen = false
    try { seen = localStorage.getItem(COACH_KEY) === '1' } catch { /* private mode */ }
    if (seen) return false
    const legend: [string, string][] = [
      ['🛡', t('Hull')], ['⛵', t('Rigging / sails')], ['🧭', t('Rudder')], ['💥', t('Guns')],
      ['👥', t('Crew')], ['🚩', t('Morale')], ['⚑', t('Weather gage')], ['🎯', t('Raking line')],
      ['🔥', t('Fire the ready guns')], ['⚓', t('Board')],
    ]
    const rows = legend.map(([i, t]) => `<div class="mh-co-row"><span>${i}</span><b>${esc(t)}</b></div>`).join('')
    const el = document.createElement('div')
    el.id = 'mh-coach'
    el.innerHTML =
      `<div class="mh-co-card"><div class="mh-co-h">${t('Quick guide')}</div>`
      + `<div class="mh-co-sub">${t('Bars fill green→red as things break. Tap your bars or the target to see full numbers.')}</div>`
      + `<div class="mh-co-grid">${rows}</div>`
      + `<button class="mh-co-ok">${t('Got it')}</button></div>`
    el.querySelector('.mh-co-ok')!.addEventListener('pointerdown', e => {
      e.preventDefault()
      try { localStorage.setItem(COACH_KEY, '1') } catch { /* ignore */ }
      el.remove()
      this.onAction('comp-1') // dočteno → rozjet simulaci na 1×
    })
    this.root.appendChild(el)
    return true
  }

  /** Krátká vibrace na dotyk/výstřel/zásah — hmatová zpětná vazba (throttled). */
  private buzz(ms: number, throttle = true): void {
    if (typeof navigator === 'undefined' || !navigator.vibrate) return
    const now = typeof performance !== 'undefined' ? performance.now() : 0
    if (throttle && now - this.lastBuzz < 90) return
    this.lastBuzz = now
    try { navigator.vibrate(ms) } catch { /* not supported */ }
  }

  /** Nové sim události → hmatová odezva: náš výstřel krátce, potopení silněji.
   * Každý snapshot nese jen NOVÉ události (worker po odeslání state.events
   * vyprázdní), takže projdeme celou dávku; potopení má přednost před výstřelem. */
  private pumpHaptics(state: SimState): void {
    let sink = false, shot = false
    for (const e of state.events) {
      if (e.kind === 'shipDestroyed') sink = true
      else if (e.kind === 'gunFire' && e.side === 'player') shot = true
    }
    if (sink) this.buzz(40, false)
    else if (shot) this.buzz(14)
  }

  /** Nové události → mizející bubliny (nahrazuje textový log). */
  private pumpToasts(state: SimState): void {
    for (const e of state.events) {
      if (!e.text) continue
      if (e.kind === 'ballMiss' || e.kind === 'ballHit' || e.kind === 'gunFire') continue
      const div = document.createElement('div')
      div.className = `mh-toast ${e.speaker ? 'comm' : ''}`
      if (e.speaker && !namedInText(e.text)) {
        const who = document.createElement('b')
        who.textContent = `${e.as ?? speakerName(e.speaker)}: `
        div.appendChild(who)
      }
      div.append(e.text)
      this.toasts.appendChild(div)
      const el = div
      // delší věta potřebuje víc času na přečtení
      const ms = Math.max(3200, Math.min(9000, e.text.length * 55))
      setTimeout(() => { el.style.opacity = '0' }, ms)
      setTimeout(() => { el.remove() }, ms + 600)
    }
    while (this.toasts.childElementCount > 4) this.toasts.removeChild(this.toasts.firstChild!)
  }
}

/**
 * Dotyková gesta dvěma prsty: sevření = zoom, a ve 3D navíc zkroucení = otočení
 * kamery a společný tah = posun. Jednoprsté tažení (2D posun, 3D otáčení)
 * i tap/dvojklep řeší pointer-event vrstva plotu a controlleru.
 */
export class TouchInput {
  private pinchD = 0
  private angle = 0
  private mid = { x: 0, y: 0 }
  /** posun a otočení naskočí až po zřetelném pohybu, jinak by zoom utrhl kameru od lodi */
  private pan = false
  private twist = 0

  constructor(private canvas: HTMLCanvasElement, private plot: Renderer) {
    canvas.style.touchAction = 'none'
    canvas.addEventListener('touchstart', e => this.onStart(e), { passive: false })
    canvas.addEventListener('touchmove', e => this.onMove(e), { passive: false })
    canvas.addEventListener('touchend', e => this.onEnd(e), { passive: false })
    canvas.addEventListener('touchcancel', e => this.onEnd(e), { passive: false })
  }

  private read(e: TouchEvent): { d: number; a: number; x: number; y: number } {
    const a = e.touches[0], b = e.touches[1]
    return {
      d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      a: Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX),
      x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2,
    }
  }

  private onStart(e: TouchEvent): void {
    if (e.touches.length < 2) return
    e.preventDefault()
    const g = this.read(e)
    this.pinchD = g.d; this.angle = g.a; this.mid = { x: g.x, y: g.y }
    this.pan = false; this.twist = 0
  }

  private onMove(e: TouchEvent): void {
    if (e.touches.length < 2 || this.pinchD <= 0) return
    e.preventDefault()
    const g = this.read(e)
    if (g.d > 0) { this.plot.zoomStep(g.d / this.pinchD); this.pinchD = g.d }
    if (!this.plot.orbit) return
    let da = g.a - this.angle
    if (da > Math.PI) da -= 2 * Math.PI
    else if (da < -Math.PI) da += 2 * Math.PI
    this.angle = g.a
    if (Math.abs(this.twist) > 0.09) this.plot.orbit(da, 0)
    else this.twist += da
    const dx = g.x - this.mid.x, dy = g.y - this.mid.y
    if (this.pan || Math.hypot(dx, dy) > 28) {
      if (this.pan) this.plot.panByScreen(dx, dy)
      this.pan = true
      this.mid = { x: g.x, y: g.y }
    }
  }

  private onEnd(e: TouchEvent): void {
    if (e.touches.length < 2) this.pinchD = 0
  }
}
