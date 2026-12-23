/**
 * Bootstrap UI: bridge → plot → panely → controller. Briefing na start
 * (pauza), výběr misí, win/lose overlay dle outcome.
 */
import { SimBridge } from './worker/bridge'
import { createRenderer, rendererIs3d } from './ui/active-renderer'
import { Panels, esc, fmtTime, type Hud } from './ui/panels'
import { deviceTier, MobileHud, TouchInput } from './ui/mobile'
import { UIController } from './ui/input'
import { AudioManager } from './ui/audio'
import { SCENARIOS } from './data/missions'
import { CAMPAIGN_INTRO, DEFEAT_GENERIC, MISSION_STORY } from './data/story'
import { scoreMission } from './sim/score'
import { loadProfile, saveProfile, modsFrom, computeReward, upgradeCost, UPGRADE_DEFS, UP_ORDER, SHIPYARD, shipEntry, shipCondition, isDamaged, repairCost, canSailOwn, prefersOwn, type PrizeShip, type UpKey } from './data/profile'
import { choiceAfter, choiceById, type Choice } from './data/choices'
import { prepareScenario } from './data/prepare'
import { conditionOf, settleEscort, settlePending, takePrizes } from './data/prizes'
import { debriefHtml, decisionsHtml, escortCardHtml, fleetClick, fleetHtml, mountChoice, mountPrizes } from './ui/aftermath'
import { CAMPAIGN_NODES, CAMPAIGN_ISLES, isMissionUnlocked, isPaidMission } from './data/campaign'
import { isOwned, applyOwnDevFlag, isDevOwned, saveLicense, PAYWALL_ENABLED, STORE_PRICE_LABEL, UNLOCK_PERKS } from './data/entitlement'
import { buildSkirmish, SKIRMISH_PLAYER_SHIPS, SKIRMISH_ENEMY_SHIPS, WEATHER_LABEL, MAP_LABEL, type SkirmishOptions, type Weather, type SkirmishMap } from './data/skirmish'
import { SHIP_CLASSES } from './data/defs'
import { initLang, setLang, t, activeLang } from './i18n'
import { analyticsConfigured, initAnalytics, openConsentSettings, refreshConsentBanner } from './ui/consent'
import { tp } from './i18n/core'
import { cinemaOn, setCinema } from './ui/three/director'
import type { Scenario, SimState } from './sim/types'

// jazyk co nejdřív — všechno UI včetně panelů se kreslí až po tomhle.
// Není to konstanta: vstupní karta (showEntry) ho může přepnout ještě dřív,
// než se vykreslí první overlay, takže se nikde nemusí přenačítat stránka.
let uiLang = initLang()

// GA4 + lišta souhlasu — až po initLang(), ať je lišta ve správném jazyce.
initAnalytics()

const canvas = document.getElementById('plot') as HTMLCanvasElement

// renderer vybral a stáhl boot.ts (three.js se tahá jen při zapnutém 3D);
// přepínač jen přenačte stránku s tím druhým
const bridge = new SimBridge()
const plot = createRenderer(canvas)
const use3d = rendererIs3d()

const rBtn = document.createElement('button')
rBtn.id = 'r-toggle'
rBtn.textContent = use3d ? '2D' : '3D'
rBtn.title = 'Switch renderer (2D Canvas ↔ 3D WebGL)'
rBtn.style.cssText = 'position:absolute;top:6px;right:120px;z-index:9'
rBtn.addEventListener('click', () => {
  localStorage.setItem('r3d', use3d ? '0' : '1')
  // ?r= v adrese má přednost před uloženou volbou — bez smazání by přepínač nic nezměnil
  const u = new URL(location.href)
  u.searchParams.delete('r')
  if (u.href === location.href) location.reload()
  else location.href = u.href
})
document.body.appendChild(rBtn)
// telefon → samostatný infografický dotykový HUD; tablet (iPad) → bohaté
// desktopové panely, ale s dotykovou úpravou (.tablet: větší terče + gesta);
// desktop → panely a myš. Sim i renderer zůstávají sdílené.
const tier = deviceTier()
const mobile = tier === 'phone'
const touch = tier !== 'desktop'
if (tier === 'tablet') document.body.classList.add('tablet')
if (use3d) document.body.classList.add('r3d')
if (use3d && mobile) {
  // telefon nemá navigační pad: pohled shora dostane vlastní tlačítko
  const b = document.createElement('button')
  b.id = 'cam-top'; b.textContent = '🗺'; b.title = t('View from above')
  b.addEventListener('click', () => plot.toggleTop?.())
  document.getElementById('app')!.appendChild(b)
}
const hud: Hud = mobile
  ? new MobileHud(a => controller.handleAction(a))
  : new Panels(
    document.getElementById('topbar')!,
    document.getElementById('hud-left')!,
    document.getElementById('hud-right')!,
    document.getElementById('hud-bottom')!,
    document.getElementById('hud-log')!,
    a => controller.handleAction(a),
  )
const controller = new UIController(bridge, plot, hud, canvas)
// dotyková gesta (pinch-zoom, dvojklep na vycentrování) na telefonu i tabletu
if (touch) new TouchInput(canvas, plot)

// kapitánský profil (dublony + upgrady) — nese se mezi misemi (localStorage)
let profile = loadProfile()
// okno zavřené na obrazovce výsledku: nerozhodnutá kořist se prodá
if (settlePending(profile)) saveProfile(profile)

// DEV: odemknutí všech misí pro testování. `?unlock=all` zapne (a uloží, takže
// platí i po přenačtení), `?unlock=off` vypne. Neovlivňuje odměny ani postup.
const UNLOCK_KEY = 'pirates.unlockAll'
{
  const u = new URLSearchParams(location.search).get('unlock')
  try {
    if (u === 'all') localStorage.setItem(UNLOCK_KEY, '1')
    else if (u === 'off' || u === '0') localStorage.removeItem(UNLOCK_KEY)
  } catch { /* ignore */ }
}
const allUnlocked = ((): boolean => { try { return localStorage.getItem(UNLOCK_KEY) === '1' } catch { return false } })()

// paywall: jednorázové odemčení celé hry. `?own=1` je vývojářský přepínač pro
// testování placeného obsahu bez platby (obdoba ?unlock=all). DEV odemčení misí
// zároveň uděluje vlastnictví, ať tester může placené mise skutečně hrát.
// Dokud je PAYWALL_ENABLED false (hra ve vývoji), je vše odemčené a skirmish
// otevřený — žádné zámky ani store; skirmish zůstává dostupný.
applyOwnDevFlag(location.search)
const owned = (): boolean => !PAYWALL_ENABLED || allUnlocked || isOwned()

/** třída lodi, kterou na misi přiděluje admiralita (= loď hráče ve scénáři) */
const commissionShip = (id: string): string =>
  SCENARIOS[id]?.ships.find(s => s.doctrine === 'player')?.classId ?? profile.flagship

/** hráč pluje vlastní lodí (opotřebení se ukládá jen jí), jinak tou přidělenou */
let sailingOwn = false
/** loď se mění v už otevřeném briefingu — nové 'ready' ho nesmí otevřít znovu */
let keepBriefing = false
/** scénář kampaně, jak odešel do workeru (anglicky; jména kořisti) */
let sentScenario: Scenario | null = null

