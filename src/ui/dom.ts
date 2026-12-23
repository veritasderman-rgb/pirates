/** Přepíše obsah prvku, jen když se opravdu změnil — HUD se jinak staví 20× za sekundu a cuká. */
const shown = new WeakMap<Element, string>()
export function put(el: Element, html: string): void {
  if (shown.get(el) === html) return
  shown.set(el, html)
  el.innerHTML = html
}
