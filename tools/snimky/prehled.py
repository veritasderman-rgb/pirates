"""Přehled všech lodí v jednom měřítku a záběry ze skutečné hry (jede i bez grafické karty).

  npx vite --port 5199 &                         # v kořeni repa
  python3 tools/snimky/prehled.py docs/pr        # → 3d-lode-prehled.jpg, 3d-mise10-pocitac.jpg, 3d-mise10-telefon.jpg

Smyčka vykreslování stojí, snímky se kreslí po jednom. Potřebuje playwright s Chromiem a Pillow.
"""
import asyncio, base64, io, os, sys
from PIL import Image, ImageDraw, ImageFont
from playwright.async_api import async_playwright

# třída, strana, popisek, vzdálenost kamery (m), šířka výřezu (m), výška výřezu (m)
RADY = [
    [('courier-castilla', 'enemy', 'kurýrní šalupa', 66, 46, 40), ('sloop-pirate', 'enemy', 'pirátská šalupa', 66, 42, 40), ('sloop-albion', 'player', 'šalupa', 66, 46, 40),
     ('galley-corsair', 'enemy', 'korzárská galéra', 80, 66, 40), ('merch', 'neutral', 'kupec', 95, 64, 40), ('qship-castilla', 'enemy', 'Q-loď', 95, 64, 40)],
    [('brig-pirate', 'enemy', 'pirátská briga', 122, 60, 56), ('brig-albion', 'player', 'briga', 122, 60, 56), ('galleon-castilla', 'enemy', 'galeona', 122, 70, 56),
     ('frigate-castilla', 'enemy', 'fregata (Castilla)', 122, 80, 56), ('frigate-albion', 'player', 'fregata (Albion)', 122, 80, 56)],
    [('liner-albion', 'player', 'řadová loď (Albion)', 200, 98, 86), ('liner-castilla', 'enemy', 'řadová loď (Castilla)', 200, 98, 86), ('flagship-castilla', 'enemy', 'Corona', 200, 112, 86), ('fort-coastal', 'enemy', 'pevnost (třetinové měřítko)', 620, 200, 160)],
]
LODE = [q for r in RADY for q in r]
PRIPRAVA = """(lode => {
  const s = film.st, t = structuredClone(s.ships[0]), c0 = s.contacts.player[0] ?? {}, w = s.wind.dir
  s.triggers = []
  s.ships = lode.map(([classId, side], i) => Object.assign(structuredClone(t), {
    id: i + 1, classId, side, name: classId, heading: w + .95, nav: { kind: 'heading', heading: w + .95 }, pos: { x: 400 + i * 700, y: -9000 },
    vel: { x: 0, y: 0 }, sailsUp: true, trim: .95, oaring: classId.startsWith('galley'), doctrine: 'player', reloadPort: 999, reloadStbd: 999 }))
  s.contacts.player = s.ships.map(q => ({ ...c0, shipId: q.id, pos: { ...q.pos }, vel: q.vel, idQuality: 2, classGuess: q.classId, memory: false }))
})"""
ZABER = """(([i, dist]) => {
  const o = film.st.ships[i]; film.plot.actors.get(i + 1).model.lodDist = 1e9
  film.look(o.pos.x, o.pos.y); film.cam({ dist, yaw: o.heading + .42, pitchOff: 0 })
  film.cam({ pitchOff: -(film.plot.pitch() - .13) }); film.target(null); film.select(null)
  for (let k = 0; k < 3; k++) film.frame(.02)
  return document.querySelector('canvas').toDataURL('image/jpeg', .95)
})"""
# hra s ručně krokovaným requestAnimationFrame
RUCNI_SMYCKA = """(() => { let f = []; window.requestAnimationFrame = c => { f.push(c); return f.length }; window.cancelAnimationFrame = () => {}
  window.krok = n => { for (let i = 0; i < n; i++) { const g = f; f = []; g.forEach(c => c(performance.now())) } } })()"""


