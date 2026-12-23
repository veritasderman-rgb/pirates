/**
 * Co následuje po bitvě a v přístavu: rozbor, kořist, volby, flotila a deník.
 * Jen vykreslení a tlačítka; pravidla jsou v data/prizes, choices a debrief.
 */
import type { Scenario, ShotType, SimState } from '../sim/types'
import { SHIP_CLASSES } from '../data/defs'
import { SCENARIOS } from '../data/missions'
import { CHOICES, type Choice } from '../data/choices'
import { decide, isDamaged, type PrizeShip, type Profile } from '../data/profile'
import {
  canKeep, ESCORT_MISSIONS, escortBar, FLEET_MAX, keepPrize, prizeRepairCost, prizeValue, repairPrize, sellPrize,
} from '../data/prizes'
import { factsOf, pct, verdict } from '../data/debrief'
import { t, tp } from '../i18n/core'
import { esc, fmtTime } from './panels'

const className = (id: string): string => t(SHIP_CLASSES[id]?.name ?? id)
const hullPct = (p: PrizeShip): number => Math.round(p.condition.hull * 100)
const shipLine = (p: PrizeShip): string =>
  `<b>${esc(t(p.name))}</b> <span class="dim">${esc(className(p.classId))} · ${esc(tp('hull {p} %', { p: hullPct(p) }))}</span>`

// ---------- rozbor bitvy ----------

const SHOT_NAME: Record<ShotType, string> = { round: 'Round shot', chain: 'Chain shot', grape: 'Grape shot' }

export function debriefHtml(state: SimState): string {
  const s = state.stats, f = factsOf(state)
  const row = (label: string, value: string): string => `<div><dt>${esc(t(label))}</dt><dd>${esc(value)}</dd></div>`
  const rows = [row('Broadsides fired', `${s.salvos}`)]
  for (const k of ['round', 'chain', 'grape'] as const) {
    if (s.shots[k]) rows.push(row(SHOT_NAME[k], tp('{h} of {n} hit ({p} %)', { h: s.hits[k], n: s.shots[k], p: pct(s.hits[k], s.shots[k]) })))
  }
  rows.push(row('Raking hits', tp('{a} given, {b} taken', { a: s.rakesDealt, b: s.rakesTaken })))
  if (s.fightTime) rows.push(row('Weather gage held', tp('{a} of {b} ({p} %)', { a: fmtTime(s.gageTime), b: fmtTime(s.fightTime), p: pct(s.gageTime, s.fightTime) })))
  if (s.worst.hull + s.worst.crew > 0) {
    rows.push(row('Worst single blow', tp('{h} % hull, {c} % crew', { h: Math.round(s.worst.hull * 100), c: Math.round(s.worst.crew * 100) })
      + (f.worstBy ? ` · ${f.worstBy}` : '')))
  }
  return `<section class="debrief"><h3>${t('What decided it')}</h3>`
    + verdict(state, f).map(l => `<p>${esc(tp(l.key, l.vars))}</p>`).join('')
    + `<dl>${rows.join('')}</dl></section>`
}

// ---------- kořist po bitvě ----------

/** Karty obsazených lodí; po každém rozhodnutí se překreslí a zavolá `changed`. */
export function mountPrizes(host: HTMLElement, p: Profile, taken: readonly PrizeShip[], changed: () => void): void {
  if (!taken.length) return
  const done = new Map<string, string>()
  const draw = (): void => {
    host.innerHTML = `<section class="prizes"><h3>${t('Captured ships')}</h3>` + taken.map(s => {
      const note = done.get(s.id)
      if (note) return `<div class="prize">${shipLine(s)}<span class="ok">${esc(note)}</span></div>`
      const btn = (act: string, label: string): string => `<button data-act="${act}" data-id="${s.id}">${esc(label)}</button>`
      const keep = !canKeep(s.classId) ? `<small>${esc(t('Too lightly armed for your fleet.'))}</small>`
        : p.prizes.length < FLEET_MAX ? btn('keep', t('Take into the fleet'))
        : p.prizes.map(o => btn(`swap:${o.id}`, tp('Take her and sell {s} (+{c} 🪙)', { s: t(o.name), c: prizeValue(o) }))).join('')
      return `<div class="prize">${shipLine(s)}<span class="acts">${btn('sell', tp('Sell (+{c} 🪙)', { c: prizeValue(s) }))}${keep}</span></div>`
    }).join('')
      + (done.size < taken.length ? `<div class="hint">${esc(t('A ship in your fleet can sail with you to squadron battles. She fights below her full strength, and repairs cost money. Ships you leave undecided are sold.'))}</div>` : '')
      + `</section>`
  }
  host.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-act]')
    if (!b) return
    const id = b.dataset.id!, act = b.dataset.act!
    if (act === 'sell') done.set(id, tp('sold for {c} 🪙', { c: sellPrize(p, id) }))
    else if (keepPrize(p, id, act.startsWith('swap:') ? act.slice(5) : undefined)) done.set(id, t('joined your fleet'))
    draw(); changed()
  })
  draw()
}

// ---------- volba ----------

