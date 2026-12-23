"""Díly ostrovů: domy, kostel, molo, jeřáb, maják, chatrče, skály, džungle a vrak.

Spuštění: python3 tools/blender/ostrov.py -> public/models/ostrov.glb
Každý uzel má patu v počátku (+Y nahoru, metry); hra je rozmisťuje jako instance (src/ui/three/islands.ts).
Stejná dílna a materiály jako u lodí (lode.py).
"""
import math, os, random, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lode as L
from lode import Dilna, jedn, normaly, mriz_F

L.MATERIALY.update(
    listi=(0x6E9440, 1.0, 0, None, False), slama=(0xB59A5E, 1.0, 0, None, False), ohen=(0xFFC46A, .4, 0, (0xFFB347, 1.4), False),
    cedic=(0x4A4744, .95, 0, None, False))


class Dily:
    D = True

    def __init__(s): s.uzly, s.prazdne = {}, {}

    def uzel(s, jm, ao=True): d = Dilna(ao); s.uzly[jm] = (None, np.zeros(3), d); return d


def strecha(d, l, w, y, v, mat='tasky', presah=.45, rng=None, stit='omitka', barva=1.):
    """Sedlová střecha po délce x: l délka, w šířka, y okap, v výška hřebene."""
    a = np.linspace(-l / 2 - presah, l / 2 + presah, max(2, int(l / 1.1) + 1)); tl = .22
    for zn in (1, -1):
        o = np.array([0, w / 2 + presah, zn * (v + .2)]); P = np.array([[(x, y - v * presah / (w / 2), zn * (w / 2 + presah)) for x in a], [(x, y + v * .5, zn * w / 4) for x in a], [(x, y + v, 0) for x in a]])
        f = mriz_F(*P.shape[:2]); q = P.reshape(-1, 3); g = np.cross(q[f[0][1]] - q[f[0][0]], q[f[0][2]] - q[f[0][0]])
        d.prkna(mat, P, rng, obrat=g[1] < 0, delka=(1, 2), rozptyl=.12, zaklad=.9 * barva)
    for zn in (1, -1): d.dej(stit, [(zn * l / 2, y, -w / 2), (zn * l / 2, y, w / 2), (zn * l / 2, y + v * .97, 0)], [[0, 2, 1]] if zn > 0 else [[0, 1, 2]], np.tile([zn, 0, 0], (3, 1)), .93)
    d.tram(mat, (-l / 2 - presah, y + v + .02, 0), (l / 2 + presah, y + v + .02, 0), .5, .25, barva=.75)


def okna(d, l, w, rady, krok=2.6, dvere=True):
    for r, y in enumerate(rady):
        k = max(1, int((l - 1.4) / krok))
        for zn in (1, -1):
            for i in range(k):
                x = (i - (k - 1) / 2) * krok
                if dvere and r == 0 and zn > 0 and i == k // 2:
                    d.kvadr('drevo_tmave', (x, 1.15, zn * w / 2), (1.3, 2.3, .16), barva=.8); d.kvadr('rimsa', (x, 2.45, zn * w / 2), (1.8, .28, .3)); continue
                d.kvadr('drevo_tmave', (x, y, zn * w / 2), (.95, 1.35, .10), barva=.35, ao=False)
                for u in (-1, 1): d.kvadr('drevo', (x + u * .78, y, zn * (w / 2 + .05)), (.5, 1.4, .08), barva=.55)
                d.kvadr('rimsa', (x, y - .82, zn * (w / 2 + .08)), (1.3, .16, .26))


def koruny(d, seed, kusu=7, del_=2):
    """Chumáč korun stromů: prostřední nejvyšší, stín mezi nimi a světlý vršek jsou v barvách vrcholů."""
    import bmesh
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=del_, radius=1); V0 = np.array([v.co[:] for v in bm.verts]); F0 = np.array([[v.index for v in f.verts] for f in bm.faces]); bm.free()
    V0 = V0[:, [0, 2, 1]]; F0 = F0[:, ::-1]; q = np.random.default_rng(seed); hotovo = []
    for i in range(kusu):
        a = i * 2.4 + q.uniform(-.3, .3); v = 0 if i == 0 else 3.6 + q.uniform(0, 3.4); r = q.uniform(2.6, 4.0) * (1.15 if i == 0 else 1); hotovo.append((np.array([v * math.cos(a), 5.4 - .32 * v + q.uniform(-.5, .8), v * math.sin(a)]), r))
    for i, (c, r) in enumerate(hotovo):
        W = q.normal(size=(5, 3)) * 2.6; k = 1 + sum(.055 * np.sin(V0 @ w + 6 * q.uniform()) for w in W); P = V0 * k[:, None] * [r, r * .74, r] + c
        F = F0[(V0[F0][:, :, 1] > -.55).any(1)]; N = jedn(V0 * [1, 1.25, 1] + (P - [0, 3, 0]) * .05)
        stin = np.ones(len(P))
        for j, (c2, r2) in enumerate(hotovo):
            if j != i: stin *= np.clip((np.linalg.norm((P - c2) / [1, .74, 1], axis=1) / r2 - .72) / .55, .30, 1)
        d.dej('listi', P, F, N, (.42 + .62 * np.clip((V0[:, 1] + .45) / 1.3, 0, 1)) * stin * q.uniform(.86, 1.1) * np.clip(.35 + P[:, 1] / 7, .4, 1))