const startMission = (id: string, own = prefersOwn(profile.flagship, commissionShip(id))): void => {
  sailingOwn = own && canSailOwn(profile.flagship, commissionShip(id))
  // vylepšení (děla, posádka…) platí pro obě lodi, opotřebení jen pro vlastní
  const ownShip = sailingOwn ? { flagshipClass: profile.flagship, condition: shipCondition(profile, profile.flagship) } : {}
  // do scénáře se promítnou dřívější rozhodnutí a zajatá loď, která jde s hráčem
  sentScenario = prepareScenario(SCENARIOS[id], {
    decisions: profile.decisions, escort: profile.prizes.find(s => s.id === profile.escort),
  })
  bridge.start(sentScenario, { upgrades: modsFrom(profile.up), ...ownShip, lang: uiLang })
}

// skirmish: hotový scénář se posílá přímo do workeru; žádné kampaňové upgrady
// ani opotřebení (čistý, férový souboj s vybranou lodí). Poslední drží REPLAY.
let lastSkirmish: Scenario | null = null
const startSkirmish = (sc: Scenario): void => { lastSkirmish = sc; sailingOwn = false; bridge.start(sc, { lang: uiLang }) }

const audio = new AudioManager()
audio.setMenuMode(true)
window.addEventListener('pointerdown', () => audio.unlock(), { once: false })

// navigační pad — posun/zoom mapy bez myši (klik i podržení)
const navpad = document.getElementById('navpad')
const NAV: Record<string, () => void> = {
  up: () => plot.panByScreen(0, 110),
  down: () => plot.panByScreen(0, -110),
  left: () => plot.panByScreen(110, 0),
  right: () => plot.panByScreen(-110, 0),
  in: () => plot.zoomStep(1.18),
  out: () => plot.zoomStep(1 / 1.18),
  center: () => plot.recenter(),
  rl: () => plot.orbit?.(-0.07, 0),
  rr: () => plot.orbit?.(0.07, 0),
  top: () => plot.toggleTop?.(),
}
let navTimer = 0
const stopNav = (): void => { if (navTimer) { clearInterval(navTimer); navTimer = 0 } }
navpad?.addEventListener('pointerdown', e => {
  const b = (e.target as HTMLElement).closest('[data-nav]') as HTMLElement | null
  if (!b) return
  e.preventDefault()
  const fn = NAV[b.dataset.nav ?? '']
  if (!fn) return
  fn()
  if (b.dataset.nav !== 'center' && b.dataset.nav !== 'top') { stopNav(); navTimer = window.setInterval(fn, 55) }
})
window.addEventListener('pointerup', stopNav)
window.addEventListener('pointercancel', stopNav)
navpad?.addEventListener('pointerleave', stopNav)

let outcomeShown = false
let currentMissionId = ''

function overlay(html: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'overlay'
  el.innerHTML = `<div class="box">${html}</div>`
  document.body.appendChild(el)
  return el
}

function firstSentence(t: string): string {
  const i = t.indexOf('.')
  return i >= 0 ? t.slice(0, i + 1) : t
}

/**
 * Úvodní scéna mise — soubor v public/img/ (i s příponou). Ke každé scéně smí
 * existovat i rozpohybovaná smyčka public/video/brief-<mise>.mp4 (viz
 * scripts/shots.mjs); chybí-li, zůstane vidět obrázek.
 */
const MISSION_SCENES: Record<string, string> = {
  mission00: 'ship-sloop-albion.webp',
  mission01: 'scene-merchantman-mist.jpg',
  mission02: 'scene-convoy-defence.jpg',
  mission03: 'scene-gundeck-broadside.jpg',
  mission04: 'scene-coastal-fortress.jpg',
  mission05: 'scene-pirate-sloop-storm.jpg',
  mission06: 'scene-castilian-frigate-storm.jpg',
  mission07: 'scene-fireship-night.jpg',
  mission08: 'scene-moonlit-chase.jpg',
  mission09: 'scene-fortress-bombardment.jpg',
  mission10: 'scene-silver-galleon.jpg',
  mission11: 'scene-castilian-three-decker.jpg',
  side01: 'scene-port-unloading.jpg',
  side02: 'scene-rescue-dawn.jpg',
}

/** Obrázky ostatních obrazovek (public/img/); chybějící se prostě neukáže. */
const SCREEN_IMG = {
  entry: 'scene-frigate-duel.jpg',
  map: 'scene-war-council.jpg',
  port: 'scene-careening-beach.jpg',
  store: 'scene-heavy-frigate-overcast.jpg',
  skirmish: 'scene-frigate-duel.jpg',
  win: 'scene-prize-black-flag.jpg',
  lose: 'scene-damaged-frigate-dusk.jpg',
}

const menuImg = (file: string): string =>
  `<img class="menu-img" src="img/${esc(file)}" alt="" onerror="this.remove()">`

/**
 * Scéna briefingu: rozpohybovaná smyčka s obrázkem jako posterem. Video běží
 * potichu (jinak by ho autoplay politika nepustila) a dokola. Poster drží
 * obrázek, dokud se klip nenačte — a `wireBriefMedia` ho nechá napevno, když
 * video chybí. Hra tak vypadá dobře i bez vygenerovaných videí.
 */
/** mise s rozpohybovaným briefingem (public/video/brief-*.mp4) */
const BRIEF_VIDEOS = new Set(['mission01', 'mission02', 'mission03'])
const briefMedia = (missionId: string): string => {
  const scene = MISSION_SCENES[missionId]
  if (!scene) return ''
  if (!BRIEF_VIDEOS.has(missionId)) return `<img class="brief-img" src="img/${esc(scene)}" alt="" onerror="this.remove()">`
  return `<video class="brief-video" poster="img/${esc(scene)}" src="video/brief-${esc(missionId)}.mp4"`
    + ` autoplay muted loop playsinline></video>`
}

/** Chybí-li klip, vymění video za statický obrázek (aby nezůstal prázdný rám). */
function wireBriefMedia(el: HTMLElement): void {
  const v = el.querySelector<HTMLVideoElement>('video.brief-video')
  if (!v) return
  v.addEventListener('error', () => {
    const img = document.createElement('img')
    img.className = 'brief-img'
    img.src = v.poster
    img.alt = ''
    v.replaceWith(img)
  })
  // autoplay může selhat i u ztlumeného videa — poster pak zůstane jako obrázek
  void v.play().catch(() => { /* poster stačí */ })
}

/**
 * Vstupní karta — úplně první obrazovka hry. Nabízí dvě cesty dovnitř, každou
 * ve svém jazyce: **ENTER** (anglicky) a **VSTUP** (česky). Volba rovnou
 * nastaví jazyk celé hry, takže se nikde nemusí přenačítat stránka.
 *
 * Kliknutí je zároveň to uživatelské gesto, které prohlížeč vyžaduje, než
 * pustí zvuk — díky němu může úvodní film rozjet komentář i hudbu naplno.
 */