def uloz(im: Image.Image, cesta: str, kb: int = 300) -> None:
    for q in range(90, 40, -4):
        b = io.BytesIO(); im.convert('RGB').save(b, 'JPEG', quality=q, optimize=True, progressive=True)
        if b.tell() <= kb * 1000: break
    open(cesta, 'wb').write(b.getvalue()); print(cesta, im.size, b.tell() // 1000, 'kB')


async def prehled(b, cil: str) -> None:
    W, H = 1500, 1000
    pg = await b.new_page(viewport={'width': W, 'height': H}); pg.on('pageerror', lambda e: print('chyba:', e))
    await pg.goto('http://localhost:5199/tools/snimky/index.html?q=high&mise=mission10'); await pg.wait_for_function('window.film')
    await pg.evaluate(f'{PRIPRAVA}({[list(q[:2]) for q in LODE]})'); await pg.evaluate('for (let i = 0; i < 6; i++) film.frame(.1)')
    await pg.wait_for_function('(film.frame(.001), film.ready())', polling=500, timeout=180000); await pg.evaluate('for (let i = 0; i < 30; i++) film.frame(.1)')
    sir = 2300; platno = []; pismo = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 20); i = 0
    for rada in RADY:
        m = rada[0][5]; s = sum(q[3 + 1] * (1 / 3 if q[0].startswith('fort') else 1) for q in rada); k = sir / s; pas = Image.new('RGB', (sir, int(m * k))); x = 0
        for tr, _, popis, dist, w, h in rada:
            im = Image.open(io.BytesIO(base64.b64decode((await pg.evaluate(f'{ZABER}([{i}, {dist}])')).split(',')[1]))); i += 1
            mer = 1 / 3 if tr.startswith('fort') else 1.; ppm = H / (2 * dist * .38386); stred = 18 * max(0, 1 - dist / 700); vys = m / mer; dno = -.10 * m / mer        # metrů na výřez
            y1 = H / 2 + (stred - dno) * ppm; vy = im.crop((int(W / 2 - w / 2 * ppm), int(y1 - vys * ppm), int(W / 2 + w / 2 * ppm), int(y1))).resize((round(w * mer * k), int(m * k)), Image.LANCZOS)
            pas.paste(vy, (round(x), 0)); d = ImageDraw.Draw(pas); d.text((x + 12, 10), popis, font=pismo, fill=(255, 255, 255), stroke_width=2, stroke_fill=(20, 40, 55)); x += w * mer * k
            if x > w * mer * k + 1: d.line((x - w * mer * k, 0, x - w * mer * k, pas.height), fill=(230, 235, 238), width=3)
        platno.append(pas)
    V = Image.new('RGB', (sir, sum(p.height for p in platno) + 6), (230, 235, 238)); y = 0
    for p in platno: V.paste(p, (0, y)); y += p.height + 3
    uloz(V, os.path.join(cil, '3d-lode-prehled.jpg')); await pg.close()


async def hra(b, cil: str, jm: str, w: int, h: int, telefon: bool) -> None:
    ctx = await b.new_context(viewport={'width': w, 'height': h}, is_mobile=telefon, has_touch=telefon); await ctx.add_init_script(RUCNI_SMYCKA)
    pg = await ctx.new_page(); pg.on('pageerror', lambda e: print('chyba:', e))
    await pg.goto(f"http://localhost:5199/?mission=mission10&unlock=all&r=3d&lang=cs&q={'low' if telefon else 'high'}")
    await pg.wait_for_timeout(2500)
    for s in '#btn-start,#mh-coach button'.split(','):
        l = pg.locator(s)
        if await l.count(): await l.first.click(); await pg.wait_for_timeout(500)
    await pg.evaluate('krok(2)'); await pg.wait_for_timeout(6000)
    for n in range(12): await pg.evaluate('krok(3)'); await pg.wait_for_timeout(300)
    await pg.screenshot(path='/tmp/zaber.png'); uloz(Image.open('/tmp/zaber.png'), os.path.join(cil, jm)); await ctx.close()


async def main(cil: str, co: str) -> None:
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        if 'p' in co: await prehled(b, cil)
        if 'h' in co: await hra(b, cil, '3d-mise10-pocitac.jpg', 1440, 900, False); await hra(b, cil, '3d-mise10-telefon.jpg', 390, 780, True)
        await b.close()

asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else 'docs/pr', sys.argv[2] if len(sys.argv) > 2 else 'ph'))
