"""Poškození, požár, potápění a boarding: snímky do docs/pr (jede i bez grafické karty).

  npx vite --port 5199 &
  python3 tools/snimky/poskozeni.py docs/pr [port] [která část jména]

Stav lodí se nastavuje rovnou v simulaci (window.film.st), pohled si z něj všechno odvodí sám.
"""
import asyncio, base64, io, os, sys
from PIL import Image
from playwright.async_api import async_playwright

PRIPRAVA = """lode => {
  localStorage.setItem('pirates.cinema', '0')
  const s = film.st, t = structuredClone(s.ships[0]), c0 = s.contacts.player[0] ?? {}, w = s.wind.dir
  s.triggers = []
  s.ships = lode.map(([classId, side, x, y, h, o], i) => { const v = o.v ?? 3, { rigging = 1, port = 1, stbd = 1 } = o; return Object.assign(structuredClone(t), {
    id: i + 1, classId, side, name: classId, heading: w + h, nav: { kind: 'heading', heading: w + h }, pos: { x: 400 + x, y: -9000 + y }, vel: { x: v * Math.cos(w + h), y: v * Math.sin(w + h) },
    sailsUp: v > 0, trim: .95, doctrine: 'player', disguise: undefined, hull: 100 * o.hull, hullMax: 100, reloadPort: 999, reloadStbd: 999, reloadBow: 999, reloadStern: 999, subsystems: { ...t.subsystems, rigging, gunsPort: port, gunsStbd: stbd, crew: 1 } }) })
  s.contacts.player = s.ships.filter(q => q.side !== 'player').map(q => ({ ...c0, shipId: q.id, pos: { ...q.pos }, vel: q.vel, idQuality: 2, classGuess: q.classId, memory: false }))
  for (let i = 0; i < 4; i++) film.frame(.13)
}"""
KAMERA = """([i, dist, yaw, pitch, n]) => { const o = film.st.ships[i]; film.target(null); film.select(null); film.look(o.pos.x, o.pos.y)
  film.cam({ dist, yaw: o.heading + yaw, pitchOff: 0 }); film.cam({ pitchOff: pitch - film.plot.pitch() }); for (let k = 0; k < n; k++) { film.look(o.pos.x, o.pos.y); film.frame(.08) } }"""
KONEC = "i => { const q = film.st.ships[i]; q.hull = 0; q.destroyed = true; film.st.events.push({ t: film.st.t, kind: 'shipDestroyed', shipId: q.id, side: q.side, pos: { ...q.pos }, text: '' }) }"
JA = ['frigate-albion', 'player', -500, 0, .95, {'hull': 1}]
# jméno, rozměr, lodě, kamera (loď, vzdálenost, úhel, sklon, snímků), co se pak stane
ZABERY = [
    ('3d-poskozena', (1280, 720), [JA, ['frigate-castilla', 'enemy', 0, 0, .95, {'hull': .42, 'rigging': .6, 'port': .5, 'stbd': .25}]], (1, 74, .3, .13, 40), ''),
    ('3d-hori', (1280, 720), [JA, ['brig-pirate', 'enemy', 0, 0, .95, {'hull': .08, 'rigging': .4, 'port': .4, 'stbd': .2}]], (1, 74, .5, .16, 130), ''),
    ('3d-potapi', (1280, 720), [JA, ['frigate-castilla', 'enemy', 0, 0, .95, {'hull': .1, 'rigging': .45, 'port': .4, 'stbd': .2}]], (1, 92, .45, .2, 60), 'potop'),
    ('3d-boarding', (1280, 720), [['frigate-albion', 'player', 0, 0, .95, {'hull': .8, 'v': 0, 'stbd': .7}], ['galleon-castilla', 'enemy', 4, 27, 1, {'hull': .45, 'v': 0, 'rigging': .45, 'port': .5, 'stbd': .4}]], (0, 68, 1.3, .32, 50), 'haky'),
    ('3d-potapi-telefon', (390, 780), [JA, ['frigate-castilla', 'enemy', 0, 0, .95, {'hull': .1, 'rigging': .45, 'port': .4, 'stbd': .2}]], (1, 165, .45, .2, 60), 'potop'),
]


async def main(cil: str, port: str, co: str) -> None:
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        for jm, (w, h), lode, kam, dej in ZABERY:
            if co not in jm: continue
            pg = await b.new_page(viewport={'width': w, 'height': h}); pg.on('pageerror', lambda e: print('chyba:', e))
            await pg.goto(f"http://localhost:{port}/tools/snimky/index.html?q={'low' if w < 500 else 'high'}&mise=mission10"); await pg.wait_for_function('window.film')
            await pg.evaluate(PRIPRAVA, lode); await pg.wait_for_function('(film.frame(.001), film.ready())', polling=500, timeout=180000)
            if dej == 'haky': await pg.evaluate('() => { const a = film.st.ships[0]; a.boardingTargetId = 2; a.grappled = true }')
            await pg.evaluate(KAMERA, list(kam))
            if dej == 'potop': await pg.evaluate(KONEC, 1); await pg.evaluate('() => { for (let i = 0; i < 118; i++) film.frame(.08) }')
            await pg.evaluate('() => { for (let i = 0; i < 4; i++) film.frame(.03) }')
            d = await pg.evaluate("() => { film.frame(.001); return document.querySelector('canvas').toDataURL('image/jpeg', .95) }")
            Image.open(io.BytesIO(base64.b64decode(d.split(',')[1]))).save(os.path.join(cil, jm + '.jpg'), quality=86, optimize=True, progressive=True); print(jm)
            await pg.close()
        await b.close()

a = sys.argv[1:] + ['docs/pr', '5199', ''][len(sys.argv) - 1:]
asyncio.run(main(*a[:3]))