function showEntry(onDone: () => void): void {
  const el = document.createElement('div')
  el.className = 'entry'
  const btn = (lang: 'en' | 'cs', label: string, note: string): string =>
    `<button data-lang="${lang}" class="${uiLang === lang ? 'on' : ''}">${label}<small>${note}</small></button>`
  el.innerHTML =
    `<img class="entry-art" src="img/${SCREEN_IMG.entry}" alt="" onerror="this.remove()">`
    + `<div class="entry-box">`
    + `<h1>PIRATES</h1>`
    + `<div class="entry-sub">The Halcyon Archipelago · Souostroví Halcyon</div>`
    + `<div class="entry-actions">${btn('en', 'ENTER', 'English')}${btn('cs', 'VSTUP', 'Česky')}</div>`
    + `</div>`
  document.body.appendChild(el)

  el.querySelectorAll<HTMLButtonElement>('button[data-lang]').forEach(b =>
    b.addEventListener('click', () => {
      const lang = b.dataset.lang as 'en' | 'cs'
      // pořadí je důležité: jazyk musí být nastavený DŘÍV, než se vykreslí
      // první overlay — ten už si texty přeloží sám přes t()
      setLang(lang)
      uiLang = lang
      // lišta se souhlasem vznikla ještě před touhle volbou — přepsat texty
      refreshConsentBanner()
      try { document.documentElement.lang = lang } catch { /* ignore */ }
      audio.unlock()   // kliknutí je to gesto, na které čeká autoplay
      el.remove()
      onDone()
    }))
}

/**
 * Úvodní film (public/video/intro.mp4). Hraje se při prvním spuštění hry, pak
 * už jen na vyžádání z mapy (nebo přes `?intro=1`). Komentář vypravěče je
 * zapečený ve videu a je VŽDY anglicky, i v české verzi hry.
 *
 * Zvuk musí povolit uživatel (autoplay politika), takže když prohlížeč
 * přehrání odmítne, ukáže se tlačítko „přehrát". Chybějící soubor přeskočíme.
 */
const INTRO_SEEN_KEY = 'pirates.introSeen'
const introSeen = (): boolean => {
  try { return localStorage.getItem(INTRO_SEEN_KEY) === '1' } catch { return true }
}

function showIntro(onDone: () => void): void {
  const el = document.createElement('div')
  el.className = 'intro'
  el.innerHTML = `<video playsinline preload="auto" src="video/intro.mp4"></video>`
    + `<div class="intro-title">PIRATES</div>`
    + `<button class="intro-skip">${t('SKIP ▸')}</button>`
  document.body.appendChild(el)
  const video = el.querySelector('video')!
  const title = el.querySelector('.intro-title')!

  audio.setIntroMode(true)
  let finished = false
  const finish = (): void => {
    if (finished) return
    finished = true
    try { localStorage.setItem(INTRO_SEEN_KEY, '1') } catch { /* ignore */ }
    video.pause()
    el.remove()
    audio.setIntroMode(false)
    onDone()
  }
  el.querySelector('.intro-skip')!.addEventListener('click', finish)
  video.addEventListener('ended', finish)
  video.addEventListener('error', finish)   // film chybí → rovnou na mapu
  // titul hry naskočí na závěrečné stmívačce
  video.addEventListener('timeupdate', () => {
    if (video.duration && video.currentTime > video.duration - 3) title.classList.add('on')
  })
  video.play().catch(() => {
    // autoplay se zvukem zakázán → nech uživatele film spustit klepnutím
    const play = document.createElement('button')
    play.className = 'intro-play'
    play.textContent = t('▶ WATCH THE INTRO')
    play.addEventListener('click', () => { play.remove(); void video.play().catch(finish) })
    el.appendChild(play)
  })
}

