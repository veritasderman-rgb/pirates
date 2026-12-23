"""Krátké video 3D pohledu snímek po snímku (jede i bez grafické karty).

  npx vite --port 5199 &            # v kořeni repa
  python3 tools/snimky/snimky.py salva.mp4

Potřebuje playwright s Chromiem a ffmpeg.
"""
import asyncio, base64, subprocess, sys
from playwright.async_api import async_playwright

FPS = 25
PRIPRAVA = """(() => {
  const s = film.st, F = s.ships[0], Q = s.ships[1]
  film.skip(40)
  const put = (o, x, y, h, v) => { o.pos = { x, y }; o.heading = h; o.vel = { x: v * Math.cos(h), y: v * Math.sin(h) }; o.nav = { kind: 'heading', heading: h }; o.sailsUp = true; o.trim = .95 }
  put(F, 700, 0, .1, 8); put(Q, 800, 250, 1.25, 4)
  Q.side = 'enemy'; Q.disguise = undefined; Q.reloadPort = Q.reloadStbd = 999
  film.target(2); film.cam({ dist: 120, yaw: 3.95, pitchOff: -.12 })
  for (let i = 0; i < 60; i++) film.frame(.1)
})()"""
# (délka s, co se stane na začátku záběru, pohyb kamery podle t 0..1)
ZABERY = [
    (3.0, "", "film.cam({dist:120-20*t,yaw:3.95-.25*t,pitchOff:-.12})"),
    (4.5, "film.order({kind:'fireBroadside',shipId:1,side:'port',targetId:2,shot:'round'})", "film.cam({dist:100+10*t,yaw:3.7-.15*t,pitchOff:-.12})"),
    (4.5, "film.look(film.st.ships[1].pos.x,film.st.ships[1].pos.y);film.st.ships[0].reloadPort=0;film.order({kind:'fireBroadside',shipId:1,side:'port',targetId:2,shot:'round'})",
     "film.look(film.st.ships[1].pos.x,film.st.ships[1].pos.y);film.cam({dist:88,yaw:1.15-.12*t,pitchOff:-.02})"),
    (3.0, "", "film.look(740,130);film.cam({dist:380+260*t,yaw:.1,pitchOff:.1})"),
]

async def main(vystup: str) -> None:
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width': 1280, 'height': 720})
        pg.on('pageerror', lambda e: print('chyba:', e))
        await pg.goto('http://localhost:5199/tools/snimky/index.html?q=high')
        await pg.wait_for_function('window.film')
        await pg.evaluate('film.frame(.02)')
        await pg.wait_for_function('(film.frame(.001), film.ready())', polling=300)
        await pg.evaluate(PRIPRAVA)
        ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', str(FPS), '-c:v', 'mjpeg', '-i', '-',
                               '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', vystup], stdin=subprocess.PIPE)
        for delka, start, kamera in ZABERY:
            if start: await pg.evaluate(f"(()=>{{{start}}})()")
            n = int(delka * FPS)
            for i in range(n):
                d = await pg.evaluate(f"(()=>{{const t={i / n};{kamera};film.frame({1 / FPS});return document.querySelector('canvas').toDataURL('image/jpeg',.92)}})()")
                ff.stdin.write(base64.b64decode(d.split(',')[1]))
        ff.stdin.close(); ff.wait()
        await b.close()

asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else 'salva.mp4'))