export function mountChoice(host: HTMLElement, p: Profile, c: Choice, decided: () => void): void {
  host.innerHTML = `<section class="choice"><h3>${esc(t(c.title))}</h3><p>${esc(t(c.text))}</p>`
    + c.options.map(o => `<button data-opt="${o.id}"><b>${esc(t(o.label))}${o.coins ? ` <i>+${o.coins} 🪙</i>` : ''}</b><small>${esc(t(o.desc))}</small></button>`).join('')
    + `</section>`
  const pick = (e: Event): void => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-opt]')
    if (!b || !decide(p, c.id, b.dataset.opt!)) return
    host.removeEventListener('click', pick)
    const o = c.options.find(x => x.id === b.dataset.opt)!
    host.innerHTML = `<section class="choice done"><h3>${esc(t(c.title))}</h3><p>${esc(t(o.log))}${o.coins ? ` <b>+${o.coins} 🪙</b>` : ''}</p></section>`
    decided()
  }
  host.addEventListener('click', pick)
}

// ---------- přístav ----------

const missionTitle = (id: string): string => t(SCENARIOS[id]?.title ?? id)

export function fleetHtml(p: Profile): string {
  const ships = p.prizes.map(s => {
    const cost = prizeRepairCost(s), on = p.escort === s.id
    return `<div class="mrow sy-ship ${on ? 'active' : ''}"><div>${shipLine(s)}</div>`
      + `<div class="acts"><button data-fleet="escort" data-id="${s.id}">${esc(t(on ? '✔ Sails with you' : 'Take her along'))}</button>`
      + (isDamaged(s.condition) ? `<button data-fleet="repair" data-id="${s.id}" ${p.money >= cost ? '' : 'disabled'}>${esc(tp('Repair ({c} 🪙)', { c: cost }))}</button>` : '')
      + `<button data-fleet="sell" data-id="${s.id}">${esc(tp('Sell (+{c} 🪙)', { c: prizeValue(s) }))}</button></div></div>`
  }).join('')
  return `<h2>${tp('Captured ships ({n} of {m})', { n: p.prizes.length, m: FLEET_MAX })}</h2>`
    + (ships || `<div class="mdesc">${esc(t('None yet. Board an enemy ship and win the battle, and you can keep her.'))}</div>`)
    + (ships ? `<div class="hint">${esc(t('One of them can sail with you to squadron battles. If she sinks, she is gone.'))}</div>` : '')
}

/** Tlačítka flotily; vrací true, když se profil změnil. */
export function fleetClick(p: Profile, target: HTMLElement): boolean {
  const b = target.closest<HTMLElement>('button[data-fleet]')
  if (!b) return false
  const id = b.dataset.id!
  if (b.dataset.fleet === 'escort') { p.escort = p.escort === id ? null : id; return true }
  return b.dataset.fleet === 'repair' ? repairPrize(p, id) : sellPrize(p, id) > 0
}

/** Deník: jak hráč rozhodl a kde se to projeví. */
export function decisionsHtml(p: Profile): string {
  const rows = CHOICES.flatMap(c => {
    const o = c.options.find(x => x.id === p.decisions[c.id])
    if (!o) return []
    const where = [...new Set(o.effects.map(e => missionTitle(e.mission)))].join(', ')
    return [`<div class="mrow"><div>${esc(t(o.log))}${o.coins ? ` <span class="dim">+${o.coins} 🪙</span>` : ''}</div>`
      + `<div class="mdesc">${esc(tp('After: {a}. Felt in: {b}.', { a: missionTitle(c.after), b: where }))}</div></div>`]
  })
  return `<h2>${t('Captain\'s log')}</h2>`
    + (rows.join('') || `<div class="mdesc">${esc(t('Your decisions between missions will be written here.'))}</div>`)
}

// ---------- briefing ----------

/** Karta doprovodu: jen v misích pro eskadru a jen když hráč nějakou loď má. */
export function escortCardHtml(sc: Scenario, p: Profile): string {
  const mission = SCENARIOS[sc.id]
  if (!mission || !p.prizes.length || !ESCORT_MISSIONS.includes(sc.id)) return ''
  return `<h3 class="ship-pick-h">${esc(t('Ship from your fleet'))}</h3><div class="ship-pick">` + p.prizes.map(s => {
    const bar = escortBar(mission, s), on = p.escort === s.id && !bar
    const note = bar === 'damaged' ? t('Too badly damaged to sail. Repair her in port.')
      : bar === 'same' ? t('You are replaying the battle in which you took her.')
      : on ? t('She sails with you under a prize crew. Tap to leave her in port.')
      : t('Stays in port. Tap to take her along.')
    return `<button class="ship-card escort ${on ? 'on' : ''}" data-escort="${s.id}" ${bar ? 'disabled' : ''}>`
      + `<img src="img/ship-${esc(s.classId)}.png" alt="" onerror="this.remove()">`
      + `<span><b>${esc(t(s.name))}</b><small>${esc(className(s.classId))} · ${esc(tp('hull {p} %', { p: hullPct(s) }))}</small><small>${esc(note)}</small></span></button>`
  }).join('') + `</div>`
}