def postav():
    s = Dily(); rng = random.Random(77)
    # --- domy: omítka, pálená krytina, okenice ---
    for jm, l, w, h, v, rady, bar in (('dum_1', 9, 6.6, 3.4, 2.3, [1.7], (1, .97, .9)), ('dum_2', 11, 7.4, 6.4, 2.6, [1.7, 4.7], (1, .90, .74)), ('dum_3', 7, 6, 6.2, 2.2, [1.7, 4.6], (.93, .97, 1.0))):
        d = s.uzel(jm); d.kvadr('kamen', (0, -.8, 0), (l + .5, 2.4, w + .5), barva=.8, bez=('-y',)); d.kvadr('omitka', (0, h / 2 + .4, 0), (l, h - .8 + .8, w), barva=bar, bez=('-y',)); okna(d, l, w, rady); strecha(d, l, w, h + .4, v, rng=rng)
        d.kvadr('kamen', (l * .28, h + v * .8, w * .18), (.9, 2.2, .9), barva=.85)
        if jm == 'dum_2':                                  # dřevěný ochoz v patře
            d.kvadr('drevo', (0, 3.5, w / 2 + .8), (l * .8, .18, 1.6), barva=.7); d.kvadr('drevo', (0, 4.4, w / 2 + 1.5), (l * .8, .12, .12), barva=.7)
            for x in np.linspace(-l * .39, l * .39, 7): d.kvadr('drevo', (x, 3.95, w / 2 + 1.5), (.09, .9, .09), barva=.65)
            for x in (-l * .38, l * .38): d.kvadr('drevo', (x, 1.9, w / 2 + 1.45), (.2, 3.4, .2), barva=.6)
    # --- sklad u vody ---
    d = s.uzel('sklad'); d.kvadr('kamen', (0, 1.2, 0), (18, 6.4, 9), barva=.86, bez=('-y',)); strecha(d, 18, 9, 4.4, 3.2, rng=rng, stit='kamen')
    for x in (-5.5, 0, 5.5):
        for zn in (1, -1): d.kvadr('drevo_tmave', (x, 1.6, zn * 4.5), (2.8, 3.2, .16), barva=.75); d.kvadr('rimsa', (x, 3.4, zn * 4.5), (3.5, .4, .34))
    # --- kostel se zvonicí ---
    d = s.uzel('kostel'); d.kvadr('kamen', (0, -.8, 0), (19, 2.4, 9.6), barva=.8, bez=('-y',)); d.kvadr('omitka', (0, 3.9, 0), (18, 7.8, 8.6), barva=(1, .98, .93), bez=('-y',)); strecha(d, 18, 8.6, 7.8, 3.4, rng=rng)
    d.kvadr('omitka', (10.4, 7.5, 0), (5, 15.5, 5), barva=(1, .98, .93), bez=('-y',)); d.kvadr('rimsa', (10.4, 11.4, 0), (5.5, .4, 5.5)); d.kvadr('rimsa', (10.4, 15.3, 0), (5.7, .5, 5.7)); d.tocene('tasky', (10.4, 15.5, 0), (0, 1, 0), [(0, 3.7), (4.4, .15)], 4, faze=math.pi / 4)
    for q in range(4): a = q * math.pi / 2; n = np.array([math.cos(a), 0, math.sin(a)]); d.kvadr('drevo_tmave', np.array([10.4, 13.2, 0]) + n * 2.5, (.12, 2.5, 1.5), (n, (0, 1, 0), np.cross(n, (0, 1, 0))), .12, ao=False)
    d.kvadr('zlato', (10.4, 21.2, 0), (.16, 2.4, .16)); d.kvadr('zlato', (10.4, 21.6, 0), (.16, .16, 1.3)); d.kvadr('drevo_tmave', (12.92, 1.8, 0), (.14, 3.6, 2.2), barva=.7)
    for x in (-6, -2, 2, 6):
        for zn in (1, -1): d.kvadr('sklo', (x, 4.2, zn * 4.3), (1.0, 3.2, .12), ao=False); d.kvadr('rimsa', (x, 6.0, zn * 4.35), (1.6, .35, .3))
    # --- molo (12 m, řadí se za sebe podél +X), jeřáb, bedny ---
    d = s.uzel('molo')
    for i in range(20): d.kvadr('drevo', (.3 + i * .6, 2.05, 0), (.55, .16, 5.2 + rng.uniform(-.15, .15)), barva=rng.uniform(.55, .85))
    for z in (-1.9, 1.9): d.tram('drevo_tmave', (0, 1.75, z), (12, 1.75, z), .35, .4)
    for x in (1.5, 6, 10.5):
        for z in (-2.3, 2.3): d.trubka('drevo_tmave', [(x, -6, z), (x, 2.9, z)], .27, 6, barva=[[.45] * 3, [1] * 3])
        d.tram('drevo_tmave', (x, .4, -2.3), (x, 1.6, 2.3), .2, .24)
    d = s.uzel('jerab'); d.kvadr('kamen', (0, .2, 0), (4.4, 1.6, 4.4), barva=.85, bez=('-y',)); d.kvadr('drevo', (0, 4.2, 0), (.6, 7, .6), barva=.7); d.tram('drevo', (-1.6, 6.2, 0), (7.4, 9.2, 0), .42, .5, barva=.75); d.tram('drevo', (0, 3.2, 0), (3.4, 7.2, 0), .3, .34, barva=.7); d.lano((7.2, 9.1, 0), (7.2, 3.6, 0), .07); d.kvadr('drevo', (7.2, 2.8, 0), (1.5, 1.5, 1.5), barva=.6)
    d = s.uzel('bedny')
    for x, z, a, y in ((0, 0, 1.6, 0), (1.9, .3, 1.4, 0), (.7, 1.8, 1.5, 0), (.6, .4, 1.3, 1.6), (-1.8, 1.2, 1.2, 0)): u = rng.uniform(0, 1); d.kvadr('drevo', (x, y + a / 2, z), (a, a, a), ((math.cos(u), 0, math.sin(u)), (0, 1, 0), (-math.sin(u), 0, math.cos(u))), rng.uniform(.55, .85))
    for x, z in ((3.4, 1.4), (4.3, .6), (3.6, 2.5)): d.tocene('drevo_tmave', (x, 0, z), (0, 1, 0), [(0, .42), (.6, .54), (1.2, .42)], 8)
    # --- maják ---
    d = s.uzel('majak'); d.tocene('kamen', (0, -2, 0), (0, 1, 0), [(0, 6.4), (3.6, 5.8), (3.7, 4.6)], 10, barva=.9)
    for i in range(5): y0, y1 = 1.6 + i * 4.6, 1.6 + (i + 1) * 4.6; d.tocene('omitka', (0, y0, 0), (0, 1, 0), [(0, 4.3 - i * .32), (4.6, 4.3 - (i + 1) * .32)], 14, barva=(1, .98, .94) if i % 2 == 0 else (.72, .24, .18), konce=False)
    d.tocene('rimsa', (0, 24.6, 0), (0, 1, 0), [(0, 2.7), (.3, 3.9), (.7, 3.9)], 14); d.tocene('ohen', (0, 25.3, 0), (0, 1, 0), [(0, 1.7), (3.0, 1.7)], 10, konce=False, ao=False); d.tocene('kov', (0, 28.3, 0), (0, 1, 0), [(0, 2.4), (.3, 2.4), (1.7, 1.0), (2.2, .2), (3.4, .06)], 10)
    for q in np.arange(10) * math.pi / 5: d.kvadr('kov', (3.7 * math.cos(q), 25.9, 3.7 * math.sin(q)), (.1, 1.2, .1)); d.kvadr('kov', (1.95 * math.cos(q), 26.8, 1.95 * math.sin(q)), (.14, 3., .14))
    d.kvadr('drevo_tmave', (4.25, 2.8, 0), (.5, 2.4, 1.3), barva=.7)
    # --- chatrč pirátů a hlídka ---
    d = s.uzel('chatrc')
    for x in (-2.6, 2.6):
        for z in (-2, 2): d.trubka('drevo_tmave', [(x, -1.5, z), (x, 3.2, z)], .15, 5)
    for i in range(9): d.kvadr('drevo', (-2.6 + i * .65, 1.35, -2), (.6, 2.7 + rng.uniform(-.2, .1), .1), barva=rng.uniform(.4, .7))
    for zn in (1, -1):
        for i in range(7): d.kvadr('drevo', (zn * 2.6, 1.3, -1.9 + i * .62), (.1, 2.5 + rng.uniform(-.2, .15), .56), barva=rng.uniform(.4, .7))
    strecha(d, 6, 5, 3.0, 2.0, 'slama', .9, rng, 'drevo_tmave')
    d = s.uzel('hlidka')
    for x in (-1.6, 1.6):
        for z in (-1.6, 1.6): d.trubka('drevo_tmave', [(x * 1.35, -1.5, z * 1.35), (x, 9, z)], .17, 5)
    d.kvadr('drevo', (0, 8, 0), (4.4, .2, 4.4), barva=.7)
    for zn in (1, -1): d.kvadr('drevo', (zn * 2.1, 8.7, 0), (.12, 1.2, 4.2), barva=.55); d.kvadr('drevo', (0, 8.7, zn * 2.1), (4.2, 1.2, .12), barva=.6)
    d.tocene('slama', (0, 10.6, 0), (0, 1, 0), [(0, 3.4), (2.3, .1)], 6)
    # --- skály: ikosféra roztřesená šumem, hranatá ---
    def balvan(jm, r, zmack, mat, seed, del_=2, hrana=True, tmava=.55):
        import bmesh
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=del_, radius=1); V = np.array([v.co[:] for v in bm.verts]); F = np.array([[v.index for v in f.verts] for f in bm.faces]); bm.free(); q = np.random.default_rng(seed); W = q.normal(size=(7, 3)); fz = q.uniform(0, 6, 7)
        k = 1 + sum(.11 * np.sin(V @ (W[i] * 1.6) + fz[i]) for i in range(7)); V = V * k[:, None] * np.array([r, r * zmack, r * .85]); V[:, 1] += r * zmack * .35
        if hrana: P = V[F].reshape(-1, 3); G = np.arange(len(P)).reshape(-1, 3); N = np.repeat(jedn(np.cross(P[1::3] - P[0::3], P[2::3] - P[0::3])), 3, 0); C = np.repeat(q.uniform(.78, 1.12, len(F)), 3) * np.clip(tmava + (P[:, 1] / (r * zmack)) * .5, tmava, 1.1)
        else: P, G, N, C = V, F, jedn(normaly(V, F) + [0, .4, 0]), np.clip(.45 + (V[:, 1] / (r * zmack)) * .45, .35, 1.15)
        s.uzel(jm, True).dej(mat, P, G, N, C)
    balvan('skala_1', 5, .8, 'skala', 3); balvan('skala_2', 4, 1.5, 'skala', 8); balvan('skala_3', 6, .5, 'skala', 21)
    for jm, seed in (('dzungle_1', 5), ('dzungle_2', 12)): koruny(s.uzel(jm, False), seed); koruny(s.uzel(jm + '_lod', False), seed, 7, 1)      # zdálky a na telefon
    # --- vrak: žebra a kýl na boku ---
    d = s.uzel('vrak'); K = np.array([[x, -.6 + .012 * x * x * .1, 0] for x in np.linspace(-13, 13, 9)]); d.trubka('drevo_tmave', K, .45, 5, barva=.7)
    for i, x in enumerate(np.linspace(-11, 10, 12)):
        sir = 4.4 * math.sqrt(max(.1, 1 - (x / 14)**2)); vy = 4.2 + 1.2 * abs(x / 12)
        for zn in (1, -1):
            u = rng.uniform(.45, 1.0) if zn > 0 else rng.uniform(.7, 1.05); t = np.linspace(0, u, 6); d.trubka('drevo_tmave', np.c_[np.full(6, x), -.4 + vy * t**1.6, zn * sir * np.sin(t * math.pi / 2)], np.linspace(.3, .17, 6), 4, barva=rng.uniform(.6, .95))
    for y, z, a, b in ((.7, -2.9, -9, 7), (1.6, -3.7, -10, 4), (2.6, -4.1, -8, 9), (.7, 2.9, -6, 8)): d.tram('drevo', (a, y, z), (b, y, z), .2, .7, barva=rng.uniform(.4, .6))
    d.tram('drevo', (3, 0, 1), (9, 9.5, 4), .45, .45, barva=.55)
    return s


if __name__ == '__main__':
    s = postav()
    from mathutils.bvhtree import BVHTree  # noqa: F401
    for jm, (rod, pos, d) in s.uzly.items():               # každý díl stíní jen sám sebe
        if not d.ao: continue
        j = Dily(); j.uzly[jm] = (rod, pos, d); L.zastin(j, 40)
    cesta = os.path.join(L.KOREN, 'public', 'models', 'ostrov.glb'); L.zapis(s, cesta, 'ostrov')
    for jm, (_, _, d) in s.uzly.items(): print(f"{jm:12} {sum(len(q['F']) for q in d.dily):5} trojúhelníků")
    print(cesta, os.path.getsize(cesta), 'B')
