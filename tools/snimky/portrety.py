"""Obrázky lodí z herních 3D modelů ve stylu olejomalby -> public/img/ship-<třída>.webp

  npx vite --port 5199 &
  python3 tools/snimky/portrety.py [třída …]

Doplňuje třídy, které malovaný obrázek nemají. Potřebuje playwright a opencv-contrib.
"""
import asyncio, base64, os, sys
import cv2, numpy as np
from playwright.async_api import async_playwright

KOREN = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
# třída: (strana, vzdálenost, natočení kamery, sklon, výška pohledu)
LODE = {
    'liner-albion': ('player', 122, 2.55), 'frigate-castilla': ('enemy', 92, 2.55), 'flagship-castilla': ('enemy', 145, 2.6),
    'qship-castilla': ('enemy', 74, 2.55), 'courier-castilla': ('enemy', 50, 2.5), 'galley-corsair': ('enemy', 78, 2.5), 'fort-coastal': ('enemy', 260, 2.6),
}


def malba(a):
    """Štětec: zploštění po tazích, stažené barvy, plátno a ztmavené rohy."""
    h, w = a.shape[:2]
    o = cv2.xphoto.oilPainting(a, 3, 1); o = cv2.addWeighted(o, .55, cv2.addWeighted(a, 1.6, cv2.GaussianBlur(a, (0, 0), 3), -.6, 0), .45, 0)
    hsv = cv2.cvtColor(o, cv2.COLOR_BGR2HSV); hsv[..., 1] = cv2.multiply(hsv[..., 1], .82); o = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR).astype('f4'); o = 118 + (o - 112) * 1.22
    rng = np.random.default_rng(4); tah = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype('f4'), (0, 0), 2.2, sigmaY=.7) * 16 + cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype('f4'), (0, 0), 38) * 260
    o += tah[..., None] * .55
    y, x = np.mgrid[-1:1:h * 1j, -1:1:w * 1j]; o *= (1.04 - .42 * np.clip(x**2 * .75 + y**2 * .8, 0, 1.6)**1.5)[..., None]
    return np.clip(o * [.88, .98, 1.08], 0, 255).astype('u1')


async def main(tridy):
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        for t in tridy:
            strana, dal, yaw = LODE[t]
            pg = await b.new_page(viewport={'width': 1200, 'height': 800}); pg.on('pageerror', lambda e: print('chyba:', e))
            await pg.goto('http://localhost:5199/tools/snimky/index.html?q=high&mise=mission08'); await pg.wait_for_function('window.film')
            await pg.evaluate(f"film.portrait('{t}', '{strana}', .9)"); await pg.wait_for_function('(film.frame(.001), film.ready())', polling=400, timeout=120000)
            d = await pg.evaluate(f"(() => {{ for (let i = 0; i < 24; i++) film.frame(.1); const q = film.st.ships[0].pos; film.look(q.x, q.y); film.cam({{ dist: {dal}, yaw: {yaw}, pitchOff: -2 }}); film.frame(.01); film.frame(.01); return document.getElementById('c').toDataURL('image/png') }})()")
            a = cv2.imdecode(np.frombuffer(base64.b64decode(d.split(',')[1]), 'u1'), 1); 
            f = os.path.join(KOREN, 'public', 'img', f'ship-{t}.webp'); cv2.imwrite(f, cv2.resize(malba(a), (960, 640), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 82]); print(f, os.path.getsize(f)); await pg.close()
        await b.close()

asyncio.run(main(sys.argv[1:] or LODE))