function showCampaignMap(): void {
  // hráč odešel z výsledku bez odpovědi → nejdřív rozhodnutí, pak mapa
  const open = profile.openChoice && choiceById(profile.openChoice)
  if (open) {
    const el = overlay(`<div id="choice"></div><button id="btn-choice" disabled>${t('CAMPAIGN MAP')}</button>`)
    const go = el.querySelector<HTMLButtonElement>('#btn-choice')!
    mountChoice(el.querySelector('#choice')!, profile, open, () => { saveProfile(profile); go.disabled = false })
    go.addEventListener('click', () => { el.remove(); showCampaignMap() })
    return
  }
  const cleared = new Set(profile.cleared)
  const byId = new Map(CAMPAIGN_NODES.map(n => [n.id, n]))
  const avail = (n: typeof CAMPAIGN_NODES[number]): boolean =>
    allUnlocked || isMissionUnlocked(n.id, profile.cleared)
  // stav uzlu: done → paid (postup OK, ale za paywallem) → open → locked (postup)
  const nodeState = (n: typeof CAMPAIGN_NODES[number]): 'done' | 'paid' | 'open' | 'locked' =>
    cleared.has(n.id) ? 'done'
      : !avail(n) ? 'locked'
      : isPaidMission(n.id) && !owned() ? 'paid'
      : 'open'

  const isles = CAMPAIGN_ISLES.map(i => `<circle cx="${i.x}" cy="${i.y}" r="${i.r}" class="cm-isle"/>`).join('')
  const routes = CAMPAIGN_NODES.filter(n => n.requires).map(n => {
    const a = byId.get(n.requires!)!, b = n
    const st = nodeState(n)
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="cm-route ${st}${n.optional ? ' opt' : ''}"/>`
  }).join('')
  let mainNo = 0
  const nodes = CAMPAIGN_NODES.map(n => {
    const sc = SCENARIOS[n.id]; if (!sc) return ''
    const num = n.optional ? '★' : `${++mainNo}`
    const st = nodeState(n)
    const badge = cleared.has(n.id) ? '✔' : st === 'paid' ? '🔒' : num
    // klikací jsou dostupné (open/paid); zamčené postupem ne. Paid vede do storu.
    const attr = st !== 'locked' ? ` data-mission="${esc(n.id)}" data-paid="${st === 'paid' ? '1' : '0'}"` : ''
    return `<g class="cm-node ${st}${n.optional ? ' opt' : ''}"${attr} transform="translate(${n.x},${n.y})">`
      + `<circle r="19" class="cm-c"/><text class="cm-num" y="5">${badge}</text>`
      + `<text class="cm-title" y="37">${esc(t(sc.title))}</text></g>`
  }).join('')
  // „jsi tady" — první nesplněný dostupný uzel (kam plout dál), jinak poslední
  const next = CAMPAIGN_NODES.find(n => !cleared.has(n.id) && avail(n))
    ?? CAMPAIGN_NODES[CAMPAIGN_NODES.length - 1]
  const marker = `<g transform="translate(${next.x},${next.y - 34})" class="cm-you">`
    + `<text class="cm-you-i" y="0">⛵</text><text class="cm-you-t" y="15">${t('you are here')}</text></g>`

  const flagName = t(SHIP_CLASSES[profile.flagship]?.name ?? profile.flagship)
  const el = overlay(
    `<h1>PIRATES</h1>`
    + `<img class="menu-img slim" src="img/${SCREEN_IMG.map}" alt="" onerror="this.remove()">`
    + `<div class="brief story">${esc(firstSentence(t(CAMPAIGN_INTRO)))}</div>`
    + `<div class="cm-bar"><span>${t('Treasury:')} <b>${profile.money} 🪙</b></span>`
    + `<span>${t('Flagship:')} <b>${esc(flagName)}</b></span>`
    + `<button id="btn-port">${t('🛠 PORT — shipyard & outfitting').replace('&', '&amp;')}</button>`
    + `<button id="btn-skirmish"${owned() ? '' : ' class="cm-locked-feat"'}>${t('⚔ Skirmish')}${owned() ? '' : ' 🔒'}</button>`
    + (owned() ? '' : `<button id="btn-store" class="cm-buy">${esc(tp('🔓 Unlock full game — {p}', { p: STORE_PRICE_LABEL }))}</button>`)
    + `<button id="btn-intro" title="${esc(t('Play the opening film again'))}">🎬 ${t('Intro')}</button>`
    + `<button id="btn-lang" title="Language / Jazyk">🌐 ${uiLang === 'cs' ? 'English' : 'Česky'}</button>`
    + (analyticsConfigured() ? `<button id="btn-cookies">🍪 ${t('Cookies')}</button>` : '')
    + `</div>`
    + `<div class="cm-wrap"><svg viewBox="0 0 1000 600" class="cm-map">${isles}${routes}${nodes}${marker}</svg></div>`
    + (allUnlocked ? `<div class="fc-hint" style="color:#e8c874">${t('🔓 DEV: all missions unlocked (append ')}<b>?unlock=off</b>${t(' to the URL to restore normal progression).')}</div>` : '')
    + `<div class="fc-hint">${t('Click a port (node) = set sail on the mission. A cleared mission (✔) unlocks the next. Cleared ones can be replayed (smaller reward). At port, buy a new hull or upgrade the one you have.')}</div>`
    // licence CC BY 4.0 vyžaduje uvést autora
    + `<div class="fc-hint" style="opacity:.65;font-size:11px">Palm trees: <a href="https://sketchfab.com/3d-models/palm-trees-55690379305145488e20afb05fc687e6" target="_blank" rel="noopener" style="color:inherit">YadroGames (Erroratten)</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener" style="color:inherit">CC BY 4.0</a>, modified</div>`)
  el.querySelector('.box')!.classList.add('wide')
  el.querySelector('#btn-port')!.addEventListener('click', () => { el.remove(); showOutfitting() })
  el.querySelector('#btn-store')?.addEventListener('click', () => { el.remove(); showStore() })
  el.querySelector('#btn-intro')!.addEventListener('click', () => { el.remove(); showIntro(showCampaignMap) })
  // přepínač jazyka — uloží volbu a přenačte stránku (nejjednodušší konzistentní stav)
  el.querySelector('#btn-lang')!.addEventListener('click', () => {
    setLang(uiLang === 'cs' ? 'en' : 'cs')
    location.href = location.pathname
  })
  // souhlas s cookies jde kdykoli změnit i odvolat
  el.querySelector('#btn-cookies')?.addEventListener('click', () => openConsentSettings())
  // skirmish je placený obsah: bez vlastnictví vede tlačítko do storu
  el.querySelector('#btn-skirmish')!.addEventListener('click', () => { el.remove(); owned() ? showSkirmish() : showStore() })
  el.querySelectorAll<SVGGElement>('g[data-mission]').forEach(g =>
    g.addEventListener('click', () => {
      // placený uzel (za paywallem) vede do storu, ostatní rovnou vyplouvají
      if (g.dataset.paid === '1') { el.remove(); showStore() }
      else { el.remove(); startMission(g.dataset.mission!) }
    }))
}

/**
 * Store — jednorázové odemčení celé hry (kampaň 5+, ★ odbočky, skirmish).
 * Buy → serverless /api/create-checkout → přesměrování na Stripe. Restore →
 * e-mail → /api/restore. Bez /api (lokální preview) tlačítka hlásí chybu; pro
 * test placeného obsahu lokálně použij ?own=1.
 */
function showStore(): void {
  const perks = UNLOCK_PERKS.map(p => `<li>${esc(t(p))}</li>`).join('')
  const el = overlay(
    `<h1>${t('UNLOCK THE FULL GAME')}</h1>`
    + menuImg(SCREEN_IMG.store)
    + `<div class="brief story">${t('Four missions in, the war for the Halcyon Archipelago is only beginning. One payment opens the rest of the campaign and the skirmish sandbox — forever.')}</div>`
    + `<div class="store-price">${esc(STORE_PRICE_LABEL)} <span class="dim">${t('· one-time')}</span></div>`
    + `<ul class="store-perks">${perks}</ul>`
    + (isDevOwned() ? `<div class="fc-hint" style="color:#e8c874">🔓 DEV: ownership simulated via <b>?own=1</b> (append <b>?own=off</b> to restore the paywall).</div>` : '')
    + `<div id="store-msg" class="store-msg"></div>`
    + `<div class="store-actions">`
    + `<button id="btn-buy">${esc(tp('🔓 Buy — {p}', { p: STORE_PRICE_LABEL }))}</button>`
    + `<button id="btn-restore">${t('Restore purchase')}</button>`
    + `<button id="btn-store-back">${t('← Back to map')}</button>`
    + `</div>`)
  const msg = el.querySelector('#store-msg') as HTMLElement
  const setMsg = (t: string, bad = false): void => { msg.textContent = t; msg.className = `store-msg ${bad ? 'bad' : 'ok'}` }

  el.querySelector('#btn-buy')!.addEventListener('click', async () => {
    setMsg(t('Opening secure checkout…'))
    try {
      const res = await fetch('/api/create-checkout', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ origin: location.origin, path: location.pathname }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as { url?: string }
      if (data.url) location.href = data.url
      else throw new Error('no checkout url')
    } catch {
      setMsg(t('Checkout is unavailable here (needs the deployed server). Locally, append ?own=1 to test.'), true)
    }
  })

  el.querySelector('#btn-restore')!.addEventListener('click', async () => {
    const email = prompt(t('Enter the email you purchased with:'))?.trim()
    if (!email) return
    setMsg(t('Looking up your purchase…'))
    try {
      const res = await fetch('/api/restore', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json() as { token?: string; error?: string }
      if (res.ok && data.token) {
        saveLicense({ token: data.token, email, issuedAt: Date.now() })
        setMsg(t('Purchase restored — the full game is unlocked!'))
        setTimeout(() => { el.remove(); showCampaignMap() }, 900)
      } else {
        setMsg(data.error || t('No purchase found for that email.'), true)
      }
    } catch {
      setMsg(t('Restore is unavailable here (needs the deployed server).'), true)
    }
  })

  el.querySelector('#btn-store-back')!.addEventListener('click', () => { el.remove(); showCampaignMap() })
}

/**
 * Skirmish — nastavení volné bitvy (placený obsah). Hráč zvolí loď, nepřítele,
 * počet, počasí a mapu; z toho se sestaví ad-hoc scénář a spustí. Determinismus:
 * seed z voleb, takže REPLAY dá stejnou bitvu.
 */
function showSkirmish(): void {
  const opts: SkirmishOptions = {
    playerClass: SKIRMISH_PLAYER_SHIPS.includes(profile.flagship) ? profile.flagship : SKIRMISH_PLAYER_SHIPS[0],
    enemyClass: SKIRMISH_ENEMY_SHIPS[0],
    enemyCount: 2, weather: 'breeze', map: 'open',
  }
  const el = overlay('')
  const box = el.querySelector('.box') as HTMLElement
  box.classList.add('wide')
  const shipCard = (id: string, sel: boolean, group: 'pc' | 'ec'): string => {
    const def = SHIP_CLASSES[id]
    return `<button class="sk-ship ${sel ? 'on' : ''}" data-${group}="${esc(id)}">`
      + `<b>${esc(t(def?.name ?? id))}</b>`
      + `<span class="sk-s">${tp('{n}/side · hull {h}', { n: def?.gunsPerBroadside ?? '?', h: def?.hullPoints ?? '?' })}</span></button>`
  }
  const draw = (): void => {
    const players = SKIRMISH_PLAYER_SHIPS.map(id => shipCard(id, opts.playerClass === id, 'pc')).join('')
    const enemies = SKIRMISH_ENEMY_SHIPS.map(id => shipCard(id, opts.enemyClass === id, 'ec')).join('')
    const counts = [1, 2, 3, 4].map(n => `<button class="sk-opt ${opts.enemyCount === n ? 'on' : ''}" data-count="${n}">${n}</button>`).join('')
    const weathers = (['calm', 'breeze', 'storm'] as Weather[]).map(w =>
      `<button class="sk-opt ${opts.weather === w ? 'on' : ''}" data-weather="${w}">${esc(t(WEATHER_LABEL[w]))}</button>`).join('')
    const maps = (['open', 'islands', 'reef'] as SkirmishMap[]).map(m =>
      `<button class="sk-opt ${opts.map === m ? 'on' : ''}" data-map="${m}">${esc(t(MAP_LABEL[m]))}</button>`).join('')
    box.innerHTML = `<h1>${t('SKIRMISH')}</h1>`
      + menuImg(SCREEN_IMG.skirmish)
      + `<div class="hint">${t('A free battle on your terms — pick your ship, the enemy squadron, the weather and the ground, then fight. No campaign upgrades: a clean duel.')}</div>`
      + `<h2>${t('Your ship')}</h2><div class="sk-grid">${players}</div>`
      + `<h2>${t('Enemy ship')}</h2><div class="sk-grid">${enemies}</div>`
      + `<h2>${t('Enemy squadron')}</h2><div class="sk-row">${counts}</div>`
      + `<h2>${t('Weather')}</h2><div class="sk-row">${weathers}</div>`
      + `<h2>${t('Ground')}</h2><div class="sk-row">${maps}</div>`
      + `<div style="margin-top:16px"><button id="btn-fight" class="sk-fight">${t('⚔ BATTLE')}</button> `
      + `<button id="btn-sk-back">${t('← Back to map')}</button></div>`
    box.querySelectorAll<HTMLButtonElement>('[data-pc]').forEach(b =>
      b.addEventListener('click', () => { opts.playerClass = b.dataset.pc!; draw() }))
    box.querySelectorAll<HTMLButtonElement>('[data-ec]').forEach(b =>
      b.addEventListener('click', () => { opts.enemyClass = b.dataset.ec!; draw() }))
    box.querySelectorAll<HTMLButtonElement>('[data-count]').forEach(b =>
      b.addEventListener('click', () => { opts.enemyCount = Number(b.dataset.count); draw() }))
    box.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach(b =>
      b.addEventListener('click', () => { opts.weather = b.dataset.weather as Weather; draw() }))
    box.querySelectorAll<HTMLButtonElement>('[data-map]').forEach(b =>
      b.addEventListener('click', () => { opts.map = b.dataset.map as SkirmishMap; draw() }))
    box.querySelector('#btn-fight')!.addEventListener('click', () => { el.remove(); startSkirmish(buildSkirmish(opts)) })
    box.querySelector('#btn-sk-back')!.addEventListener('click', () => { el.remove(); showCampaignMap() })
  }
  draw()
}

/** Přístav — nákup trvalých upgradů vlajkové lodi za dublony. */
function showOutfitting(): void {
  const el = overlay('')
  const box = el.querySelector('.box') as HTMLElement
  const stat = (label: string, v: string): string => `<span class="sy-stat">${label} <b>${v}</b></span>`
  const draw = (): void => {
    // ---- loděnice: nákup / výběr trupu vlajkové lodi ----
    const ships = SHIPYARD.map(e => {
      const def = SHIP_CLASSES[e.classId]; if (!def) return ''
      const owned = profile.fleet.includes(e.classId)
      const active = profile.flagship === e.classId
      const canBuy = !owned && profile.money >= e.price
      const stats = stat(t('hull'), `${def.hullPoints}`) + stat(t('guns/side'), `${def.gunsPerBroadside}`)
        + stat(t('range'), `${def.gunRange} m`) + (def.canRow ? stat(t('oars'), t('yes')) : '')
      const action = active ? `<span class="mdesc ok">${t('⚓ you command this ship')}</span>`
        : owned ? `<button data-pick="${esc(e.classId)}">${t('Command this ship')}</button>`
        : `<button data-hull="${esc(e.classId)}" ${canBuy ? '' : 'disabled'}>${tp('Buy — {p} 🪙', { p: e.price })}</button>`
      return `<div class="mrow sy-ship ${active ? 'active' : ''}">`
        + `<div class="row"><b>${esc(t(def.name))}</b>${owned && !active ? ` <span class="dim">${t('(in the shipyard)')}</span>` : ''}</div>`
        + `<div class="sy-stats">${stats}</div>`
        + `<div class="mdesc">${esc(t(e.blurb))}</div>${action}</div>`
    }).join('')
    // ---- vylepšení stávající lodi ----
    const rows = UP_ORDER.map(k => {
      const d = UPGRADE_DEFS[k], lvl = profile.up[k], maxed = lvl >= d.max
      const cost = maxed ? 0 : upgradeCost(k, lvl)
      const can = !maxed && profile.money >= cost
      const pips = '●'.repeat(lvl) + '○'.repeat(d.max - lvl)
      const bonus = Math.round(lvl * d.per * 100)
      return `<div class="mrow"><div class="row"><b>${esc(t(d.name))}</b> <span class="dim">${pips}${bonus ? ` (+${bonus}%)` : ''}</span></div>`
        + `<div class="mdesc">${esc(t(d.desc))}</div>`
        + (maxed ? `<div class="mdesc ok">${t('✔ MAX')}</div>`
          : `<button data-buy="${k}" ${can ? '' : 'disabled'}>${tp('Buy lvl {n} — {c} 🪙', { n: lvl + 1, c: cost })}</button>`)
        + `</div>`
    }).join('')
    // ---- oprava: vlajková loď se opotřebuje mezi misemi, tady se careenuje ----
    const flagName = t(SHIP_CLASSES[profile.flagship]?.name ?? profile.flagship)
    const cond = shipCondition(profile, profile.flagship)
    const cbar = (label: string, v: number): string => {
      const pct = Math.round(Math.max(0, Math.min(1, v)) * 100)
      const col = v > 0.66 ? '#5cc98a' : v > 0.33 ? '#d8b24f' : '#e0603a'
      return `<div class="cond-row"><span>${label}</span>`
        + `<span class="cond-bar"><i style="width:${pct}%;background:${col}"></i></span></div>`
    }
    const rcost = repairCost(cond)
    const repairHtml = `<h2>${t('Repair & careen').replace('&', '&amp;')}</h2>`
      + `<div class="mrow"><div class="row"><b>${esc(flagName)}</b> ${t('— condition')}</div>`
      + cbar(t('hull'), cond.hull) + cbar(t('rigging'), cond.rigging) + cbar(t('rudder'), cond.rudder)
      + cbar(t('port guns'), cond.gunsPort) + cbar(t('stbd guns'), cond.gunsStbd) + cbar(t('crew'), cond.crew)
      + (isDamaged(cond)
        ? `<div class="mdesc">${t('Battle damage carries between missions — patch her up before she sails again.')}</div>`
          + `<button data-repair="1" ${profile.money >= rcost ? '' : 'disabled'}>${tp('Repair to full — {c} 🪙', { c: rcost })}</button>`
        : `<div class="mdesc ok">${t('✔ fully repaired — she\'s ready for sea')}</div>`)
      + `</div>`
    box.innerHTML = `<h1>${t('PORT')}</h1>`
      + menuImg(SCREEN_IMG.port)
      + `<div class="score"><div class="stot">${t('Treasury:')} <b>${profile.money} 🪙</b></div></div>`
      + `<div class="hint">${t('Spend doubloons on a <b>stronger hull</b> (shipyard), <b>upgrades</b> for the one you command, or <b>repairs</b> after a hard fight. Upgrades and damage both carry through the campaign.')} ${t('The Admiralty lends you a ship for every commission; your own replaces her when it is at least as strong.')}</div>`
      + `<h2>${t('Shipyard — flagship')}</h2>${ships}`
      + repairHtml
      + `<div id="fleet">${fleetHtml(profile)}</div>`
      + `<h2>${t('Flagship outfitting')}</h2>${rows}`
      + decisionsHtml(profile)
      + `<div style="margin-top:12px"><button id="btn-back">${t('← BACK TO MAP')}</button></div>`
    box.querySelectorAll<HTMLButtonElement>('button[data-hull]').forEach(b =>
      b.addEventListener('click', () => {
        const c = b.dataset.hull!, e = shipEntry(c)
        if (e && !profile.fleet.includes(c) && profile.money >= e.price) {
          profile.money -= e.price; profile.fleet.push(c); profile.flagship = c; saveProfile(profile); draw()
        }
      }))
    box.querySelectorAll<HTMLButtonElement>('button[data-pick]').forEach(b =>
      b.addEventListener('click', () => {
        const c = b.dataset.pick!
        if (profile.fleet.includes(c)) { profile.flagship = c; saveProfile(profile); draw() }
      }))
    box.querySelectorAll<HTMLButtonElement>('button[data-buy]').forEach(b =>
      b.addEventListener('click', () => {
        const k = b.dataset.buy as UpKey, lvl = profile.up[k], cost = upgradeCost(k, lvl)
        if (lvl < UPGRADE_DEFS[k].max && profile.money >= cost) {
          profile.money -= cost; profile.up[k] = lvl + 1; saveProfile(profile); draw()
        }
      }))
    box.querySelector<HTMLButtonElement>('button[data-repair]')?.addEventListener('click', () => {
      const cost = repairCost(shipCondition(profile, profile.flagship))
      if (profile.money >= cost) {
        profile.money -= cost; delete profile.condition[profile.flagship]; saveProfile(profile); draw()
      }
    })
    box.querySelector('#fleet')!.addEventListener('click', e => {
      if (fleetClick(profile, e.target as HTMLElement)) { saveProfile(profile); draw() }
    })
    box.querySelector('#btn-back')!.addEventListener('click', () => { el.remove(); showCampaignMap() })
  }
  draw()
}

/**
 * Karta „na čem pluješ": loď přidělená admiralitou a vedle ní vlastní, pokud
 * je na misi dost silná. Skirmish má loď vybranou předem, kartu nemá.
 */
function shipCardHtml(sc: Scenario): string {
  const need = commissionShip(sc.id), own = profile.flagship
  const shipName = sc.ships.find(s => s.doctrine === 'player')?.name ?? ''
  const eligible = canSailOwn(own, need)
  const card = (mine: boolean, cls: string): string => {
    const def = SHIP_CLASSES[cls]
    const cond = mine ? shipCondition(profile, own) : null
    const note = !mine ? t('Assigned by the Admiralty, fit for sea. Damage is on the crown.')
      : !isDamaged(cond!) ? t('Your own ship. Damage carries over to the next mission.')
      : tp('Your own ship, unrepaired — hull at {p} %.', { p: Math.round(cond!.hull * 100) })
    return `<button class="ship-card ${sailingOwn === mine ? 'on' : ''}" data-own="${mine ? '1' : '0'}">`
      + `<img src="img/ship-${esc(cls)}.webp" alt="" onerror="this.remove()">`
      + `<span><b>${esc(t(def?.name ?? cls))}</b>`
      + `<small>${tp('{n}/side · hull {h}', { n: def?.gunsPerBroadside ?? '?', h: def?.hullPoints ?? '?' })}</small>`
      + `<small>${esc(note)}</small></span></button>`
  }
  return `<h3 class="ship-pick-h">${esc(tp('You sail aboard {s}', { s: shipName }))}</h3>`
    + `<div class="ship-pick">${card(false, need)}${eligible ? card(true, own) : ''}</div>`
    + (eligible ? '' : `<div class="hint">${esc(tp('Your own {s} stays in port — too light for this commission. Your upgrades sail with you all the same.', { s: t(SHIP_CLASSES[own]?.name ?? own) }))}</div>`)
    + escortCardHtml(sc, profile)
}

function showBriefing(sc: Scenario): void {
  const prolog = MISSION_STORY[sc.id]?.prolog && t(MISSION_STORY[sc.id].prolog!)
  const el = overlay(
    briefMedia(sc.id)
    + `<h2>${esc(sc.title)}</h2>`
    + (prolog ? `<div class="brief story">${esc(prolog)}</div>` : '')
    + `<div class="brief">${esc(sc.briefing)}</div>`
    + (sc.notes?.length ? `<div class="notes"><h3>${t('Since you last put to sea')}</h3>${sc.notes.map(n => `<p>${esc(n)}</p>`).join('')}</div>` : '')
    + (sc.id === 'skirmish' ? '' : `<div id="ship-pick">${shipCardHtml(sc)}</div>`)
    + (touch
      ? `<div class="hint">${t(use3d
        ? 'Controls: tap your own ship = select · tap a target = lock on · tap water = set course · <b>drag = turn and tilt the camera</b> · <b>two fingers = zoom, twist and pan</b> · <b>double-tap = centre</b> · <b>🗺 = view from above</b>.'
        : 'Controls: tap your own ship = select · tap a target = lock on · tap water = set course · <b>drag = pan</b> · <b>pinch = zoom</b> · <b>double-tap = centre</b> · the buttons around the edges handle sails, oars, fire and shot type.')}</div>`
      : `<div class="hint">${t('Controls: click your own ship = select · click a target = lock on · click water = set course · <b>drag = pan the map</b> · wheel = zoom · <b>buttons at right (arrows/＋/－/◎) = pan, zoom and centre on ship</b> · space = pause · W sails · E oars · Q/R broadside · A auto · 1/2/3 shot type')}</div>`)
    + (use3d && !touch ? `<div class="hint">${t('3D: drag with the <b>right button</b> = turn and tilt the camera · <b>🗺</b> = view from above.')}</div>` : '')
    + (use3d ? `<label class="hint cinema"><input type="checkbox" id="opt-cinema" ${cinemaOn() ? 'checked' : ''}> ${t('Cinematic shots when a ship is taken or sinks (any tap skips them)')}</label>` : '')
    + `<button id="btn-start">${t('SET SAIL')}</button>`)
  wireBriefMedia(el)
  el.querySelector<HTMLInputElement>('#opt-cinema')?.addEventListener('change', e => setCinema((e.target as HTMLInputElement).checked))
  el.querySelector('#ship-pick')?.addEventListener('click', e => {
    const own = (e.target as HTMLElement).closest<HTMLElement>('[data-own]')
    const mate = (e.target as HTMLElement).closest<HTMLElement>('[data-escort]')
    if (mate) {
      profile.escort = profile.escort === mate.dataset.escort ? null : mate.dataset.escort!
      if (!allUnlocked) saveProfile(profile)
    } else if (!own || (own.dataset.own === '1') === sailingOwn) return
    keepBriefing = true
    startMission(sc.id, own ? own.dataset.own === '1' : sailingOwn)
    el.querySelector('#ship-pick')!.innerHTML = shipCardHtml(sc)
  })
  // dabing: prolog a briefing namluví vypravěč hned po otevření obrazovky
  audio.resetVoice()
  // bojová hudba téhle mise (chybí-li stopa, hraje se obecná music-combat)
  audio.setMissionTheme(sc.id)
  audio.speak(`story-${sc.id}-prolog`)
  audio.speak(`brief-${sc.id}`)
  el.querySelector('#btn-start')!.addEventListener('click', () => {
    el.remove()
    audio.stopVoice()        // vyplouváme — nedomluvený briefing utni
    audio.setMenuMode(false) // konec briefingu → adaptivní bojová hudba
    controller.setCompression(1)
  })
}

function showOutcome(state: SimState): void {
  const win = state.outcome === 'win'
  // skirmish je mimo kampaň: nikdy nesahá do profilu (dublony, cleared, kondice)
  const isSkirmish = currentMissionId === 'skirmish'
  // v DEV režimu se rozhoduje nad kopií: tlačítka fungují, profil zůstane
  const book = allUnlocked ? structuredClone(profile) : profile
  const save = (): void => { if (!allUnlocked) saveProfile(book) }
  const objs = state.objectives.map(o => {
    const m = o.state === 'done' ? '■' : o.state === 'failed' ? '✗' : '□'
    return `<div class="obj ${o.state}">${m} ${esc(o.text)}</div>`
  }).join('')
  // trvalé opotřebení: ulož stav přeživší vlajkové lodi (bojová poškození se
  // nesou do další mise, dokud je hráč v přístavu neopraví). Padne-li loď,
  // stav se nemění — mise je prohra, hráč ji opakuje s dřívějším stavem.
  // v DEV režimu (?unlock=all) neukládej nic do profilu — testovací běhy nesmí
  // změnit skutečný postup, dublony ani opotřebení lodi
  const survivor = sailingOwn && state.ships.find(s => s.doctrine === 'player' && !s.destroyed && s.classId === profile.flagship)
  if (survivor && !allUnlocked && !isSkirmish) {
    profile.condition[profile.flagship] = conditionOf(survivor)
    saveProfile(profile)
  }
  // doprovod z flotily: poškození si nese, potopený je pryč
  const mateName = t(book.prizes.find(s => s.id === book.escort)?.name ?? '')
  const mateFate = isSkirmish ? 'none' : settleEscort(book, state.ships, win)
  const prizes = state.ships.filter(s => s.boarded && s.side !== 'player').length
  const sunk = state.ships.filter(s => s.destroyed && s.side === 'enemy').length
  const struck = state.ships.filter(s => s.surrendered && !s.boarded && !s.destroyed && s.side === 'enemy').length
  const losses = state.ships.filter(s => s.side === 'player' && (s.destroyed || s.boarded)).length
  const score = scoreMission({
    missionId: currentMissionId, outcome: win ? 'win' : 'lose', t: state.t,
    objectivesDone: state.objectives.filter(o => o.state === 'done').length,
    ownLosses: losses, prizesTaken: prizes, enemySunk: sunk,
  })
  // ekonomika: odměna v dublonech (plná jen při prvním dokončení mise) — ne pro skirmish
  let rewardHtml = ''
  let taken: PrizeShip[] = []
  let choice: Choice | null = null
  if (win && !isSkirmish) {
    const already = book.cleared.includes(currentMissionId)
    const rew = computeReward({
      missionId: currentMissionId, win: true, enemySunk: sunk, struck,
      objectivesDone: state.objectives.filter(o => o.state === 'done').length,
    }, already)
    book.money += rew.total
    if (!already) book.cleared.push(currentMissionId)
    if (sentScenario) {
      taken = takePrizes(book, sentScenario, state.ships, already)
      choice = choiceAfter(currentMissionId, state.ships, sentScenario.ships, book.decisions)
      if (choice) book.openChoice = choice.id
    }
    rewardHtml = `<div class="score"><div class="stot">${t('Plunder:')} <b>+${rew.total} 🪙</b>`
      + (allUnlocked ? ` <span class="dim">${t('(dev — not saved)')}</span>` : ` ${t('· treasury:')} <span id="purse">${book.money}</span> 🪙`) + `</div>`
      + rew.parts.map(p => `<div class="row"><span>${esc(p.label)}</span><span class="ok">${p.coins ? '+' + p.coins : ''}</span></div>`).join('')
      + `</div>` + (allUnlocked ? '' : `<div class="hint">${t('Prizes (captured ships) earn more than sinking — at port, spend doubloons to upgrade your flagship.')}</div>`)
  }
  save()
  const story = MISSION_STORY[currentMissionId]
  const epilogEn = win ? story?.epilog : (story?.epilogLose ?? DEFEAT_GENERIC)
  const epilog = epilogEn && t(epilogEn)
  const scoreHtml = `<div class="score"><div class="stot">${t('Score:')} <b>${score.total}</b></div>`
    + score.breakdown.map(l => `<div class="row"><span>${esc(l.label)}</span><span class="${l.points >= 0 ? 'ok' : 'bad'}">${l.points >= 0 ? '+' : ''}${l.points}</span></div>`).join('')
    + `</div>`
  const el = overlay(
    `<h2 class="${win ? 'win' : 'lose'}">${t(win ? '⚓ VICTORY' : '☠ DEFEAT')}</h2>`
    + menuImg(win ? SCREEN_IMG.win : SCREEN_IMG.lose)
    + `<div class="brief">${tp('Mission ended at {t}.', { t: fmtTime(state.t) })}</div>`
    + objs
    + (mateFate === 'none' ? '' : `<div class="obj ${mateFate === 'back' ? 'done' : 'failed'}">${esc(tp(mateFate === 'back' ? '{s} came home with you.' : '{s} is lost.', { s: mateName }))}</div>`)
    + `<div id="prizes"></div>`
    + debriefHtml(state)
    + (win ? scoreHtml : '')
    + rewardHtml
    + (epilog ? `<div class="brief story">${esc(epilog)}</div>` : '')
    + `<div id="choice"></div>`
    + `<div id="leave" style="margin-top:14px"><button id="btn-again">${t('REPLAY')}</button> `
    + (isSkirmish ? `<button id="btn-newsk">${t('⚔ NEW SKIRMISH')}</button> ` : (win ? `<button id="btn-port">${t('🛠 PORT')}</button> ` : ''))
    + `<button id="btn-menu">${t('CAMPAIGN MAP')}</button></div>`)
  mountPrizes(el.querySelector('#prizes')!, book, taken, () => {
    save()
    const purse = el.querySelector('#purse')
    if (purse) purse.textContent = `${book.money}`
  })
  // dokud hráč nerozhodne, z výsledku se neodchází
  const leave = el.querySelectorAll<HTMLButtonElement>('#leave button')
  if (choice) {
    leave.forEach(b => { b.disabled = true })
    mountChoice(el.querySelector('#choice')!, book, choice, () => {
      save()
      leave.forEach(b => { b.disabled = false })
      const purse = el.querySelector('#purse')
      if (purse) purse.textContent = `${book.money}`
    })
  }
  leave.forEach(b => b.addEventListener('click', () => { if (settlePending(book)) save() }))
  // dabing: vypravěč přečte epilog mise (skirmish žádný nemá). Vítěznou hlášku
  // z téhož snapshotu (např. „strikes her colours") nechá dohrát — epilog se
  // zařadí ZA ni, ne přes ni.
  if (!isSkirmish) {
    audio.speak(win ? `story-${currentMissionId}-epilog` : `story-${currentMissionId}-epilog-lose`, { force: true })
  }
  el.querySelector('#btn-port')?.addEventListener('click', () => { audio.stopVoice(); el.remove(); showOutfitting() })
  el.querySelector('#btn-newsk')?.addEventListener('click', () => { audio.stopVoice(); el.remove(); showSkirmish() })
  el.querySelector('#btn-again')!.addEventListener('click', () => {
    // skirmish přehraj v místě (stejný scénář, deterministicky); kampaň přes URL
    if (isSkirmish && lastSkirmish) { el.remove(); outcomeShown = false; startSkirmish(lastSkirmish) }
    else location.href = `${location.pathname}?mission=${encodeURIComponent(currentMissionId)}`
  })
  el.querySelector('#btn-menu')!.addEventListener('click', () => { location.href = location.pathname })
}

bridge.onReady = scenario => {
  currentMissionId = scenario.id
  if (keepBriefing) { keepBriefing = false; return }
  showBriefing(scenario)
  plot.start()
}

bridge.onSnapshot = (state, compression) => {
  audio.onSnapshot(state)
  controller.handleSnapshot(state, compression)
  if (!outcomeShown && state.outcome !== 'running') {
    outcomeShown = true
    controller.setCompression(0)
    // potopení poslední lodi si 3D pohled nejdřív dohraje
    if (plot.afterShot) plot.afterShot(() => showOutcome(state))
    else showOutcome(state)
  }
}

/**
 * Návrat ze Stripe checkoutu: `?purchase=success&session_id=…` ověří platbu na
 * serveru, uloží licenci a vyčistí URL; `?purchase=cancel` otevře zpět store.
 * Vrací true, když návrat obsloužil (a bootstrap už nespouští nic dalšího).
 */
async function handlePurchaseReturn(): Promise<boolean> {
  const q = new URLSearchParams(location.search)
  const purchase = q.get('purchase')
  if (!purchase) return false
  const clean = (): void => history.replaceState(null, '', location.pathname)
  if (purchase === 'cancel') { clean(); showStore(); return true }
  if (purchase === 'success') {
    const sessionId = q.get('session_id')
    clean()
    const el = overlay(`<h1>${t('UNLOCKING…')}</h1><div class="brief">${t('Confirming your purchase with the payment provider…')}</div>`)
    try {
      const res = await fetch('/api/verify-session', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      const data = await res.json() as { token?: string; email?: string; error?: string }
      el.remove()
      if (res.ok && data.token) {
        saveLicense({ token: data.token, email: data.email, issuedAt: Date.now() })
        const ok = overlay(`<h1 class="win">${t('⚓ THANK YOU')}</h1><div class="brief story">${t('The full game is unlocked — the whole archipelago is yours to take.')}</div>`
          + `<div style="margin-top:14px"><button id="btn-go">${t('SET SAIL')}</button></div>`)
        ok.querySelector('#btn-go')!.addEventListener('click', () => { ok.remove(); showCampaignMap() })
      } else {
        const bad = overlay(`<h1 class="lose">${t('Payment not confirmed')}</h1><div class="brief">${esc(data.error || t('We could not verify the purchase.'))} ${t('If you were charged, use “Restore purchase”.')}</div>`
          + `<div style="margin-top:14px"><button id="btn-go">${t('Back to map')}</button></div>`)
        bad.querySelector('#btn-go')!.addEventListener('click', () => { bad.remove(); showCampaignMap() })
      }
    } catch {
      el.remove(); showCampaignMap()
    }
    return true
  }
  return false
}

// start: nejdřív případný návrat z platby, pak `?mission=` (respektuje postup
// kampaní i paywall — záložka/URL neobejde zámek), jinak kampaňová mapa.
// Úvodní film předchází mapě při prvním spuštění (nebo na `?intro=1`); přímý
// vstup do mise ho nikdy nezdržuje.
void (async (): Promise<void> => {
  if (await handlePurchaseReturn()) return
  const requested = new URLSearchParams(location.search).get('mission')
  const progressOk = requested && (allUnlocked || isMissionUnlocked(requested, profile.cleared))
  const payOk = requested && (!isPaidMission(requested) || owned())
  // nezodpovězená volba má přednost: ukáže ji mapa
  if (requested && SCENARIOS[requested] && progressOk && payOk && !profile.openChoice) { startMission(requested); return }
  // vstupní karta (volba jazyka) → případný úvodní film → kampaňová mapa
  const forceIntro = new URLSearchParams(location.search).get('intro') === '1'
  showEntry(() => {
    if (forceIntro || !introSeen()) showIntro(showCampaignMap)
    else showCampaignMap()
  })
})()
