"""Postaví v Blenderu plachetnici do hry a uloží ji jako .glb (detail a zjednodušená LOD verze).

Trup se počítá z tabulky čar, takěláž ze seznamu stěžňů, zastínění (AO) se peče do barev vrcholů.
Další lodě se přidají jako další záznam ve slovníku LODE.
Spuštění: python3 tools/blender/lode.py fregata            -> public/models/fregata.glb + fregata-lod.glb
          python3 tools/blender/lode.py vse                -> všechny záznamy z LODE
          python3 tools/blender/lode.py kontrola soubor.glb -> vypíše a ověří obsah souboru
Potřebuje balíček bpy 5.3 (Blender bez okna) a numpy.

Souřadnice jsou rovnou herní (glTF): +X příď, +Y nahoru, +Z pravobok, metry, hladina y = 0.
"""
import json, math, os, random, struct, sys
import numpy as np
import bpy  # noqa: F401  (mathutils je součástí bpy)
from mathutils import Vector
from mathutils.bvhtree import BVHTree

KOREN = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))


def lin(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]


# název: (barva, drsnost, kov, svit, oboustranný)
MATERIALY = {
    'trup_barva': (0x1D3052, .48, 0, None, False),
    'trup_pruh': (0xF0E9D6, .60, 0, None, False),
    'podvodni': (0x8E5B3C, .55, .15, None, False),
    'drevo': (0xC79F66, .58, 0, None, False),
    'drevo_tmave': (0x5C4330, .70, 0, None, False),
    'paluba': (0xD6BF95, .85, 0, None, False),
    'zlato': (0xE8AE3C, .38, .35, None, False),
    'kov': (0x24262B, .45, .30, None, False),
    'lano': (0x42362A, .95, 0, None, False),
    'platno': (0xF7F0DF, .95, 0, None, True),
    'sklo': (0x8C7A58, .12, 0, (0xFFA83C, .28), False),
    'latka': (0xF7F5EE, .90, 0, None, True),
    'trup_lem': (0x22201F, .62, 0, None, False),       # tmavé obruby mezi řadami děl
    'veslo': (0xC9A46C, .70, 0, None, False),
    'kost': (0xD9CDB0, .75, 0, None, False),
    'latka_tmava': (0x2A2624, .95, 0, None, False),
    'kamen': (0xB3A68D, .92, 0, None, False),
    'rimsa': (0xCBBFA6, .88, 0, None, False),
    'dlazba': (0x8F8676, .95, 0, None, False),
    'skala': (0x776B5B, .97, 0, None, False),
    'trava': (0x55603A, 1.0, 0, None, False),
    'omitka': (0xD9CDB4, .92, 0, None, False),
    'tasky': (0x9A4B32, .85, 0, None, False),
}

# ---------- parametry lodí ----------

FREGATA = dict(
    # čáry trupu po výškách: y, poměr šířky, x přídě, tvar přídě (p, q), x zádě, tvar zádě p, šířka zádě
    cary=[
        (-3.60, .030, 16.6, 1.50, 1.20, -19.4, 1.3, .030),
        (-3.35, .200, 17.0, 1.55, 1.15, -19.5, 1.3, .030),
        (-2.90, .600, 17.7, 1.60, 1.12, -19.6, 1.4, .030),
        (-2.20, .830, 18.5, 1.70, 1.08, -19.8, 1.6, .030),
        (-1.20, .950, 19.2, 1.90, .97, -20.0, 1.9, .030),
        (0.00, 1.00, 19.7, 2.15, .84, -20.2, 2.4, .035),
        (1.00, 1.00, 20.0, 2.30, .75, -20.35, 2.9, .13),
        (1.80, .990, 20.2, 2.40, .69, -20.5, 3.1, .46),
        (2.40, .975, 20.3, 2.50, .65, -20.8, 3.0, .70),
        (3.20, .945, 20.45, 2.60, .61, -21.3, 2.8, .80),
        (4.20, .905, 20.6, 2.70, .57, -21.7, 2.6, .80),
        (5.20, .880, 20.7, 2.75, .55, -21.95, 2.5, .77),
        (7.50, .840, 20.8, 2.80, .53, -22.4, 2.4, .70),
    ],
    sirka=11.6, x_max=1.5,
    prohyb=(.65, .80),                          # zdvih boku (sheer) na přídi a na zádi
    pruhy=[(2.00, 3.32)],                       # bílé pásy s děly: spodek, vršek nad hladinou uprostřed lodi
    dela=dict(n=13, x0=15.4, roztec=2.6, spodek=2.16, vrsek=3.14, sirka=1.0),
    zabradli=4.95,                              # horní hrana pevného boku
    paluba=3.95, spodni_paluba=1.62,
    schody=[(-6.6, .48), (-13.0, .95)],         # od tohoto x dozadu je bok o tolik vyšší
    otvor=(7.4, -.9),                           # kuhl: otevřený střed lodi mezi přední a zadní palubou
    galerie=(-17.35, 6),                        # začátek boční galerie, počet oken na zrcadle
    # stěžně: x, vršek koše, vršek čnělky (saling), vršek stěžně, poloměr, úpony na stranu,
    # ráhna: (výška, půl délky, výška spodního lemu, půl šířky lemu, prohnutí) od spodního; None = bez plachty
    stezne=[
        dict(x=12.2, kos=18.4, saling=30.3, spicka=43.6, r=.42, vanty=6, rahna=[
            (17.3, 11.4, 8.3, 10.4, 2.5), (29.0, 8.7, 17.9, 10.6, 2.5), (36.0, 5.9, 29.7, 8.0, 1.35)]),
        dict(x=-3.4, kos=20.0, saling=33.0, spicka=47.9, r=.47, vanty=7, rahna=[
            (18.8, 12.5, 8.9, 11.3, 2.7), (31.7, 9.6, 19.4, 11.7, 2.8), (39.4, 6.5, 32.4, 8.9, 1.5)]),
        dict(x=-13.8, kos=16.6, saling=26.6, spicka=38.6, r=.34, vanty=5, rahna=[
            (15.5, 8.4, None, None, 0), (25.4, 6.7, 16.0, 7.8, 2.0), (31.6, 4.6, 26.0, 6.2, 1.05)]),
    ],
    celen=dict(pata=(16.9, 5.0), cap=(27.6, 9.3), spicka=(36.4, 12.9)),
    # kosatky: (bod na čelenu 0..1 od capu ke špičce), výška na předním stěžni, úsek stěhu, cíp (x, y)
    kosatky=[(.97, 38.5, (.03, .66), (24.6, 12.6)), (.50, 32.5, (.03, .70), (20.6, 10.4)), (.02, 29.0, (.04, .72), (17.2, 8.3))],
    vratiplachta=dict(rahno=(14.4, 5.9, 17.6), vyloz=(6.35, 7.1, 7.0)),   # výška u stěžně, délka, výška konce
    cluny=True,
)


# ---------- pomocná matematika ----------

def pchip(x, y):
    """Hladké monotónní proložení tabulky."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    h = np.diff(x); d = np.diff(y) / h
    m = np.zeros_like(y); m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])

    def f(q):
        q = np.clip(np.asarray(q, float), x[0], x[-1])
        i = np.clip(np.searchsorted(x, q, 'right') - 1, 0, len(x) - 2)
        t = (q - x[i]) / h[i]
        return ((2 * t**3 - 3 * t**2 + 1) * y[i] + (t**3 - 2 * t**2 + t) * h[i] * m[i]
                + (-2 * t**3 + 3 * t**2) * y[i + 1] + (t**3 - t**2) * h[i] * m[i + 1])
    return f


def krivka(body, n):
    """Catmull-Rom danými body, n vzorků."""
    P = np.asarray(body, float); P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for s in np.linspace(0, len(P) - 3, n):
        i = min(int(s), len(P) - 4); t = s - i; a, b, c, d = P[i:i + 4]
        out.append(.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    return np.array(out)


def jedn(v):
    v = np.asarray(v, float); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def normaly(V, F):
    N = np.zeros_like(V)
    n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    for k in range(3): np.add.at(N, F[:, k], n)
    return jedn(N)


def mriz_F(r, c, obrat=False):
    i = np.arange(r * c).reshape(r, c)
    a, b, d, e = i[:-1, :-1].ravel(), i[:-1, 1:].ravel(), i[1:, 1:].ravel(), i[1:, :-1].ravel()
    F = np.vstack([np.c_[a, b, d], np.c_[a, d, e]])
    return F[:, ::-1] if obrat else F


class Dilna:
    """Sbírá díly jednoho uzlu: materiál, vrcholy, normály, barvy, trojúhelníky."""
    def __init__(s, ao=True): s.dily = []; s.ao = ao

    def dej(s, mat, V, F, N=None, barva=1., uv=None, V1=None, N1=None, ao=None):
        V, F = np.asarray(V, float), np.asarray(F, int)
        # vyhodit zdegenerované trojúhelníky
        pl = np.linalg.norm(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]), axis=1); F = F[pl > 1e-7]
        if N is None: N = normaly(V, F)
        C = np.ones((len(V), 3)); C *= np.asarray(barva, float).reshape(-1, 1) if np.ndim(barva) == 1 and len(barva) == len(V) and len(V) != 3 else np.asarray(barva, float)
        s.dily.append(dict(mat=mat, V=V, N=np.asarray(N, float), C=C, F=F, uv=uv, V1=V1, N1=N1, ao=s.ao if ao is None else ao))

    def zrcadli(s, od):
        """Díly přidané od značky zkopíruje na druhý bok."""
        z = np.array([1, 1, -1.])
        for d in list(s.dily[od:]):
            s.dily.append(dict(d, V=d['V'] * z, N=d['N'] * z, C=d['C'].copy(), F=d['F'][:, ::-1]))

    # --- plochy ---
    def mrizka(s, mat, P, obrat=False, barva=1., N=None, **k):
        r, c = P.shape[:2]; V = P.reshape(-1, 3)
        s.dej(mat, V, mriz_F(r, c, obrat), None if N is None else N.reshape(-1, 3), barva, **k)

    def prkna(s, mat, P, rng, obrat=False, N=None, delka=(5, 9), rozptyl=.07, zaklad=.95, **k):
        """Mřížka po prknech: každý pás řádků má vlastní odstín, takže jsou vidět spáry."""
        r, c = P.shape[:2]
        if N is None: N = normaly(P.reshape(-1, 3), mriz_F(r, c, obrat)).reshape(P.shape)
        for i in range(r - 1):
            a = 0
            while a < c - 1:
                b = min(c - 1, a + rng.randint(*delka))
                if c - 1 - b < 3: b = c - 1
                t = zaklad + rng.uniform(-rozptyl, rozptyl)
                s.mrizka(mat, P[i:i + 2, a:b + 1], obrat, (t, t * rng.uniform(.985, 1.0), t * rng.uniform(.95, 1.0)), N[i:i + 2, a:b + 1], **k)
                a = b

    def ctyruh(s, mat, a, b, c, d, barva=1., **k):
        s.dej(mat, [a, b, c, d], [[0, 1, 2], [0, 2, 3]], None, barva, **k)

    # --- tělesa ---
    def kvadr(s, mat, stred, rozm, osy=None, barva=1., bez=(), **k):
        """Kvádr; osy = tři jednotkové vektory, bez = vynechané stěny ('+y' apod.)."""
        o = np.eye(3) if osy is None else jedn(np.asarray(osy, float)); c = np.asarray(stred, float); h = np.asarray(rozm, float) / 2
        if np.dot(np.cross(o[0], o[1]), o[2]) < 0: o = o.copy(); o[2] = -o[2]
        V, F, N = [], [], []
        for i in range(3):
            j, l = (i + 1) % 3, (i + 2) % 3
            for zn in (1, -1):
                if ('+' if zn > 0 else '-') + 'xyz'[i] in bez: continue
                z = len(V)
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    V.append(c + zn * h[i] * o[i] + a * h[j] * o[j] + b * h[l] * o[l]); N.append(zn * o[i])
                F += [[z, z + 1, z + 2], [z, z + 2, z + 3]] if zn > 0 else [[z, z + 2, z + 1], [z, z + 3, z + 2]]
        s.dej(mat, V, F, N, barva, **k)

    def tram(s, mat, a, b, w, h, nahoru=(0, 1, 0), barva=1., bez=(), **k):
        """Hranol z bodu a do b (šířka w vodorovně, h svisle)."""
        a, b = np.asarray(a, float), np.asarray(b, float); d = jedn(b - a)
        bok = jedn(np.cross(d, nahoru)); up = np.cross(bok, d)
        s.kvadr(mat, (a + b) / 2, (np.linalg.norm(b - a), h, w), (d, up, bok), barva, bez, **k)

    def trubka(s, mat, body, r, n=6, konce=True, barva=1., faze=0., **k):
        P = np.asarray(body, float); m = len(P); r = np.broadcast_to(np.asarray(r, float), (m,))
        T = jedn(np.gradient(P, axis=0)); u = np.array([0, 1, 0.]) if abs(T[0][1]) < .9 else np.array([1., 0, 0])
        V = []
        for i in range(m):
            u = jedn(u - T[i] * np.dot(u, T[i])); w = np.cross(T[i], u)
            for j in range(n):
                a = 2 * math.pi * j / n + faze
                V.append(P[i] + r[i] * (math.cos(a) * u + math.sin(a) * w))
        V = np.array(V); F = []
        for i in range(m - 1):
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                F += [[a, b, b + n], [a, b + n, a + n]]
        C = np.asarray(barva, float)
        if C.ndim == 2: C = np.repeat(C, n, 0)
        elif C.ndim == 1 and len(C) == m and m != 3: C = np.repeat(C[:, None], n, 0) * np.ones(3)
        s.dej(mat, V, F, None, C, **k)
        if konce:
            for i, zn in ((0, -1), (m - 1, 1))[:2 if konce is True else 1]:           # konce=1: jen začátek
                if r[i] < .012: continue
                v = V[i * n:(i + 1) * n]; f = [[0, j, j + 1] if zn > 0 else [0, j + 1, j] for j in range(1, n - 1)]
                s.dej(mat, v, f, np.tile(T[i] * zn, (n, 1)), C[i * n] if C.ndim == 2 else barva, **k)

    def tocene(s, mat, bod, osa, profil, n=8, **k):
        """Soustružené těleso: profil = [(vzdálenost po ose, poloměr)]."""
        b, o = np.asarray(bod, float), jedn(osa)
        s.trubka(mat, [b + o * t for t, _ in profil], [q for _, q in profil], n, **k)

    def kotouc(s, mat, c, n, r, k, barva):
        n = jedn(n); u = jedn(np.cross(n, [0, 1, 0])); w = np.cross(n, u); q = np.arange(k) * 2 * math.pi / k
        s.dej(mat, np.asarray(c) + r * (np.cos(q)[:, None] * u + np.sin(q)[:, None] * w), [[0, i, i + 1] for i in range(1, k - 1)], np.tile(n, (k, 1)), barva, ao=False)

    def lano(s, a, b, r, pruhyb=0., n=1, barva=1., mat='lano'):
        a, b = np.asarray(a, float), np.asarray(b, float); t = np.linspace(0, 1, n + 1)[:, None]
        P = a + (b - a) * t; P[:, 1] -= pruhyb * 4 * (t * (1 - t))[:, 0]
        s.trubka(mat, P, r, 3, False, barva, ao=False)

    def lista(s, mat, P, w, h, bok=None, barva=1., konce=True, bez=(), **k):
        """Profilová lišta tažená po křivce: w do strany (bok), h nahoru, na bodech je střed spodku."""
        P = np.asarray(P, float); T = jedn(np.gradient(P, axis=0))
        B = jedn(np.cross(T, [0, 1, 0])) if bok is None else jedn(np.broadcast_to(bok, P.shape)); U = jedn(np.cross(B, T)); U *= np.sign(U[:, 1:2] + 1e-9)
        w = np.broadcast_to(np.asarray(w, float), (len(P),))[:, None] / 2; h = np.broadcast_to(np.asarray(h, float), (len(P),))[:, None]
        r = [P - B * w, P + B * w, P + B * w + U * h, P - B * w + U * h]
        obr = np.dot(np.cross(T[0], B[0]), U[0]) > 0
        for i in range(4):                                                       # 0 spodek, 1 strana +bok, 2 vršek, 3 strana -bok
            if i in bez: continue
            s.mrizka(mat, np.stack([r[i], r[(i + 1) % 4]]), obr, barva, **k)
        if konce:
            for i, z in ((0, True), (-1, False)):
                q = [x[i] for x in r]
                if z == obr: q = q[::-1]
                s.ctyruh(mat, *q, barva=barva, **k)

    def elipsoid(s, mat, c, r, n=8, m=5, osy=None, **k):
        o = np.eye(3) if osy is None else jedn(np.asarray(osy, float)); P = []
        for i in range(m + 1):
            f = math.pi * i / m
            P.append([np.asarray(c) + (np.array([math.sin(f) * math.cos(a) * r[0], math.cos(f) * r[1], math.sin(f) * math.sin(a) * r[2]])) @ o for a in np.linspace(0, 2 * math.pi, n + 1)])
        P = np.array(P); V = P.reshape(-1, 3); q = (V - np.asarray(c)) @ o.T / np.array(r)**2
        F = mriz_F(m + 1, n + 1); N = jedn(q @ o)
        if np.sum(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) * N[F[:, 0]]) < 0: F = F[:, ::-1]
        s.dej(mat, V, F, N, **k)


# ---------- trup ----------

class Lod:
    def __init__(s, p, detail):
        s.p, s.D, s.rng = p, detail, random.Random(1805)
        t = np.array(p['cary']); s.T = [pchip(t[:, 0], t[:, i]) for i in range(1, 8)]
        s.uzly, s.prazdne = {}, {}                       # jméno -> (rodič, posun, Dilna) / (rodič, posun)
        s.trup = s.uzel('trup', None, (0, 0, 0))
        d = p['dela']; s.x_del = [d['x0'] - i * d['roztec'] for i in range(d['n'])]

    def kotva(s, jmeno, bod, meritko=1.):
        """Prázdný uzel, na který hra pověsí ozdobu strany (viz OZDOBY)."""
        s.prazdne[jmeno] = (None, np.asarray(bod, float), meritko)

    def uzel(s, jmeno, rodic, posun, ao=True):
        d = Dilna(ao); s.uzly[jmeno] = (rodic, np.asarray(posun, float), d); return d

    # --- čáry ---
    def sh(s, x):
        a, b = s.p['prohyb']; x = np.asarray(x, float)
        return np.where(x > 0, a * (np.abs(x) / 21)**2, b * (np.abs(x) / 21)**2)

    def pul(s, x, y):
        """Půl šířky trupu v místě x a výšce y."""
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
        sir, xs, pf, qf, xz, pa, ez = [f(y) for f in s.T]; xm = s.p['x_max']; m = sir * s.p['sirka'] / 2
        f = np.clip((x - xm) / (xs - xm), 0, 1); a = np.clip((xm - x) / (xm - xz), 0, 1)
        return np.where(x > xm, np.maximum((1 - f**pf)**qf * m, .16), np.maximum((1 - (1 - ez) * a**pa) * m, .16))

    def sloupce(s):
        """Vztažná x sloupců trupu; kopírují hrany střílen (v LOD střílny nejsou vyříznuté)."""
        if not s.D: return np.array([20.3, 20.0, 19.2, 17.8, 15.8, 13., 9., 4., -2., -8., -13., -17.2, -21.])
        w = s.p['dela']['sirka'] / 2; c = []
        for x in s.x_del: c += [x + w, x - w] + ([x - s.p['dela']['roztec'] / 2] if s.D else [])
        if s.D: c.pop()
        a, b = c[0], c[-1]
        pr = [20.3 - (20.3 - a) * t for t in ((0, .02, .07, .15, .27, .42, .6, .8) if s.D else (0, .06, .25, .55))]
        zd = [b + (-21 - b) * t for t in ((.2, .4, .6, .8, 1) if s.D else (.5, 1))]
        return np.array(pr + c + zd)

    def bod(s, xr, zakl, k=1., bok=1):
        """Bod boku: vztažné x, výška uprostřed lodi, podíl prohybu."""
        xr = np.asarray(xr, float); x = xr.copy()
        for _ in range(4):
            y = zakl + k * s.sh(x); xs, xz = s.T[1](y), s.T[4](y)
            x = np.where(xr > 9, 9 + (xr - 9) * (xs - 9) / (20.3 - 9), np.where(xr < -12, -12 + (xr + 12) * (xz + 12) / (-21 + 12), xr))
        y = zakl + k * s.sh(x); return np.stack([x, y, bok * s.pul(x, y)], -1)

    def kolmice(s, xr, zakl, k=1.):
        """Vnější normála boku."""
        e = .05; tx = s.bod(np.asarray(xr) + e, zakl, k) - s.bod(np.asarray(xr) - e, zakl, k); ty = s.bod(xr, zakl + e, k) - s.bod(xr, zakl - e, k)
        return jedn(np.cross(tx, ty))

    def navic(s, x):
        v = 0.
        for x0, h in s.p['schody']:
            if x <= x0: v = h
        return v

    def paluba_y(s, x): return s.p['paluba'] + float(s.sh(x))

    # --- plášť ---
    def plast(s):
        T, p, D, rng = s.trup, s.p, s.D, s.rng; sl = s.sloupce(); g = p['dela']; zn = len(T.dily)
        (b0, b1), = p['pruhy']; zab = p['zabradli']
        radky = [(-3.55, 0, 'podvodni'), (-3.35, 0, 'podvodni'), (-2.9, 0, 'podvodni'), (-2.1, 0, 'podvodni'), (-1.0, 0, 'podvodni'),
                 (.28, 0, 'trup_barva'), (.85, .4, 'trup_barva'), (1.45, .8, 'trup_barva'), (b0, 1, 'trup_pruh'), (g['spodek'], 1, 'port'), (g['vrsek'], 1, 'trup_pruh'),
                 (b1, 1, 'trup_barva'), (3.72, 1, 'trup_barva'), (4.12, 1, 'trup_barva'), (4.53, 1, 'trup_barva'), (zab, 1, None)]
        if D: radky = [r for r in radky if r[0] not in (-3.35, -2.1, .85)]
        else: radky = [r for r in radky if r[0] not in (-3.35, -2.1, -1.0, .85, g['spodek'], g['vrsek'], 3.72, 4.53)]
        P = np.stack([s.bod(sl, y, k) for y, k, _ in radky]); r, c = P.shape[:2]
        N = normaly(P.reshape(-1, 3), mriz_F(r, c, False)).reshape(P.shape)
        if N[r // 2, c // 2, 2] < 0: N = -N
        F0 = mriz_F(2, 2); q = P[5:7, 20:22].reshape(-1, 3) if D else P[4:6, 7:9].reshape(-1, 3)
        obr = np.cross(q[F0[0, 1]] - q[F0[0, 0]], q[F0[0, 2]] - q[F0[0, 0]])[2] < 0; s.obr = obr
        s.port_sl = [int(np.argmin(np.abs(sl - (x + g['sirka'] / 2)))) for x in s.x_del]
        for i, (y, k, m) in enumerate(radky[:-1]):
            if m == 'port':
                useky, a = [], 0
                for j in s.port_sl: useky.append((a, j)); a = j + 1
                useky.append((a, c - 1))
                for a, b in useky: T.mrizka('trup_pruh', P[i:i + 2, a:b + 1], obr, .95, N[i:i + 2, a:b + 1])
            elif D and m != 'podvodni': T.prkna(m, P[i:i + 2], rng, obr, N[i:i + 2], rozptyl=.05, zaklad=.94)
            elif m == 'podvodni':                                                # měď pod vodou v jednom kuse
                if i == 0: j = [q[2] for q in radky].index('trup_barva') + 1; T.mrizka(m, P[:j], obr, .92, N[:j])
            else: T.mrizka(m, P[i:i + 2], obr, .95, N[i:i + 2])
        s.sl = sl
        # zvýšený bok na zadní palubě
        kr = [x for x, _ in p['schody']] + [-21.0]
        for (x0, h), x1 in zip(p['schody'], kr[1:]):
            xs = np.linspace(x0, x1, 8 if D else 3); od = zab - .01
            Q = np.stack([s.bod(xs, od), s.bod(xs, zab + h)]); (T.prkna if D else lambda m, P, r, o: T.mrizka(m, P, o))('trup_barva', Q, rng, obr)
        # vnitřek nástavby boku + horní lišta
        s.useky = [(20.05, kr[0], 0.)] + [(x0, x1, h) for (x0, h), x1 in zip(p['schody'], kr[1:])]
        for x0, x1, h in s.useky:
            n = max(3, int((x0 - x1) / (1.3 if D else 4))); xs = np.linspace(x0, x1, n)
            if x0 > 19: xs = np.concatenate([[20.3 - .0, 20.1, 19.6, 18.8], np.linspace(17.6, x1, n)]) if D else np.concatenate([[20.3, 19.2], np.linspace(17., x1, n)])
            vr = s.bod(xs, zab + h); nn = s.kolmice(xs, zab + h) * [1, 0, 1]; nn = jedn(nn)
            vn = vr - nn * .26; vn[:, 2] = np.maximum(vn[:, 2], .02); vn[0, 2] = vn[0, 2] if x0 < 19 else .02
            sp = vn.copy(); sp[:, 1] = p['paluba'] - .05 + s.sh(sp[:, 0]); sp[:, 0] = np.maximum(sp[:, 0], s.T[4](sp[:, 1]) + .12)
            T.mrizka('drevo', np.stack([sp, vn]), not obr, (.80, .62, .50))
            s.vnitrni = getattr(s, 'vnitrni', []) + [vn]
            stred = (vr + vn) / 2; stred[:, 1] -= .02
            T.lista('drevo', stred, .46, .13, None, .95, bez=(0,))
            if h: T.kvadr('trup_barva', (x0 - .02, (s.bod(x0, zab)[1] + vr[0, 1]) / 2, stred[0, 2]), (.12, vr[0, 1] - s.bod(x0, zab)[1] + .02, .40))
        # střílny: ostění, dno, poklop, dělo
        w = g['sirka'] / 2
        for i, x in enumerate(s.x_del):
            n = s.kolmice(x, 2.6); j = s.port_sl[i]                               # rohy: vpředu dole, vzadu dole, vzadu nahoře, vpředu nahoře
            a = [q[2] for q in radky].index('port') if D else 0; R = [P[a, j], P[a, j + 1], P[a + 1, j + 1], P[a + 1, j]] if D else [s.bod(x + q, y) for q, y in ((w, g['spodek']), (-w, g['spodek']), (-w, g['vrsek']), (w, g['vrsek']))]
            st = np.mean(R, 0); I = [q - n * .27 for q in R]
            if D:
                for e in range(4): f = (e + 1) % 4; q = [R[f], R[e], I[e], I[f]]; dov = np.dot(np.cross(q[1] - q[0], q[2] - q[0]), (st - n * .13) - (R[e] + I[f]) / 2) > 0; T.ctyruh('drevo', *(q if dov else q[::-1]), barva=(.62, .42, .30))
            I2 = I if D else [q + n * .10 for q in R]
            q = I2 if np.dot(np.cross(I2[1] - I2[0], I2[2] - I2[0]), n) > 0 else I2[::-1]
            T.ctyruh('drevo_tmave', *q, barva=.10, ao=False)
            t = jedn(R[0] - R[1]); up = jedn(np.cross(n, t)); up = up if up[1] > 0 else -up
            hl = .84; uh = math.radians(48); sm = math.cos(uh) * up + math.sin(uh) * n
            pant = (R[2] + R[3]) / 2 + n * .05 + up * .03
            T.kvadr('trup_barva', pant + sm * hl * .47, (2 * w * .96, hl * .92, .07 if D else .02), (t, sm, np.cross(t, sm)), .95, bez=() if D else ('+x', '-x', '+y', '-y'))
            if D:                                                                 # vnitřní strana poklopu dřevěná
                nn = np.cross(t, sm); nn = nn if nn[1] < 0 else -nn
                T.kvadr('drevo', pant + sm * hl * .47 + nn * .037, (2 * w * .8, hl * .74, .03), (t, sm, nn), (.75, .55, .42), bez=('-z', '+x', '-x', '+y', '-y'))
            osa = jedn(np.array([n[0] * .55, 0, n[2]])); ust = st + osa * (1.0 if D else .9) - up * .04
            s.delo(ust, osa, detail=D and p['otvor'][1] < x < p['otvor'][0])
            s.prazdne[f'delo_P_{i + 1:02d}'] = (None, ust.copy()); s.prazdne[f'delo_L_{i + 1:02d}'] = (None, ust * [1, 1, -1])
        # obšívky a lišty podél boku
        for y, wd, hg, m, od, do in ((b0 - .10, .12, .10, 'drevo', 0, -4 if D else -1), (b1 + .02, .12, .09, 'zlato', 0, -4 if D else -1), (4.02, .13, .11, 'drevo', 0, None)):
            if not D and m != 'zlato': continue
            xs = sl[od:do]; xs = np.concatenate([xs[:6], xs[6:-1:2], xs[-1:]]) if D else xs; q = s.bod(xs, y, .8 if y < 1.5 else 1); T.lista(m, q, wd, hg, s.kolmice(xs, y) * [1, 0, 1], .95, konce=False, bez=(3,))
        T.zrcadli(zn)
        # kýl + ukončení zádě (zrcadlo) přes celou šířku
        T.mrizka('podvodni', np.stack([P[0], P[0] * [1, 1, -1]]), not obr, .7)
        s.radky = radky; s.P = P
        T.mrizka('trup_barva', np.stack([P[-4:, 0], P[-4:, 0] * [1, 1, -1]]), False, .9)                      # čelo vazu mezi oběma boky
        T.kvadr('drevo', (20.42, 5.05, 0), (.62, 1.5 if D else 1.4, .52), barva=.9)
        s.zrcadlo()

    def delo(s, ust, osa, detail):
        T, n = s.trup, 7; o = jedn(osa); r = .18
        if s.D:
            T.tocene('kov', ust, -o, [(0, r * .95), (.05, r * 1.14), (.22, r * .84), (1.42, r * 1.15)] + ([(1.9, r * 1.4), (2.3, r * 1.5), (2.4, r * .9), (2.55, r * .4)] if detail else []), n, konce=1)
            T.kotouc('kov', ust + o * .006, o, r * .6, n, .05)
        else: T.trubka('kov', [ust - o * .9, ust], [r * 1.25, r * 1.15], 4, False); T.kotouc('kov', ust, o, r * 1.15, 4, 1.)
        if detail:                                                                # lafeta stojí v otevřeném středu lodi
            y = s.p['spodni_paluba'] + float(s.sh(ust[0])); c = ust - o * 2.4; bok = np.cross(o, [0, 1, 0])
            for z in (-.27, .27): T.kvadr('drevo', [c[0] + bok[0] * z, (y + ust[1]) / 2 + .02, c[2] + bok[2] * z], (1.45, ust[1] - y - .1, .13), (o, [0, 1, 0], bok), (.85, .55, .42), bez=('-y',))

    def zad(s, u, y):
        """Plocha zrcadla: u -1..1 přes šířku, y výška."""
        x = s.T[4](y); return np.stack([x - .45 * (1 - u * u), y + 0 * u, u * s.pul(x, y)], -1)

    def zrcadlo(s):
        T, D = s.trup, s.D; u = np.linspace(-1, 1, 13 if D else 5); rady = [(q[-1, 1], m) for q, (_, _, m) in zip(s.P, s.radky)]
        vrch = s.bod(-21., s.p['zabradli'] + s.navic(-21))[1]
        rady = [(y, 'trup_barva' if m in ('port', 'trup_pruh', None) else m) for y, m in rady] + [(vrch, None)]
        G = np.stack([s.zad(u, np.full_like(u, y)) for y, _ in rady])
        N = normaly(G.reshape(-1, 3), mriz_F(len(rady), len(u))).reshape(G.shape); o = N[-2, len(u) // 2, 0] > 0; N = -N if o else N
        for i in range(len(rady) - 1): T.mrizka(rady[i][1], G[i:i + 2], o, .93, N[i:i + 2])
        # vnitřek zábradlí na zádi
        yp = s.paluba_y(-21.5) - .05; Q = np.stack([s.zad(u * .95, np.full_like(u, yp)), s.zad(u * .95, np.full_like(u, vrch))]); Q[0, :, 0] = s.T[4](yp) + .25; Q[1, :, 0] = s.T[4](vrch) + .25; T.mrizka('drevo', np.stack([Q[1], s.zad(u * .97, np.full_like(u, vrch - .01))]), not o, .8)
        T.mrizka('drevo', Q, not o, (.80, .62, .50))
        # koruna zádě (taffrail) – vyklenutá, zlacená
        q = s.zad(u, np.full_like(u, vrch)); q[:, 0] += .10; hor = .16 + .62 * np.cos(u * math.pi / 2)**1.5
        T.lista('trup_barva', q, .34, hor, (1, 0, 0)); q2 = q.copy(); q2[:, 1] += hor; T.lista('zlato', q2, .50, .13, (1, 0, 0))
        if not D: s.okna_zad(2); return
        # vodorovné zlacené lišty na zrcadle
        s.okna_zad(s.p['galerie'][1])

    def okno(s, c, vp, na, w, h, nx, ny, plne=True):
        """Okno: sklo, zlatý rám, bílé příčky."""
        T = s.trup; vp, na = jedn(vp), jedn(na); n = jedn(np.cross(vp, na)); c = np.asarray(c, float)
        g = lambda a, b, d: c + vp * a + na * b + n * d
        T.ctyruh('sklo', g(-w / 2, -h / 2, .03), g(w / 2, -h / 2, .03), g(w / 2, h / 2, .03), g(-w / 2, h / 2, .03), ao=False)
        if not plne: return
        f = .07
        for a, b, ww, hh in ((0, h / 2 + f / 2, w + 2 * f, f), (0, -h / 2 - f / 2, w + 2 * f, f), (-w / 2 - f / 2, 0, f, h), (w / 2 + f / 2, 0, f, h)):
            T.kvadr('zlato', g(a, b, .05), (ww, hh, .14), (vp, na, n), bez=('-z',) + (s.p.get('ram_bez', ()) if a == 0 else ('+y', '-y') + s.p.get('ram_bez', ())))
        for i in range(1, nx): a = -w / 2 + w * i / nx; T.ctyruh('trup_pruh', g(a - .02, -h / 2, .05), g(a + .02, -h / 2, .05), g(a + .02, h / 2, .05), g(a - .02, h / 2, .05), ao=False)
        for i in range(1, ny): b = -h / 2 + h * i / ny; T.ctyruh('trup_pruh', g(-w / 2, b - .02, .05), g(w / 2, b - .02, .05), g(w / 2, b + .02, .05), g(-w / 2, b + .02, .05), ao=False)

    def okna_zad(s, n):
        T, D = s.trup, s.D; yo = 4.05; h = 1.02
        def rozklad(u, y):
            a, b = s.zad(np.array(u - .02), np.array(y)), s.zad(np.array(u + .02), np.array(y)); c, d = s.zad(np.array(u), np.array(y - .05)), s.zad(np.array(u), np.array(y + .05))
            return s.zad(np.array(u), np.array(y)), b - a, d - c
        if not D:                                                                # jeden svítící pás
            for u in (-.6, -.2, .2, .6): c, vp, na = rozklad(u, yo); s.okno(c - [.05, 0, 0], vp, na, 1.25, h, 1, 1, False)
        else:
            sir = 2 * s.pul(-21.6, yo) / n
            for i in range(n):
                u = -1 + (2 * i + 1) / n; c, vp, na = rozklad(u * .985, yo); s.okno(c - [.02, 0, 0], vp, na, sir * .70, h, 3, 4)
        u = np.linspace(-1.02, 1.02, 11 if D else 5)
        for y, ww, hh, m in ((3.22, .26, .13, 'zlato'), (4.86, .26, .13, 'zlato'), (2.55, .16, .10, 'zlato'), (5.62, .16, .09, 'zlato')):
            if not D and y in (2.55, 5.62): continue
            q = s.zad(u, np.full_like(u, y)); q[:, 0] -= .04; T.lista(m, q, ww, hh, (1, 0, 0))
        if D:
            # zlacené ornamenty: erb a rozviliny nad okny, jmenná deska pod nimi
            for zn in (1, -1):
                for u0, u1, y0, a in ((.16, .86, 5.27, .17),):
                    q = [s.zad(np.array(zn * (u0 + (u1 - u0) * t)), np.array(y0 + a * math.sin(t * 3 * math.pi))) - [.07, 0, 0] for t in np.linspace(0, 1, 16)]
                    T.trubka('zlato', q, np.linspace(.075, .03, 16), 4)
                    for t in (.17, .5, .83): c = s.zad(np.array(zn * (u0 + (u1 - u0) * t)), np.array(y0)) - [.08, 0, 0]; T.elipsoid('zlato', c, (.06, .10, .15), 5, 3)
            c = s.zad(np.array(0.), np.array(5.27)) - [.08, 0, 0]
            s.kotva('znak_zad', c + [-.02, .12, 0], .52)
            for i in range(n + 1):                                               # pilastry mezi okny
                u = np.clip(-1 + 2 * i / n, -.985, .985); q = np.stack([s.zad(np.array(u), np.array(y)) - [.05, 0, 0] for y in (3.32, 4.86)]); T.lista('zlato', q, .13, .07, (0, 0, 1), konce=False)
            for zn in (1, -1):                                                   # zlacené nároží a věnec na koruně zádě
                q = np.stack([s.zad(np.array(zn * .985), np.array(y)) - [.04, 0, 0] for y in (4.95, 5.6, 6.3, 6.7)]); T.trubka('zlato', q, [.10, .13, .10, .15], 5)
                q = [s.zad(np.array(zn * t), np.array(6.22 + .16 * math.cos(t * 9))) - [.06, 0, 0] for t in np.linspace(.12, .88, 10)]; T.trubka('zlato', q, np.linspace(.08, .035, 10), 4)
            for z in (-1.5, 0, 1.5): s.lucerna(z)
        elif s.p['schody']:
            for z in (-1.5, 0, 1.5): c = s.zad(np.array(z / 4), np.array(7.)); T.kvadr('sklo', [c[0] + .1, 8.2 if z == 0 else 7.9, z], (.35, .5, .35), ao=False)

    def lucerna(s, z):
        T = s.trup; vrch = s.bod(-21., s.p['zabradli'] + s.navic(-21))[1]; c = s.zad(np.array(z / 4), np.array(vrch)); x = c[0] + .05; y = vrch + (.75 if z == 0 else .58); v = 1.25 if z == 0 else 1.
        T.tocene('zlato', (x, y, z), (0, 1, 0), [(0, .05), (.30 * v, .05), (.34 * v, .16 * v)], 6)
        T.tocene('sklo', (x, y + .34 * v, z), (0, 1, 0), [(0, .13 * v), (.38 * v, .19 * v)], 6, konce=False, ao=False)
        T.tocene('zlato', (x, y + .72 * v, z), (0, 1, 0), [(0, .23 * v), (.05, .23 * v), (.17 * v, .10 * v), (.24 * v, .09 * v), (.32 * v, .01)], 6)

    def galerie(s):
        """Boční galerie: vypouklý zasklený výstupek u zádě."""
        T, D = s.trup, s.D; zn = len(T.dily); x0 = s.p['galerie'][0]
        prof = [(2.35, .02), (2.75, .30), (3.12, .62), (3.22, .80), (3.40, .72), (4.76, .72), (4.88, .84), (5.02, .80), (5.16, .50), (5.42, .28), (5.60, .0)]
        xs = np.array([0, .06, .14, .45, .75, 1.0]) if D else np.array([0, .12, 1.]); fx = np.interp(xs, [0, .06, .14, 1], [0, .62, 1, 1.])
        def g(y, o):
            xk = float(s.T[4](y)) + .01; x = x0 + (xk - x0) * xs; z = s.pul(x, y) + o * fx; return np.stack([x, np.full_like(x, y), z], -1)
        if not D: prof = [prof[i] for i in (0, 3, 5, 6, 9)]
        G = np.stack([g(y, o) for y, o in prof]); m = ['trup_barva', 'trup_barva', 'zlato', 'zlato', 'trup_barva', 'zlato', 'zlato', 'trup_barva', 'trup_barva', 'trup_barva'] if D else ['trup_barva', 'trup_barva', 'zlato', 'trup_barva']
        # xs běží dozadu, řádky nahoru -> vnější strana +Z
        for i in range(len(prof) - 1): T.mrizka(m[i], G[i:i + 2], True, .95)
        # zadní stěna navazuje na zrcadlo
        vn = np.stack([[float(s.T[4](y)) + .01, y, float(s.pul(s.T[4](y), y)) - .15] for y, _ in prof]); A = np.stack([G[:, -1], vn], 1); T.mrizka('trup_barva', A, True, .95)
        i0 = [y for y, _ in prof].index(3.40 if D else 3.22); yo = 4.07
        q0_, q1_ = g(3.40, .72), g(4.76, .72); q = (q0_ + q1_) / 2; sv = q1_ - q0_
        if D:
            for a, b, ww in ((2, 3, 1.0), (3, 4, 1.0), (4, 5, .82)): c = (q[a] + q[b]) / 2; s.okno(c + [0, 0, .03], q[a] - q[b], sv[a], ww, 1.0, 3, 4)
            c = (q[1] + q[2]) / 2; s.okno(c, q[1] - q[2], sv[1], .42, 1.0, 1, 4)
            e = (q[-1] + [vn[0][0] + (q[-1][0] - vn[0][0]), 0, q[-1][2] - .72]) / 2; e = np.array([q[-1][0], yo, q[-1][2] - .36]); s.okno(e - [.03, 0, 0], (0, 0, 1), sv[-1] * [1, 1, 0], .42, 1.0, 1, 4)
            for a in (2, 3, 4): T.elipsoid('zlato', q[a] + [0, .92, .06], (.16, .10, .06), 5, 3)
            k = g(2.95, .5); T.trubka('zlato', krivka([k[1] + [0, .0, .08], (k[2] + k[3]) / 2 + [0, -.22, .02], k[4] + [0, -.1, .08], k[5] + [.1, .05, .08]], 9), .07, 4)
            T.elipsoid('zlato', g(2.45, .12)[3] + [0, -.05, 0], (.28, .24, .16), 8, 4)
        else: c = (q[1] + q[2]) / 2; s.okno(c + [0, 0, .04], q[1] - q[2], sv[1], 3.0, 1.0, 1, 1, False)
        T.zrcadli(zn)

    # --- paluby ---
    def paluby(s):
        T, D, rng, p = s.trup, s.D, s.rng, s.p; a, b = p['otvor']; zab = p['zabradli']
        def obrys(x):                                                            # vnitřní půlšířka paluby
            y = s.paluba_y(x); return max(.05, float(s.pul(x, y)) - .20 * (1 + max(0, (x - 15)) * .12))
        def kus(xs, n, u0=-1, u1=1, jas=.96):
            u = np.linspace(u0, u1, n + 1); G = np.array([[[x, s.paluba_y(x) + .13 * (1 - q * q), q * obrys(x)] for x in xs] for q in u])
            (T.prkna('paluba', G, rng, True, rozptyl=.15, zaklad=jas - .13) if D else T.mrizka('paluba', G, True, .93))
        k = 26 if D else 4
        kus(np.linspace(a, 19.95, 15 if D else 5), k); kus(np.linspace(-21.75, b, 18 if D else 6), k)
        xs = np.linspace(b, a, 9 if D else 2)
        for z in (1, -1):                                                        # ochozy kolem otvoru
            G = np.array([[[x, s.paluba_y(x) + .04, z * (obrys(x) - q)] for x in xs] for q in np.linspace(0, 1.45, 6 if D else 2)])
            (T.prkna('paluba', G, rng, z < 0) if D else T.mrizka('paluba', G, z < 0, .93))
            if D:
                q = np.array([[x, s.paluba_y(x) - .24, z * (obrys(x) - 1.45)] for x in xs]); T.lista('drevo', q, .14, .34, (0, 0, 1), .9)
        # spodní (dělová) paluba viditelná otvorem
        ys = p['spodni_paluba']; xs = np.linspace(b - 2.2, a + 2.2, 10 if D else 3); u = np.linspace(-1, 1, 21 if D else 3)
        G = np.array([[[x, ys + float(s.sh(x)), q * (float(s.pul(x, 2.2)) - .3)] for x in xs] for q in u])
        (T.prkna('paluba', G, rng, True, rozptyl=.08, zaklad=.80) if D else T.mrizka('paluba', G, True, .55))
        for z in (1, -1):
            q0 = np.array([[x, ys, z * (float(s.pul(x, 2.6)) - .32)] for x in xs]); q1 = np.array([[x, s.paluba_y(x), z * (float(s.pul(x, 4)) - .32)] for x in xs]); T.mrizka('drevo', np.stack([q0, q1]), z > 0, (.72, .5, .38))
        for x, zn in ((a + 2.2, -1), (b - 2.2, 1)):                               # stíněné přepážky pod palubami
            w = float(s.pul(x, 2.6)) - .2; q = [(x, ys, -w), (x, ys, w), (x, s.paluba_y(x), w), (x, s.paluba_y(x), -w)]; T.ctyruh('drevo_tmave', *(q if zn < 0 else q[::-1]), barva=.45)
        for x, zn in ((a, -1), (b, 1)):                                           # čela palub
            w = obrys(x); T.kvadr('drevo', (x + zn * .02, s.paluba_y(x) - .08, 0), (.14, .36, 2 * w - .2), barva=.92)
        # trámy pro čluny
        if p['cluny']: s.cluny(a, b)
        if D: s.vybaveni(a, b, obrys)
        else:
            for x, l, w in ((10.0, 2.4, 1.8), (-7.6, 1.6, 1.6), (-10.6, 1.8, 1.5), (-17.4, 2.2, 1.8)): T.kvadr('drevo_tmave', (x, s.paluba_y(x) + .25, 0), (l, .5, w), bez=('-y',))

    def cluny(s, a, b, lode=((-1.45, 7.9, 2.35, 'trup_pruh'), (1.55, 7.0, 2.0, 'drevo')), sir=8.6):
        T, D = s.trup, s.D; y = s.paluba_y(3 if sir == 8.6 else (a + b) / 2) + .02
        for x in np.linspace(b + 1.3, a - 1.3, 4 if D else 2): T.kvadr('drevo', (x, y - .12, 0), (.28, .26, sir if D else sir - .6), barva=.85)
        for z, L, B, bar in lode:
            xs = np.linspace(-1, 1, 11 if D else 5); prof = [(0, .0), (.10, .45), (.45, .85), (.95, 1.)] if D else [(0, .0), (.35, .8), (.95, 1.)]
            c = np.array([(a + b) / 2, y, z]); G = []
            for h, w in prof:
                G.append([c + [t * L / 2 * (.90 + .10 * h), h * .95 + .30 * abs(t)**2.5 * h + .10 * (1 - h) * abs(t)**3, 0] + np.array([0, 0, 1.]) * w * B / 2 * max(0., 1 - abs(t)**(2.6 if t > 0 else 4.2) * (1 if t > 0 else .5))**.8 for t in xs])
            G = np.array(G); od = len(T.dily)
            T.mrizka(bar, G, False, .93); I = G[1 if D else 0:].copy(); I[..., 2] = c[2] + (I[..., 2] - c[2]) * .90; I[0, :, 1] += .12; T.mrizka('drevo', I, True, (.78, .62, .5))
            T.lista('drevo', G[-1] - [0, .02, 0], .12, .08, None, .9)
            M = [dict(d) for d in T.dily[od:]]
            for d in M: T.dily.append(dict(d, V=d['V'] * [1, 1, -1] + [0, 0, 2 * c[2]], N=d['N'] * [1, 1, -1], F=d['F'][:, ::-1]))
            T.kvadr('drevo', c + [-L * .06, .28, 0], (L * .86, .05, B * .62), barva=(.7, .52, .4))
            if D:
                T.kvadr(bar, c + [-L * .495, .74, 0], (.08, 1.0, B * .60))
                for t in (-.55, -.28, 0, .28, .55): T.kvadr('drevo', c + [t * L / 2, .72, 0], (.26, .06, B * .86 * (1 - abs(t)**3)), barva=.9, bez=('-y', '+z', '-z'))
                for k in (-.45, .0, .4): T.trubka('drevo', [c + [-L * .36, .82, k * B * .5], c + [L * .33, .84, k * B * .4]], .045, 4, barva=.95)
                for t in (-.5, .5): T.trubka('lano', [c + [t * L * .5, .05, -B * .62], c + [t * L * .5, 1.02, -B * .44], c + [t * L * .5, 1.06, B * .44], c + [t * L * .5, .05, B * .62]], .035, 3, False)

    def rost(s, x, l, w, y=None):
        """Jícen krytý roštem."""
        T = s.trup; y = s.paluba_y(x) + .10 if y is None else y
        for z in (-w / 2, w / 2): T.kvadr('drevo', (x, y + .13, z), (l + .16, .34, .16), barva=.92)
        for q in (-l / 2, l / 2): T.kvadr('drevo', (x + q, y + .13, 0), (.16, .34, w), barva=.92)
        T.ctyruh('drevo_tmave', (x - l / 2, y + .16, w / 2), (x + l / 2, y + .16, w / 2), (x + l / 2, y + .16, -w / 2), (x - l / 2, y + .16, -w / 2), barva=.30, ao=False)
        n = max(3, int(l / .30))
        for i in range(1, n): T.kvadr('drevo', (x - l / 2 + l * i / n, y + .22, 0), (.10, .05, w), barva=.85, bez=('-y', '+z', '-z'))
        m = max(3, int(w / .30))
        for i in range(1, m): T.kvadr('drevo', (x, y + .215, -w / 2 + w * i / m), (l, .05, .10), barva=.80, bez=('-y', '+x', '-x'))

    def zabr(s, body, h=.95, krok=1.0, mat='drevo'):
        """Lehké zábradlí: sloupky, madlo a spodní příčka."""
        T = s.trup; P = np.asarray(body, float); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; n = max(1, round(L[-1] / krok))
        Q = np.stack([np.interp(np.linspace(0, L[-1], n + 1), L, P[:, i]) for i in range(3)], -1)
        for q in Q: T.tram(mat, q, q + [0, h, 0], .09, .09, (1, 0, 0), .95, bez=('+x', '-x'))
        T.lista(mat, Q + [0, h, 0], .16, .09, bez=(0,) if h < .7 else ())
        if h > .7:
            for a, b in zip(Q[:-1:1], Q[1:]): T.lano(a + [0, h * .5, 0], b + [0, h * .5, 0], .03, mat=mat)

    def vybaveni(s, a, b, obrys):
        T, p = s.trup, s.p; Y = lambda x: s.paluba_y(x) + .12
        s.rost(9.4, 1.9, 1.9); s.rost(15.0, 1.3, 1.3); s.rost(-6.0, 1.7, 1.7); s.rost(-10.2, 1.3, 1.5)
        # zábradlí u kuhlu a podél boků
        for x in (a + .10, b - .10): w = obrys(x) - 1.5; s.zabr([(x, Y(x) - .02, -w), (x, Y(x) - .02, w)], .95, .9)
        for z in (1, -1):
            q = s.bod(np.linspace(16.9, p['schody'][0][0] + .3, 24), p['zabradli']) * [1, 1, z]; q[:, 2] -= z * .13; q[:, 1] += .10; s.zabr(q, .55, 1.5)
        s.kabestan(-8.1); s.kolo(-12.0); s.svetlik(-17.6); s.zvon(a + .75)
        T.kvadr('kov', (11.05, Y(11) + .45, .75), (.42, 1.0, .42)); T.kvadr('kov', (11.18, Y(11) + 1.05, .75), (.72, .28, .46))
        for x, z in ((16.2, .75), (16.2, -.75), (-3.4, 1.15), (-3.4, -1.15), (12.2, 1.1), (12.2, -1.1), (-13.8, .95), (-13.8, -.95)): T.kvadr('drevo', (x, Y(x) + .42, z), (.2, .95, .2))
        T.kvadr('drevo', (16.2, Y(16) + .62, 0), (.22, .22, 2.1))
        for x, w in ((-4.2, 2.6), (11.4, 2.5), (-14.5, 2.2)): T.kvadr('drevo', (x, Y(x) + .78, 0), (.14, .12, w)); [T.kvadr('drevo', (x, Y(x) + .35, z * w * .45), (.12, .85, .12)) for z in (-1, 1)]
        # karonády na horní palubě, zatažené za bok
        for z in (1, -1):
            for x in (10.6, 14.4, -9.3, -12.2, -15.3):
                c = np.array([x, Y(x) + .62, z * (obrys(x) - .30)]); T.tocene('kov', c, (0, 0, -z), [(0, .15), (.12, .13), (.95, .20), (1.05, .10)], 6)
                T.kvadr('drevo', c + [0, -.38, -z * .72], (.42, .36, 1.05), barva=(.8, .55, .42), bez=('-y',)); T.kvadr('drevo_tmave', c + [0, -.58, -z * .72], (.70, .16, 1.15), bez=('-y',))
        # stočená lana u vazáků, sudy s vodou, dělové koule
        rng = random.Random(7)
        for z in (1, -1):
            for x in (13.6, 11.2, 8.6, -2.6, -5.2, -7.4, -9.4, -14.8, -16.4):
                r = rng.uniform(.24, .32); c = np.array([x, Y(x) - .02, z * (obrys(x) - .75)]); T.trubka('lano', [c + [r * math.cos(q), .05, r * math.sin(q)] for q in np.linspace(0, 2 * math.pi, 7)], .08, 3, False)
        for x, z in ((8.6, 1.9), (8.6, 2.6), (8.55, -2.2)): T.tocene('drevo_tmave', (x, Y(x) - .05, z), (0, 1, 0), [(0, .24), (.42, .32), (.85, .24)], 8, barva=(1., .95, .9))
        # žebříky do kuhlu
        for z in (2.9, -2.9):
            A, B = np.array([a - .1, Y(a) - .1, z]), np.array([a - 1.5, p['spodni_paluba'] + .1, z])
            for k in (-.35, .35): T.tram('drevo', A + [0, 0, k], B + [0, 0, k], .07, .22)
            for t in np.linspace(.12, .9, 6): T.kvadr('drevo', A + (B - A) * t, (.24, .05, .7), bez=('-y', '+z', '-z'))

    def kabestan(s, x):
        T, Y = s.trup, lambda x: s.paluba_y(x) + .12
        T.tocene('drevo_tmave', (x, Y(x) - .05, 0), (0, 1, 0), [(0, .55), (.10, .55), (.12, .34), (.65, .26), (.70, .50), (.92, .52), (.98, .40)], 10, barva=1.)
        for i in range(6): q = i * math.pi / 3; d = np.array([math.cos(q), 0, math.sin(q)]); T.tram('drevo', np.array([x, Y(x) + .76, 0]) + d * .3, np.array([x, Y(x) + .76, 0]) + d * 1.75, .09, .09)

    def kolo(s, x):
        """Kormidelní kolo dvojité, kompasová skříňka."""
        T, Y = s.trup, lambda x: s.paluba_y(x) + .12; y = Y(x) + .95
        for dx in (-.22, .22):
            kr = [(x + dx, y + .62 * math.cos(q), .62 * math.sin(q)) for q in np.linspace(0, 2 * math.pi, 13)]; T.trubka('drevo', kr, .05, 3, False)
            for i in range(8): q = i * math.pi / 4; T.trubka('drevo', [(x + dx, y, 0), (x + dx, y + .82 * math.cos(q), .82 * math.sin(q))], .03, 3, False)
        T.trubka('drevo_tmave', [(x - .45, y, 0), (x + .45, y, 0)], .13, 8)
        for dx in (-.42, .42): T.kvadr('drevo_tmave', (x + dx, y - .48, 0), (.12, .98, .3))
        T.kvadr('drevo', (x + 1.25, Y(x) + .42, 0), (.45, .9, 1.1)); T.kvadr('sklo', (x + .99, Y(x) + .55, 0), (.05, .3, .5), ao=False); T.kvadr('zlato', (x + 1.25, Y(x) + .92, 0), (.55, .08, 1.2))

    def svetlik(s, x):
        """Světlík nad kajutou."""
        T, Y = s.trup, lambda x: s.paluba_y(x) + .12; T.kvadr('drevo', (x, Y(x) + .20, 0), (2.5, .5, 1.7), barva=.9)
        for z in (1, -1):
            A, B, C, E = np.array([x + 1.15, Y(x) + .47, z * .8]), np.array([x - 1.15, Y(x) + .47, z * .8]), np.array([x - 1.15, Y(x) + .85, 0]), np.array([x + 1.15, Y(x) + .85, 0]); T.ctyruh('sklo', *((A, E, C, B) if z > 0 else (A, B, C, E)), barva=.6)
            for t in np.linspace(0, 1, 5): T.tram('drevo', A + (B - A) * t, E + (C - E) * t, .09, .06)
        for q in (1.15, -1.15): V = [(x + q, Y(x) + .45, -.8), (x + q, Y(x) + .45, .8), (x + q, Y(x) + .85, 0)]; T.dej('drevo', V, [[0, 2, 1]] if q > 0 else [[0, 1, 2]])
        T.kvadr('drevo', (x, Y(x) + .87, 0), (2.4, .07, .12))

    def zvon(s, x):
        T, Y = s.trup, lambda x: s.paluba_y(x) + .12
        for z in (-.5, .5): T.kvadr('drevo', (x, Y(x) + .75, z), (.14, 1.5, .14))
        T.kvadr('drevo', (x, Y(x) + 1.52, 0), (.55, .10, 1.5)); T.elipsoid('zlato', (x, Y(x) + 1.62, 0), (.12, .16, .12), 6, 4)
        T.tocene('zlato', (x, Y(x) + 1.45, 0), (0, -1, 0), [(0, .08), (.10, .17), (.28, .20), (.42, .27)], 8)

    # --- příď ---
    def prid(s):
        T, D = s.trup, s.D
        # klounovec: deska před přídí
        vn = [(16.0, -3.5), (18.9, -2.0), (19.6, .28), (20.1, 2.2), (20.4, 3.9), (20.5, 4.9)]; ven = [(17.4, -3.6), (20.3, -1.9), (21.0, .28), (21.6, 2.2), (22.7, 3.9), (23.7, 4.95)]
        n = 11 if D else 6; vn, ven = krivka([(x, y, 0) for x, y in vn], n), krivka([(x, y, 0) for x, y in ven], n); tl = np.linspace(.17, .12, n)[:, None] * [[0, 0, 1]]
        for i0, i1, m in ((0, (n - 1) * 2 // 5, 'podvodni'), ((n - 1) * 2 // 5, n - 1, 'trup_barva')):
            a = slice(i0, i1 + 1); T.mrizka(m, np.stack([vn[a] + tl[a] * 1.6, ven[a] + tl[a]]), True, .9); T.mrizka(m, np.stack([vn[a] - tl[a] * 1.6, ven[a] - tl[a]]), False, .9)
            T.mrizka(m if m == 'podvodni' or not D else 'trup_barva', np.stack([ven[a] + tl[a], ven[a] - tl[a]]), True, .9)
        T.ctyruh('drevo', vn[-1] - tl[-1], vn[-1] + tl[-1], ven[-1] + tl[-1], ven[-1] - tl[-1])
        zn = len(T.dily)
        # příďové zábradlí (head rails): tři zlacené oblouky a výplň s ornamentem
        H = lambda x, y: float(s.pul(x, y))
        rl = [[(17.3, 5.15, H(17.3, 5.1) + .06), (19.4, 4.75, 2.35), (21.6, 4.70, 1.05), (23.2, 5.25, .32), (23.75, 5.75, .16)],
              [(17.6, 4.45, H(17.6, 4.4) + .06), (19.5, 4.10, 2.0), (21.5, 4.05, .85), (23.1, 4.70, .24)],
              [(18.0, 3.75, H(18.0, 3.7) + .06), (19.6, 3.45, 1.55), (21.3, 3.40, .55), (22.7, 4.05, .18)]]
        rl = [krivka(q, 14 if D else 5) for q in rl]
        T.lista('drevo', rl[0], .16, .17); T.lista('zlato', rl[1], .13, .13); T.lista('zlato', rl[2], .15, .15)
        k = -2 if D else -1; T.mrizka('trup_barva', np.stack([rl[2][:k], rl[1][:k]]), False, .95); T.mrizka('trup_barva', np.stack([rl[2][:k], rl[1][:k]]) - [0, 0, .05], True, .6)
        if D:
            for i in (2, 4, 6, 8, 10): T.trubka('drevo', [rl[2][i], rl[1][i] + [0, .05, .03], rl[0][i] + [0, .05, 0]], .07, 4)
            nor = lambda i: jedn(np.cross(rl[1][i + 1] - rl[1][i], [0, 1, 0])) * (1 if np.cross(rl[1][i + 1] - rl[1][i], [0, 1, 0])[2] > 0 else -1)
            for i in (3, 5, 7, 9): c = (rl[1][i] + rl[2][i]) / 2 + nor(i) * .05 + [0, .06, 0]; T.elipsoid('zlato', c, (.22, .15, .06), 6, 3)
            q = np.array([(rl[1][i] * (.5 + .28 * math.sin(i * 1.7)) + rl[2][i] * (.5 - .28 * math.sin(i * 1.7))) + nor(min(i, 11)) * .05 + [0, .06, 0] for i in range(1, 12)]); T.trubka('zlato', krivka(q, 20), .045, 3)
            # závitnice pod figurou
            c = np.array([22.55, 3.35, .15]); T.trubka('zlato', [c + [.42 * (1 - t / 9.5) * math.cos(t), .42 * (1 - t / 9.5) * math.sin(t), .02] for t in np.linspace(0, 8.5, 18)], np.linspace(.085, .04, 18), 4)
            T.trubka('zlato', krivka([(19.6, 2.55, H(19.6, 2.6) + .03), (20.5, 2.5, .42), (21.4, 2.7, .2), (22.2, 3.0, .16)], 9), .08, 4)
        # kotevní rameno (cathead) a kotva
        A, B = np.array([16.4, 5.05, H(16.4, 5) - .5]), np.array([17.9, 5.45, H(16.4, 5) + 1.15]); T.tram('drevo', A, B, .30, .32); T.kvadr('zlato', B, (.10, .36, .36), (jedn(B - A), (0, 1, 0), np.cross(jedn(B - A), (0, 1, 0))))
        if D:
            k = B + [-.05, -.40, 0]; T.lano(B, k, .05); T.trubka('kov', [k + [.16 * math.cos(q), .16 * math.sin(q), 0] for q in np.linspace(0, 2 * math.pi, 7)], .035, 3, False)
            pata = np.array([14.7, 4.30, H(14.7, 4.3) + .38]); d = pata - k; T.trubka('kov', [k, pata], [.08, .12], 6)
            T.tram('drevo_tmave', k + d * .12 + [.10, .75, .55], k + d * .12 + [-.10, -.75, -.25], .15, .20, (1, 0, 0))
            e = jedn(d); n = jedn(np.cross(e, [0, 0, 1.])); kr = krivka([pata + n * .85 - e * .62, pata + n * .5 - e * .16, pata, pata - n * .5 - e * .16, pata - n * .85 - e * .62], 9); T.trubka('kov', kr, [.05, .08, .1, .11, .12, .11, .1, .08, .05], 5)
            for z in (1, -1): T.elipsoid('kov', pata + z * n * .72 - e * .42, (.08, .23, .18), 6, 4, (jedn(np.cross(n, [0, 0, 1])), n, (0, 0, 1)))
            # kotevní průvlaky (hawse holes)
            for x in (18.2, 18.9): c = s.bod(x, 2.75); n = s.kolmice(x, 2.75); T.tocene('kov', c - n * .02, n, [(0, .22), (.05, .20)], 8); T.kotouc('kov', c + n * .04, n, .13, 8, .05)
        T.zrcadli(zn)
        # figura je ve společném souboru ozdob, liší se podle strany
        Z = 'zlato'
        if D:
            s.kotva('figura', (23.3, 4.95, 0))
            # rošt na zobu
            for i in range(9): x = 20.4 + i * .3; w = np.interp(x, [19.4, 21.6, 23.2], [2.0, .9, .2]); T.kvadr('drevo', (x, 4.62, 0), (.13, .08, 2 * w), barva=.9)
            T.kvadr('drevo_tmave', (21.6, 4.5, 0), (2.6, .1, .3))
        else: T.elipsoid(Z, (23.7, 5.5, 0), (.36, 1.05, .30), 5, 4)
        # čelen je pevnou součástí trupu
        C = s.p['celen']; pa, ca, sp = [np.array([x, y, 0.]) for x, y in (C['pata'], C['cap'], C['spicka'])]; e = jedn(ca - pa); up = np.array([-e[1], e[0], 0])
        T.trubka('drevo', [pa, pa + (ca - pa) * .3, pa + (ca - pa) * .7, ca], [.42, .42, .36, .27], 10 if D else 6)
        j0 = ca - e * 4.0 + up * .48; s.jib0, s.jib1 = j0, sp; T.trubka('drevo', [j0, (j0 + sp) / 2, sp], [.20, .18, .09], 7 if D else 5)
        T.kvadr('drevo_tmave', ca + up * .22, (.28, 1.25, .62), (e, up, (0, 0, 1)))
        if D:
            for t in (.18, .34, .50, .66, .82): q = pa + (ca - pa) * t; T.tocene('lano', q - e * .10, e, [(0, .435 - .1 * t), (.2, .43 - .1 * t)], 10, konce=False, barva=1.)
            T.kvadr('lano', j0 + e * .5 - up * .2, (.3, .75, .62), (e, up, (0, 0, 1)))
            dol = ca + np.array([.25, -3.1, 0]); T.trubka('drevo', [ca + [.1, -.2, 0], dol], [.11, .06], 6)   # delfínový ráhenec (dolphin striker)
            T.lano(dol, sp, .035); T.lano(dol, j0 + (sp - j0) * .6, .03); T.lano(dol, (21.6, 2.4, 0), .035)
            for t in (.55, .95): T.lano(pa + (ca - pa) * t - up * .3, (21.0 + t * .5, .9 + t * .5, 0), .06)
            for z in (1, -1): T.lano(ca, (18.6, 4.3, z * H(18.6, 4.3)), .045); T.lano(sp, (17.4, 4.9, z * (H(17.4, 4.9))), .03, .1, 2)

    # --- záď a kormidlo, rumpály ---
    def kormidlo(s):
        T = s.trup
        for y0, y1, m in ((-3.55, .28, 'podvodni'), (.28, 2.35, 'trup_barva')):
            q = []
            for y in (y0, y1): x = float(s.T[4](y)) - .02; w = np.interp(y, [-3.55, 0, 2.4], [1.55, 1.25, .75]); q.append([(x - w, y, 0), (x, y, 0)])
            q = np.array(q, float)
            for z in (1, -1): T.mrizka(m, q + [0, 0, z * .15], z < 0, .88)
            if m == 'trup_barva': T.ctyruh(m, q[1, 0] + [0, 0, -.15], q[1, 0] + [0, 0, .15], q[1, 1] + [0, 0, .15], q[1, 1] + [0, 0, -.15], barva=.88)
            T.ctyruh(m, q[0, 0] + [0, 0, -.15], q[0, 0] + [0, 0, .15], q[1, 0] + [0, 0, .15], q[1, 0] + [0, 0, -.15], barva=.88)
        T.kvadr('podvodni', (-20.2, -3.56, 0), (2.2, .02, .3), barva=.7)
        if s.D:
            for y in (-2.8, -1.5, -.3, .9): x = float(s.T[4](y)); T.kvadr('kov', (x - .35, y, 0), (1.1, .12, .36))

    def lavice(s):
        """Boční lavice (channels) s kladkami vantů a boční schůdky."""
        T, D = s.trup, s.D; zn = len(T.dily); s.kotveni = []
        for m in s.p['stezne']:
            n = m['vanty']; x1 = m['x'] - .3; roz = .62; xs = [x1 - i * roz for i in range(n)] + [x1 - (n + .3) * roz, x1 - (n + 1.1) * roz]
            q = s.bod(np.linspace(x1 + .45, xs[-1] - .45, 7 if D else 2), 4.20 - .0); q[:, 2] += .28
            T.lista('drevo_tmave', q, .62, .12, None, 1., bez=(1,) if not D else ()); y = 4.32
            body = []
            for i, x in enumerate(xs):
                b = s.bod(x, y); k = b + [0, .02, .50]; body.append(k)
                if D:
                    T.tocene('drevo_tmave', k + [0, .18, -.05], (0, 0, 1), [(0, .03), (.05, .15), (.10, .03)], 6, konce=False); T.lano(k + [0, .1, 0], s.bod(x, 3.62) + [0, 0, .05], .035, mat='kov')
            s.kotveni.append(body)
        if D:
            for y in np.arange(.7, 4.8, .46): c = s.bod(3.7, y, .5 if y < 1.8 else 1); n = s.kolmice(3.7, y); T.kvadr('drevo', c + n * .08, (.95, .07, .2), ((1, 0, 0), jedn(np.cross(n, [1, 0, 0])), n), .95, bez=('-z',))
        T.zrcadli(zn)
        y0 = s.zad(np.array(0.), np.array(6.6))                                   # vlajkový stožár
        s.vlajka = [np.array([y0[0] + .45, 6.0, 0]), np.array([y0[0] - 1.15, 13.6, 0])]
        T.trubka('drevo', s.vlajka, [.10, .05], 6 if D else 4); T.elipsoid('zlato', s.vlajka[1], (.12, .12, .12), 6, 4)
        s.prazdne['stihaci_prid'] = (None, np.array([20.6, 4.9, 0])); s.prazdne['stihaci_zad'] = (None, np.array([-22.6, 3.0, 0]))

    # ---------- takeláž ----------

    def takelaz(s):
        st = s.p['stezne']; s.hlavy = []
        for m in st:                                                             # body na stěžních potřebují i sousedé
            s.hlavy.append(dict(zakl=np.array([m['x'], s.paluba_y(m['x']) + .1, 0.]), kos=np.array([m['x'], m['kos'], 0.]), saling=np.array([m['x'] + .5, m['saling'], 0.]), tg=np.array([m['x'] + .72, m['spicka'] * .905, 0.]), spicka=np.array([m['x'] + .72, m['spicka'], 0.])))
        for i in range(len(st)): s.stezen(i)
        s.kosatky(); s.vratiplachta(); s.vlajky()

    def stezen(s, i):
        m, h, D = s.p['stezne'][i], s.hlavy[i], s.D; N = i + 1; o = h['zakl']; S = s.uzel(f'stezen_{N}', None, o)
        r = m['r']; L = lambda v: np.asarray(v, float) - o; n = 10 if D else 6; yk = m['kos'] - o[1]; ys = m['saling'] - o[1]; yv = m['spicka'] - o[1]; cap = yk + (yv - yk) * .085 + .4
        dr = 'drevo'; tm = 'drevo_tmave' if D else 'drevo'; tb = 1. if D else (.42, .38, .36); lb = 1. if D else (.22, .24, .30)
        # spodní stěžeň s obručemi
        S.trubka(dr, [(0, -.4, 0), (0, yk * .35, 0), (0, yk * .75, 0), (0, yk, 0), (0, cap, 0)], [r, r, r * .9, r * .78, r * .66], n, barva=np.array([(1., 1., 1.)] * 5))
        if D:
            for t in np.linspace(.14, .80, 7): S.tocene('drevo', (0, yk * t, 0), (0, 1, 0), [(0, r * 1.05), (.13, r * 1.04)], n, konce=False, barva=(.62, .52, .42))
            S.tocene('drevo_tmave', (0, -.12, 0), (0, 1, 0), [(0, r * 1.7), (.14, r * 1.6), (.2, r * 1.1)], n)
        # koš: podlaha tvaru D, okraj, trámky, zábradlí
        w = 2.15 * r / .47; R = [(w * .62 * math.cos(q) + .30, w * math.sin(q)) for q in np.linspace(-math.pi / 2, math.pi / 2, 9 if D else 5)] + [(-w * .55, w), (-w * .55, -w)]
        K = np.array([(x, yk, z) for x, z in R]); c = K.mean(0); k = len(K); F = [[k, j, (j + 1) % k] for j in range(k)]
        S.dej(tm, np.vstack([K + [0, .14, 0], c + [0, .14, 0]]), [f[::-1] for f in F], np.tile([0, 1., 0], (k + 1, 1)), np.asarray(tb) * (1.3 if D else 1.)); S.dej(tm, np.vstack([K, c]), F, np.tile([0, -1., 0], (k + 1, 1)), np.asarray(tb) * .7)
        U = np.vstack([K, K[:1]]); S.mrizka(dr, np.stack([U * [1.03, 1, 1.03] - [0, .03, 0], U * [1.03, 1, 1.03] + [0, .22 if D else .14, 0]]), True, .95 if D else .8)
        if D:
            S.mrizka(dr, np.stack([U + [0, .22, 0], U * [1.03, 1, 1.03] + [0, .22, 0]]), False, .95); S.mrizka(dr, np.stack([U + [0, .13, 0], U + [0, .22, 0]]), False, .8)
            for z in (-.38, .38): S.kvadr('drevo_tmave', (.1, yk - .16, z * r / .47), (2.6 * r / .47, .28, .18))
            for x in (-.62, .62): S.kvadr('drevo_tmave', (x * r / .47, yk - .06, 0), (.15, .15, 3.6 * r / .47))
            for z in np.linspace(-w * .92, w * .92, 5): S.tram('drevo', (-w * .5, yk + .1, z), (-w * .5, yk + 1.05, z), .07, .07, (1, 0, 0), bez=('+x', '-x'))
            S.tram('drevo', (-w * .5, yk + 1.05, -w * .95), (-w * .5, yk + 1.05, w * .95), .10, .08)
        S.kvadr(tm, (.22, cap, 0), (1.35 * r / .47, .30, .66 * r / .47), barva=tb)                                  # stěžňové sedlo (cap)
        # čnělka a bramžna
        S.trubka(dr, [(.5, yk - .5, 0), (.5, yk + (ys - yk) * .5, 0), (.5, ys, 0), (.5, ys + 1.9, 0)], [r * .60, r * .55, r * .46, r * .38], 8 if D else 5, barva=(1., .97, .92))
        S.trubka(dr, [(.74, ys - .4, 0), (.74, ys + (yv - ys) * .5, 0), (.74, yv, 0)], [r * .34, r * .27, r * .12], 6 if D else 4, barva=(1., .95, .88))
        S.kvadr(tm, (.6, ys + 1.75, 0), (.75, .20, .38), barva=tb)
        for x in (.15, .95): S.kvadr(tm, (x, ys - .05, 0), (.13, .13, 2.3 * r / .47), barva=tb)
        if D:
            for z in (-.24, .24): S.kvadr('drevo_tmave', (.55, ys - .17, z), (1.5, .16, .12))
            S.tocene('drevo', (.74, yv, 0), (0, 1, 0), [(-.02, .10), (.05, .17), (.14, .14), (.2, .02)], 8)
        # vanty a výplety
        krk = np.array([0, yk - .75, 0]); body = [L(b) for b in s.kotveni[i]]; nv = m['vanty']; rv = .040 if D else .055; ml = 'lano' if D else 'drevo'
        for z in (1, -1):
            Z = np.array([1, 1, z]); dole = [b * Z + [0, .42, 0] for b in body]; hore = krk + [-.05, 0, z * r * .7]
            vyb = range(nv) if D else range(0, nv, 2)
            for j in vyb: S.lano(dole[j], hore, rv, barva=lb, mat=ml)
            if D:
                for j in range(nv): S.tocene('drevo_tmave', dole[j] - [0, .02, .05], (0, 0, 1), [(0, .03), (.05, .14), (.10, .03)], 6, konce=False, ao=False); [S.lano(dole[j] + [q, 0, 0], dole[j] + [q, -.36, 0], .05) for q in (0,)]
            H = hore[1] - dole[0][1]; kr = .50 * max(1, r / .5) * (1 + .3 * s.p.get('uspora', 0)) if D else 2.2
            for y in np.arange(.55, H * .95, kr): t = y / H; S.lano(dole[0] + (hore - dole[0]) * t, dole[nv - 1] + (hore - dole[nv - 1]) * t, .017 if D else .04, barva=lb, mat=ml)
            # čnělkové vanty z okraje koše na saling
            hs = np.array([.45, ys - .35, z * .12]); ko = [np.array([x, yk + .2, z * w * 1.0]) for x in np.linspace(.35, -w * .5, 4)]
            for j in (range(4) if D else (0, 3)): S.lano(ko[j], hs, .028 if D else .045, barva=lb, mat=ml)
            if D:
                for y in np.arange(.5, (ys - yk) * .93, .64 + .4 * s.p.get('uspora', 0)): t = y / (ys - yk); S.lano(ko[0] + (hs - ko[0]) * t, ko[3] + (hs - ko[3]) * t, .014)
                for q in ko: S.lano(q - [0, .2, 0], [q[0] * .4, yk - 2.1, z * (r * .9 + .30)], .028)
                for x in (.2, .9): S.lano((x, ys, z * 1.1 * r / .47), (.74, ys + (yv - ys) * .62, 0), .018)
            # pevné zadní stěhy
            S.lano(dole[nv] , (.5, ys + .1, z * .12), .034 if D else .045, barva=lb, mat=ml)
            if D: S.lano(dole[nv + 1], (.74, ys + (yv - ys) * .64, 0), .022)
        # přední stěhy
        def steh(a, b, q=.045): S.lano(L(a), L(b), q if D else max(q, .045), barva=lb, mat=ml)
        C = s.p['celen']; ca, sp = np.array([*C['cap'], 0.]), np.array([*C['spicka'], 0.])
        if i == 0:
            steh(h['kos'] + [.3, -.5, 0], ca - [2.4, .55, 0], .06); s.stehy = []
            for t, y, us, cip in s.p['kosatky']: d = s.jib0 + (s.jib1 - s.jib0) * (.42 + .58 * t) + [0, .12, 0] if t > .1 else ca + [.1, .75, 0]; hh = np.array([h['saling'][0] + (.2 if y < m['saling'] + 3 else .3), y, 0]); s.stehy.append((d, hh)); steh(hh, d, .032)
            steh(h['spicka'] - [0, 1.0, 0], s.jib1, .022)
        else:
            q = s.hlavy[i - 1]; steh(h['kos'] + [.3, -.5, 0], q['zakl'] + [-.9 if i == 2 else -1.3, 1.0, 0], .055); steh(h['saling'], q['kos'] + [-.3, .9, 0], .036); steh(h['tg'] - [0, .9, 0], q['saling'] + [0, .5, 0], .022)
            if D: steh(h['spicka'] - [0, 1.0, 0], q['tg'] + [0, .6, 0], .016)
        s.rahna(i, S)

    def bunka_uv(s, u, v):
        """Každá plachta má svou buňku v mřížce 4×4 (číslo buňky roste po řádcích), hra podle ní plachty stahuje:
        stěžeň i, patro j = 3i + j; kosatky 9–11; vratiplachta a latinské 12, 15; čtvrté patro (royaly) 13, 14."""
        c = s.bunka; return np.stack([(c % 4 + .04 + .92 * u) / 4, (c // 4 + .04 + .92 * v) / 4], -1)

    def plachta(s, Dl, f, nu, nv, pruhu, refy=(), leto=None):
        """Plachta z funkce f(u, v, w): u, v v 0..1, w = nadutí. Svislé pruhy plátna mají vlastní odstín."""
        D, rng = s.D, s.rng; u, v = np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1); U, W = np.meshgrid(u, v)
        P0, P1 = f(U, W, 0.), f(U, W, 1.); F = mriz_F(nv + 1, nu + 1); N0, N1 = [normaly(P.reshape(-1, 3), F).reshape(P.shape) for P in (P0, P1)]
        def stin(U, W):                                                          # jemné ztmavení u ráhna, v lemech a cípech
            q = 1 - .13 * np.exp(-W * 9) - .05 * np.exp(-(1 - W) * 16) - .04 * (np.exp(-U * 22) + np.exp(-(1 - U) * 22)); return q * (.97 + .03 * np.sin(W * 7 + U * 3))
        k = nu // pruhu if D else nu
        for a in range(0, nu, k):
            i = slice(a, a + k + 1); t = rng.uniform(.93, 1.) if D else .97; c = np.clip(stin(U[:, i], W[:, i]) * t, 0, 1)
            if D: c[:, 0] *= .93
            c = c[..., None] * [1., rng.uniform(.985, 1), rng.uniform(.95, .99)]; q = lambda A: A[:, i].reshape(-1, 3)
            Dl.dej('platno', q(P0), mriz_F(nv + 1, k + 1), q(N0), c.reshape(-1, 3), s.bunka_uv(U[:, i], W[:, i]).reshape(-1, 2), q(P1), q(N1), ao=False)
        if D:                                                                    # refovací úvazky a lemy jako tenké proužky, dmou se s plachtou
            for y0, n in refy:
                for x in (np.arange(n) + .5) / n:
                    for zn in (.035, -.035):
                        a = np.array([x - .0021, x + .0021, x + .0021, x - .0021]); b = np.array([y0, y0, y0 + .052, y0 + .052]); Q0, Q1 = f(a, b, 0.) + [zn, 0, 0], f(a, b, 1.) + [zn, 0, 0]; FF = [[0, 1, 2], [0, 2, 3]]
                        Dl.dej('platno', Q0, FF, None, (.66, .61, .52), s.bunka_uv(a, b), Q1, normaly(Q1, np.array(FF)), ao=False)
                for zn in (.02, -.02):
                    x = np.linspace(.004, .996, nu // 2 + 1); a = np.concatenate([x, x]); b = np.concatenate([x * 0 + y0 - .007, x * 0 + y0 + .007]); Q0, Q1 = f(a, b, 0.) + [zn, 0, 0], f(a, b, 1.) + [zn, 0, 0]; FF = mriz_F(2, len(x))
                    Dl.dej('platno', Q0, FF, None, (.88, .86, .80), s.bunka_uv(a, b), Q1, normaly(Q1, FF), ao=False)

    def rahna(s, i, S):
        m, D = s.p['stezne'][i], s.D; N = i + 1; y0 = s.hlavy[i]['zakl'][1]; s.uzly[f'rahna_{N}'] = (f'stezen_{N}', np.zeros(3), Dilna())
        R = s.uzel(f'rahnaDrevo_{N}', f'rahna_{N}', (0, 0, 0)); P = s.uzel(f'plachty_{N}', f'rahna_{N}', (0, 0, 0), False); Z = s.uzel(f'svinute_{N}', f'rahna_{N}', (0, 0, 0), False)
        osa = [m['r'] + .42, .5 + m['r'] * .5 + .30, .74 + m['r'] * .3 + .22, .74 + m['r'] * .2 + .20]; ry = [m['r'] * .62, m['r'] * .48, m['r'] * .34, m['r'] * .26]; zav = [m['kos'] - y0 + 2.4, m.get('saling', m['kos']) - y0 + 1.3, m['spicka'] - y0 - 2.6, m['spicka'] - y0 - .6]
        for j, (y, pd, yd, ps, bel) in enumerate(m['rahna']):
            y -= y0; x = osa[j] - m.get('klon', 0) * y; r = ry[j]; t = np.array([-1, -.82, -.5, 0, .5, .82, 1]) if D else np.array([-1, 0, 1.])
            R.trubka('drevo', [(x, y, q * pd) for q in t], r * (1 - .55 * np.abs(t)**1.6), 8 if D else 4, barva=(.92, .82, .72))
            if D:
                for q in (-.93, -.5, .5, .93): R.tocene('lano', (x, y, q * pd - .06), (0, 0, 1), [(0, r * (1.1 - .5 * abs(q)**1.6)), (.12, r * (1.1 - .5 * abs(q)**1.6))], 6, konce=False, barva=.8, ao=False)
                for z in (1, -1):
                    R.lano((x, y + r, z * pd * .95), (.1 + j * .3, zav[j], 0), .022)
                    k = krivka([(x - .08, y, z * .4), (x - .16, y - .78, z * pd * .30), (x - .16, y - .80, z * pd * .62), (x - .08, y, z * pd * .94)], 6); R.trubka('lano', k, .02, 3, False, ao=False)
                R.kvadr('lano', (x - .2, y + .02, 0), (.55, .45, .5), barva=.9, ao=False)
            # svinutá plachta: hrbolatý balík na ráhnu, uprostřed nejtlustší
            lz = pd * .93; k = 13 if D else 5; q = np.linspace(-1, 1, k); rr = (.17 + .25 * (1 - np.abs(q)**1.3)) * (pd / 11)**.35 * (1 + (.10 * np.cos(np.arange(k) * math.pi) if D else 0)); rr[[0, -1]] *= .45
            Z.trubka('platno', np.stack([np.full(k, x + .06), y + r * .6 + rr * .55 - .06, q * lz], -1), rr, 6 if D else 4, barva=np.repeat((.93 + .05 * np.cos(np.arange(k) * math.pi))[:, None], 3, 1))
            if D:
                for a in np.linspace(-.86, .86, 5): b = np.interp(a, q, rr); Z.tocene('platno', (x + .06, y + r * .6 + b * .55 - .06, a * lz - .04), (0, 0, 1), [(0, b * 1.06), (.09, b * 1.06)], 6, konce=False, barva=(.45, .40, .33))
            if yd is None: continue
            yd -= y0; x0, x1 = x + r * .5 + .08, (osa[j - 1] + ry[j - 1] + .10 if j else x + .30); obl = [1.5, 1.7, .75, .5][j] * (pd / 11 + .2)
            def f(u, v, w, y=y - r * .55, yd=yd, pd=pd * .93, ps=ps, x0=x0, x1=x1, bel=bel, obl=obl):
                a = 2 * u - 1; b = np.abs(a); g = np.where(v < .56, np.sin(np.pi / 2 * v / .56), 1 - .50 * (np.maximum(v - .56, 0) / .44)**2)
                sv = np.sin(np.pi * v); z = a * (pd + (ps - pd) * v) * (1 - .035 * sv - .035 * w * sv)
                Y = y + (yd - y) * v + obl * (1 - b**2.2) * v**3 + w * .10 * bel * (1 - b**2) * v**2
                X = x0 + (x1 - x0) * v + .06 * np.sin(a * 19) * v * (1 - b**6) * (1 - .7 * w) + w * bel * ((1 - b**2.3) * g + .20 * sv * b**2.3)
                return np.stack([X, Y, z], -1)
            nu, nv = (20, 10) if D else (6, 4); s.bunka = 3 * i + j if j < 3 else 13 + i
            uspora = s.p.get('uspora', 0); male = uspora and j > 1 and D; ref = [[(.42, 11)], [(.16, 10), (.32, 11)][:2 - uspora], [], []][j]
            s.plachta(P, f, 12 if male else nu, 6 if male else nv, 6 if male else 10, ref)

    def kosatky(s):
        D = s.D; o = s.hlavy[0]['zakl']; K = s.uzel('kosatky', 'stezen_1', (0, 0, 0), False); Z = s.uzel('kosatky_svinute', 'stezen_1', (0, 0, 0), False)
        for i, ((d, h), (_, _, (a, b), cip)) in enumerate(zip(s.stehy, s.p['kosatky'])):
            d, h = d - o, h - o; krk, vrch = d + (h - d) * a, d + (h - d) * b; c = np.array([*cip, 0.]) - o; L = np.linalg.norm(c - krk); od = (.0, .10, -.10)[i]
            def f(u, v, w, krk=krk, vrch=vrch, c=c, L=L, od=od):
                """u: přední lem -> zadní lem, v: hlava -> spodní lem."""
                v1 = .015 + .985 * v; lu = vrch + (krk - vrch) * v[..., None]; le = vrch + (c - vrch) * v1[..., None]; P = lu + (le - lu) * u[..., None]; sv = np.sin(np.pi * v)
                P = P + np.array([.45, .10, 0]) * (sv * u**3)[..., None]                      # dutý zadní lem
                P[..., 1] -= .05 * L * np.sin(np.pi * u) * v**5
                P[..., 2] += od * u * v + w * L * (.17 * np.sin(np.pi * u**.75) * np.sin(np.pi * v * .80)**.9 + .27 * u * v)
                return P
            s.bunka = 9 + i; s.plachta(K, f, 10 if D else 4, 10 if D else 4, 5)
            q = np.linspace(0, 1, 11 if D else 4); kj = s.p.get('k_jib', 1.); rr = (.10 + .16 * np.sin(np.pi * q)**.7) * kj**.5 * (1 + (.12 * np.cos(np.arange(len(q)) * math.pi) if D else 0))
            p = d + (s.jib0 - s.jib1) / np.linalg.norm(s.jib0 - s.jib1) * (q * 4.2 * kj)[:, None] + [0, .16 if i < 2 else -.05, 0]
            Z.trubka('platno', p, rr, 6 if D else 4, barva=np.repeat((.92 + .05 * np.cos(np.arange(len(q)) * math.pi))[:, None], 3, 1))

    def vratiplachta(s):
        D = s.D; V = s.p['vratiplachta']; i = V.get('stezen', len(s.p['stezne']) - 1); y0 = s.hlavy[i]['zakl'][1]; r = s.p['stezne'][i]['r']
        (g0, gl, g1), (b0, bl, b1) = V['rahno'], V['vyloz']; g0, g1, b0, b1 = g0 - y0, g1 - y0, b0 - y0, b1 - y0; x0 = -r - .06
        kl = s.p['stezne'][i].get('klon', 0); xg, xb = x0 - kl * g0, x0 - kl * b0                      # zakloněný stěžeň
        A, B, C, E = [np.array(q, float) for q in ((xg - .1, g0 - .15, 0), (xg - gl * .95, g1 - .30, 0), (xb - bl * .95, b1 + .45, 0), (xb - .1, b0 + .55, 0))]
        def drevo(U):
            m = 'drevo' if D else 'platno'; c = (.95, .85, .75) if D else (.55, .30, .12)
            for (p, q) in (((xg, g0, 0), (xg - gl, g1, 0)), ((xb, b0, 0), (xb - bl, b1, 0))):
                p, q = np.array(p), np.array(q); U.trubka(m, [p, (p + q) / 2, q], [.13, .14, .08], 6 if D else 4, barva=np.array([c] * 3), ao=False)
                if D: U.kvadr(m, p + [-.05, 0, 0], (.5, .3, .5), barva=.6, ao=False)
        S = s.uzel('vratiplachta', f'stezen_{i + 1}', (0, 0, 0), False); Z = s.uzel('vratiplachta_svinuta', f'stezen_{i + 1}', (0, 0, 0), False)
        if D: drevo(s.uzel('vratiplachta_drevo', 'vratiplachta', (0, 0, 0), False)); drevo(s.uzel('vratiplachta_svinuta_drevo', 'vratiplachta_svinuta', (0, 0, 0), False))
        else: drevo(S); drevo(Z)
        def f(u, v, w):
            h = A + (B - A) * u[..., None]; d = E + (C - E) * u[..., None]; P = h + (d - h) * v[..., None]; sv = np.sin(np.pi * v)
            P[..., 0] += .25 * sv * u**3; P[..., 1] -= .22 * np.sin(np.pi * u) * v**5
            P[..., 2] += w * max(1., bl / 6.35)**.8 * (1.55 * np.sin(np.pi * u**.72) * (.16 + .84 * np.sin(np.pi * (.12 + .74 * v))) * np.sin(np.pi / 2 * np.minimum(1, v / .5)) * (1 - .55 * v**4) + .62 * u**1.6 * sv)
            return P
        s.bunka = 12; s.plachta(S, f, 10 if D else 4, 10 if D else 4, 5)
        q = np.linspace(0, 1, 13 if D else 4); rr = .12 + .15 * np.sin(np.pi * np.minimum(q + .1, 1)) * (1 + (.12 * np.cos(np.arange(len(q)) * math.pi) if D else 0))
        for a, b in ((A, B), (A, E + (A - E) * .12)): Z.trubka('platno', a + (b - a) * q[:, None] + [-.02, -.05, 0], rr, 6 if D else 4, barva=np.repeat((.92 + .05 * np.cos(np.arange(len(q)) * math.pi))[:, None], 3, 1))

    def vlajky(s):
        def list_(jm, rod, posun, sir, vys, nu, nv, zuz, vlna):
            K = s.uzel(jm, rod, posun, False); U, V = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1)); h = vys * (1 + (zuz - 1) * U)
            P = np.stack([-U * sir, (.5 - V) * h - (.06 * sir * U**2 if zuz == 1 else 0), vlna * np.sin(U * 7.5) * U**.8 + .25 * vlna * np.sin(V * 3 + U * 5) * U], -1)
            K.dej('latka', P.reshape(-1, 3), mriz_F(nv + 1, nu + 1), None, (.97 + .03 * np.cos(U * 7.5)).ravel(), np.stack([U, V], -1).reshape(-1, 2), ao=False)
        a, b = s.vlajka; D = s.D; vm = s.p.get('vlajka_m', 1.); 
        if s.p.get('vlajka_na'):                                                 # velká vlajka na stěžni místo záďového stožáru
            i, t = s.p['vlajka_na']; h = s.hlavy[i]; a = b = h['zakl'] + (h['spicka'] - h['zakl']) * [1, t, 1] - [0, 1.5 * vm, 0]; rod = f'stezen_{i + 1}'; a = b = a - h['zakl']
        else: rod = None
        list_('vlajka', rod, a + (b - a) * .80 + [-.06, 0, 0], 4.8 * vm, 3.0 * vm, 12 if D else 6, 6 if D else 3, 1., .30)
        i = max((q for q in range(len(s.hlavy)) if q != s.p.get('vlajka_na', (-1,))[0] or len(s.hlavy) == 1), key=lambda q: s.hlavy[q]['spicka'][1]); h = s.hlavy[i]; list_('plamenec', f'stezen_{i + 1}', h['spicka'] - h['zakl'] + [-.10, -.45, 0], 8.5 * vm, .60 * vm, 16 if D else 7, 1, .12, .35)

    def postav(s):
        s.plast(); s.galerie(); s.paluby(); s.prid(); s.kormidlo(); s.lavice(); s.takelaz(); return s


# ---------- ostatní lodě: trup podle parametrů ----------

def cary(prid, zad, ponor, bok, vrch, plnost=1., ostrost=1., klon=1., zrcadlo=1.):
    """Tabulka čar odvozená z fregaty: délky, ponor a výška boku v metrech, zbytek jako násobky.

    plnost > 1 = oblejší příď i záď, ostrost < 1 = tupější příď, klon = jak moc se bok nahoře sklání dovnitř."""
    T = []
    for y, w, xs, pf, qf, xz, pa, ez in FREGATA['cary']:
        T.append((y * (ponor / 3.6 if y < 0 else bok / 4.95), w if y <= 0 else 1 - (1 - w) * klon, xs * prid / 20.68, pf * plnost, qf * ostrost, xz * zad / -21.9, pa * plnost, min(.97, ez * (zrcadlo if y > .5 else 1))))
    a, b = T[-2], T[-1]
    if vrch > b[0]: t = (vrch - b[0]) / (b[0] - a[0]); T.append(tuple(q + (q - p) * t * (1 if i in (0, 5) else .45) for i, (p, q) in enumerate(zip(a, b))))
    return T


class Plavidlo(Lod):
    """Loď postavená jen z parametrů: libovolný počet dělových palub, stupňů paluby, oken a stěžňů.

    Takeláž (stěžně, ráhna, plachty) je společná s fregatou."""
    def __init__(s, p, detail):
        s.p, s.D, s.rng = p, detail, random.Random(p.get('seminko', 1805))
        t = np.array(p['cary']); s.T = [pchip(t[:, 0], t[:, i]) for i in range(1, 8)]
        s.uzly, s.prazdne = {}, {}
        s.trup = s.uzel('trup', None, (0, 0, 0)); s.xp, s.xz = p['delka']; s.xa, s.xb = .44 * s.xp, .57 * s.xz; s.zab = p['zabradli']
        s.vrch_zad = float(s.sh(s.xz)) + s.zab + p['stupne'][-1][3]

    # --- čáry ---
    def sh(s, x):
        a, b = s.p['prohyb']; x = np.asarray(x, float); return np.where(x > 0, a * (np.abs(x) / s.xp)**2, b * (np.abs(x) / -s.xz)**2)

    def stupen(s, x):
        for x0, x1, dp, dz in s.p['stupne']:
            if x > x1: return dp, dz
        return s.p['stupne'][-1][2:]

    def paluba_y(s, x): return s.p['paluba'] + float(s.sh(x)) + s.stupen(x)[0]

    def bod(s, xr, zakl, k=1., bok=1):
        xr = np.asarray(xr, float); x = xr.copy()
        for _ in range(4):
            y = zakl + k * s.sh(x); xs, xz = s.T[1](y), s.T[4](y)
            x = np.where(xr > s.xa, s.xa + (xr - s.xa) * (xs - s.xa) / (s.xp - s.xa), np.where(xr < s.xb, s.xb + (xr - s.xb) * (xz - s.xb) / (s.xz - s.xb), xr))
        y = zakl + k * s.sh(x); return np.stack([x, y, bok * s.pul(x, y)], -1)

    def plocha(s, mat, P, ven, barva=1., N=None, prkna=False, T=None, **k):
        """Mřížka, která si sama natočí líc směrem ven."""
        T = T or s.trup; P = np.asarray(P, float); n = normaly(P.reshape(-1, 3), mriz_F(*P.shape[:2])).reshape(P.shape); ven = np.broadcast_to(np.asarray(ven, float), P.shape)
        ob = float(np.sum(n * ven)) < 0
        if N is None: N = -n if ob else n
        if prkna and s.D: T.prkna(mat, P, s.rng, ob, N, **{**dict(rozptyl=.05, zaklad=.94), **(prkna if isinstance(prkna, dict) else {})})
        else: T.mrizka(mat, P, ob, barva, N, **k)

    # --- plášť s libovolným počtem dělových palub ---
    def rozvrh(s):
        """Sloupce (vztažná x) a řádky (výška, podíl prohybu, materiál nad řádkem) boku."""
        p, D = s.p, s.D; xp, xz = s.xp, s.xz; hrany = []
        for g in p['dela']:
            w = g['sirka'] / 2; g['x'] = [g['x0'] - i * g['roztec'] for i in range(g['n'])]
            if D: hrany += [q for x in g['x'] for q in (x + w, x - w)]
        for x0, *_ in p['stupne'][1:]: hrany.append(x0)
        pr = xp - (xp - s.xa) * np.array([0, .02, .07, .15, .27, .42, .6, .8, 1] if D else [0, .1, .32, .65, 1]); zd = s.xb + (xz - s.xb) * np.array([0, .25, .5, .75, 1] if D else [0, .55, 1])
        plno = sorted({round(float(x), 4) for x in hrany}); mez = .32 if D else 1.2
        for x in [*pr, *zd]:
            if all(abs(x - q) > mez for q in hrany) or x in (xp, xz): plno.append(float(x))
        plno = sorted(set(plno)); d = 2.6 if D else max(8., s.xp * .4); out = [plno[0]]
        for a, b in zip(plno, plno[1:]): n = max(1, int(math.ceil((b - a) / d))); out += [a + (b - a) * (i + 1) / n for i in range(n)]
        sl = np.array(out[::-1])
        pasy = p['pasy']; mat = lambda y: [m for z, m in pasy if y >= z - 1e-6][-1]; y0 = .28; meze = {y0, s.zab, *(z for z, _ in pasy if z > y0)}
        if D: meze |= {q for g in p['dela'] for q in (g['spodek'], g['vrsek'])}
        meze = sorted(meze); ys = [meze[0]]
        for a, b in zip(meze, meze[1:]):
            port = any(abs(a - g['spodek']) < 1e-6 for g in p['dela']) and D; n = 1 if port or not D else max(1, round((b - a) / p.get('prkno', .55))); ys += [a + (b - a) * (i + 1) / n for i in range(n)]
        k1 = p.get('prohyb_od', min([g['spodek'] for g in p['dela']] + [s.zab])); kf = lambda y: float(np.clip((y - y0) / (k1 - y0), 0, 1))
        rad = [(y, kf(y), mat(y + 1e-4)) for y in ys]; t = -p['ponor']
        return sl, [(t * .985, 0, 'podvodni'), (t * .80, 0, 'podvodni'), *([(t * .30, 0, 'podvodni')] if D else [])] + rad

    def plast(s):
        T, p, D = s.trup, s.p, s.D; sl, rady = s.rozvrh(); zn = len(T.dily); s.sl, s.radky = sl, rady; zab = s.zab
        P = np.stack([s.bod(sl, y, k) for y, k, _ in rady]); s.P = P; r, c = P.shape[:2]; N = normaly(P.reshape(-1, 3), mriz_F(r, c)).reshape(P.shape); N = -N if N[r // 2, c // 2, 2] < 0 else N
        nr = sum(m == 'podvodni' for _, _, m in rady); ven = (0, 0, 1); T_dela = []
        # rovný střed boku vystačí s řidšími sloupci, plná hustota je jen u střílen a v zakřivené přídi a zádi
        pevne = {0, c - 1, *(int(np.argmin(np.abs(sl - x0))) for x0, *_ in p['stupne'][1:])}; ridke = [0]
        for q in range(1, c):
            if q in pevne or not D or sl[ridke[-1]] - sl[q] >= (2.3 if .62 * s.xz < sl[q] < .55 * s.xp else 1.0): ridke.append(q)
        s.plocha('podvodni', P[:nr + 1][:, ridke], ven, .92, N[:nr + 1][:, ridke])
        for i in range(nr, r - 1):
            y, k, m = rady[i]; g = next((g for g in p['dela'] if D and abs(g['spodek'] - y) < 1e-6), None)
            if g:
                a = 0
                for x in g['x']:
                    j, j2 = [int(np.argmin(np.abs(sl - q))) for q in (x + g['sirka'] / 2, x - g['sirka'] / 2)]
                    if j > a: v = [a, *(q for q in ridke if a < q < j), j]; s.plocha(g.get('mat', m), P[i:i + 2][:, v], ven, 1., N[i:i + 2][:, v], prkna=dict(rozptyl=.03, zaklad=.95))
                    T_dela.append((x, g, [P[i, j], P[i, j2], P[i + 1, j2], P[i + 1, j]])); a = j2
                v = [a, *(q for q in ridke if q > a)]; s.plocha(g.get('mat', m), P[i:i + 2][:, v], ven, 1., N[i:i + 2][:, v], prkna=dict(rozptyl=.03, zaklad=.95))
            else: s.plocha(m, P[i:i + 2][:, ridke], ven, .95, N[i:i + 2][:, ridke], prkna=dict(delka=p.get('delka_prken', (3, 6))))
        if not D:
            for g in p['dela']:
                w = g['sirka'] / 2; T_dela += [(x, g, [s.bod(x + q, y) for q, y in ((w, g['spodek']), (-w, g['spodek']), (-w, g['vrsek']), (w, g['vrsek']))]) for x in g['x']]
        # vyvýšené boky nad přídí a zádí, vnitřek a horní lišta
        s.useky = []; bm = p.get('nastavba', 'trup_barva')
        for i, (x0, x1, dp, dz) in enumerate(p['stupne']):
            xs = sl[ridke]; xs = xs[(xs <= x0 + 1e-6) & (xs >= x1 - 1e-6)]
            if dz > 0:
                n = max(1, round(dz / .6)) if D else 1; Q = np.stack([s.bod(xs, zab + dz * j / n) for j in range(n + 1)]); s.plocha(bm, Q, ven, .95, prkna=True)
            vr = s.bod(xs, zab + dz); nn = jedn(s.kolmice(xs, zab + dz) * [1, 0, 1]); tl = p.get('tloustka', .26); vn = vr - nn * tl; vn[:, 2] = np.maximum(vn[:, 2], .02)
            sp = vn.copy(); sp[:, 1] = p['paluba'] + dp - .06 + s.sh(sp[:, 0]); sp[:, 0] = np.maximum(sp[:, 0], s.T[4](sp[:, 1]) + .12)
            s.plocha('drevo', np.stack([sp, vn]), (0, 0, -1), (.80, .62, .50))
            st = (vr + vn) / 2; st[:, 1] -= .02; T.lista(p.get('madlo', 'drevo'), st, tl + .2, .13, None, .95, bez=(0,)); s.useky.append((x0, x1, vr))
            for so in (i - 1, i + 1):                                            # čela tam, kde bok uskočí dolů
                if 0 <= so < len(p['stupne']) and p['stupne'][so][3] < dz:
                    q = st[0 if so < i else -1]; h = dz - p['stupne'][so][3]; T.kvadr(bm, (q[0], q[1] - h / 2, q[2]), (.12, h + .06, tl + .04))
        # střílny a děla
        s.usti = []
        for x, g, R in T_dela: s.strilna(x, g, R)
        for i, u in enumerate(sorted(s.usti, key=lambda q: -q[0])): s.prazdne[f'delo_P_{i + 1:02d}'] = (None, u.copy()); s.prazdne[f'delo_L_{i + 1:02d}'] = (None, u * [1, 1, -1])
        # lišty podél boku
        for i, (y, wd, hg, m, *od) in enumerate(p['listy']):
            if not D and (m != 'zlato' and wd < .2 or len(p['listy']) > 7 and i % (3 if p.get('uspora') else 2)): continue
            a, b = od if od else (s.xp, s.xz); xs = sl[(sl <= a + 1e-6) & (sl >= b - 1e-6)]
            hrube = s.xp * .45; krok = 3.2 if D else 9.                          # na rovném středu trupu stačí řídké body
            vyb = [0]
            for q in range(1, len(xs)):
                if xs[vyb[-1]] - xs[q] >= (krok if s.xz * .5 < xs[q] < hrube else krok * .38) or q == len(xs) - 1: vyb.append(q)
            xs = xs[vyb]
            q = s.bod(xs, y, float(np.interp(y, [rady[nr][0], p.get('prohyb_od', 2.)], [0, 1]))); T.lista(m, q, wd, hg, s.kolmice(xs, y) * [1, 0, 1], .95, konce=False, bez=(0, 3) if D else (0, 2, 3))
        T.zrcadli(zn)
        s.plocha('podvodni', np.stack([P[0], P[0] * [1, 1, -1]]), (0, -1, 0), .7)
        cel = P[nr:, 0]; s.plocha('trup_barva', np.stack([cel, cel * [1, 1, -1]]), (1, 0, 0), .9)
        x0, x1, dp, dz = p['stupne'][0]
        if dz > 0: q = np.stack([s.bod(np.array([s.xp]), zab + dz * t)[0] for t in (0, 1)]); s.plocha(bm, np.stack([q, q * [1, 1, -1]]), (1, 0, 0), .9)
        q = s.bod(np.array([s.xp]), zab + dz)[0]; T.kvadr('drevo', (q[0] + .05, q[1] - .1, 0), (.5, .9 if D else .6, .46), barva=.9)
        s.zrcadlo()

    def strilna(s, x, g, R):
        """Ostění, tma uvnitř, poklop a dělo. R = rohy: vpředu dole, vzadu dole, vzadu nahoře, vpředu nahoře."""
        T, D, p = s.trup, s.D, s.p; w = g['sirka'] / 2; h = g['vrsek'] - g['spodek']; n = s.kolmice(x, (g['spodek'] + g['vrsek']) / 2); st = np.mean(R, 0); hl = g.get('hloubka', .27); I = [q - n * hl for q in R]
        if D:
            for e in range(4): f = (e + 1) % 4; q = [R[f], R[e], I[e], I[f]]; dov = np.dot(np.cross(q[1] - q[0], q[2] - q[0]), (st - n * hl / 2) - (R[e] + I[f]) / 2) > 0; T.ctyruh('drevo', *(q if dov else q[::-1]), barva=(.62, .42, .30))
        I2 = I if D else [q + n * .10 for q in R]; q = I2 if np.dot(np.cross(I2[1] - I2[0], I2[2] - I2[0]), n) > 0 else I2[::-1]; T.ctyruh('drevo_tmave', *q, barva=.10, ao=False)
        t = jedn(R[0] - R[1]); up = jedn(np.cross(n, t)); up = up if up[1] > 0 else -up
        if g.get('poklop', True) and (D or len(p['dela']) < 2):
            uh = math.radians(g.get('uhel', 48)); sm = math.cos(uh) * up + math.sin(uh) * n; pant = (R[2] + R[3]) / 2 + n * .05 + up * .03; L = h * .86; pm = g.get('poklop_mat', 'trup_barva')
            T.kvadr(pm, pant + sm * L * .47, (2 * w * .96, L * .92, .07 if D else .02), (t, sm, np.cross(t, sm)), .95, bez=('+x', '-x') if D else ('+x', '-x', '+y', '-y'))
            if D: nn = np.cross(t, sm); nn = nn if nn[1] < 0 else -nn; T.kvadr('drevo', pant + sm * L * .47 + nn * .037, (2 * w * .8, L * .74, .03), (t, sm, nn), (.75, .55, .42), bez=('-z', '+x', '-x', '+y', '-y'))
        if g.get('ram') and D:                                                    # zlacený rám střílny
            for a, b in ((0, 1), (3, 2)): T.tram('zlato', R[a] + n * .04, R[b] + n * .04, .10, .10, n, bez=('+x', '-x'))
            for a, b in ((0, 3), (1, 2)): T.tram('zlato', R[a] + n * .04, R[b] + n * .04, .10, .10, n, bez=('+x', '-x'))
        osa = jedn(np.array([n[0] * .55, 0, n[2]])); r = g.get('raze', .18); ust = st + osa * (r * 5.4 if D else r * 5) - up * .04; s.usti.append(ust)
        o = -osa
        mn = 5 if len(p['dela']) > 1 else 6                                      # vícepalubní lodě mají hlavně úsporněji
        if D:
            prof = [(0, r * .95), (.05, r * 1.14), (.22, r * .84), (r * 7.6, r * 1.12)][mn == 5:]; T.tocene('kov', ust, o, prof + ([(r * 10.5, r * 1.4), (r * 13, r * 1.5), (r * 13.6, r * .9), (r * 14.4, r * .4)] if g.get('na_palube') else []), mn, konce=1); T.kotouc('kov', ust + osa * .006 - (osa * .05 if mn == 5 else 0), osa, r * .6, mn, .05)
        elif r > .1: T.trubka('kov', [ust - osa * r * 5, ust], [r * 1.25, r * 1.15], 4 if len(p['dela']) < 2 else 3, len(p['dela']) < 2 and 1)
        if D and g.get('na_palube'):
            y = s.paluba_y(ust[0]); c = ust + o * r * 11.5; bok = np.cross(osa, [0, 1, 0]); v = ust[1] - y
            for z in (-r * 1.5, r * 1.5): T.kvadr('drevo', [c[0] + bok[0] * z, y + v * .5, c[2] + bok[2] * z], (r * 8, v, .11), (osa, [0, 1, 0], bok), (.85, .55, .42), bez=('-y',))

    # --- záď ---
    def zrcadlo(s):
        T, D, p = s.trup, s.D, s.p; u = np.linspace(-1, 1, 13 if D else 5); nr = sum(m == 'podvodni' for *_, m in s.radky)
        rady = [(q[-1, 1], p.get('zrcadlo_mat', 'trup_barva') if m != 'podvodni' else m) for q, (_, _, m) in zip(s.P, s.radky)]; vrch = s.vrch_zad
        if vrch > rady[-1][0] + .05: rady += [(y, rady[-1][1]) for y in np.linspace(rady[-1][0], vrch, 4 if D else 2)[1:]]
        s.zad_vrch = vrch; G = np.stack([s.zad(u, np.full_like(u, y)) for y, _ in rady])
        for a in range(0, len(rady) - 1): s.plocha(rady[a][1], G[a:a + 2], (-1, 0, 0), .93)
        x0, x1, dp, dz = p['stupne'][-1]; yp = s.paluba_y(s.xz + .3) - .05; Q = np.stack([s.zad(u * .95, np.full_like(u, yp)), s.zad(u * .95, np.full_like(u, vrch))]); Q[0, :, 0] = s.T[4](yp) + .25; Q[1, :, 0] = s.T[4](vrch) + .25
        s.plocha('drevo', np.stack([Q[1], s.zad(u * .97, np.full_like(u, vrch - .01))]), (0, 1, 0), .8); s.plocha('drevo', Q, (1, 0, 0), (.80, .62, .50))
        kv = p.get('koruna', .5); q = s.zad(u, np.full_like(u, vrch)); q[:, 0] += .10; hor = .12 + kv * np.cos(u * math.pi / 2)**1.5; T.lista(p.get('nastavba', 'trup_barva'), q, .30, hor, (1, 0, 0)); q2 = q.copy(); q2[:, 1] += hor; T.lista(p.get('zad_lista', 'zlato'), q2, .46, .13, (1, 0, 0))
        s.zad_vrchol = vrch + .12 + kv; s.zadni_okna()
        for z, v in p.get('lucerny', []): s.svitilna(z, v)
        zy, zm = p.get('znak', (s.zad_vrchol - .3, .5)); c = s.zad(np.array(0.), np.array(min(zy, vrch))); c[1] = zy; s.kotva('znak_zad', c - [.14, 0, 0], zm)

    def svitilna(s, z, v):
        T = s.trup; u = z / max(.5, float(s.pul(s.T[4](s.zad_vrch), s.zad_vrch))); c = s.zad(np.array(u), np.array(s.zad_vrch)); y = s.zad_vrch + .12 + s.p.get('koruna', .5) * max(0, math.cos(u * math.pi / 2))**1.5; x = c[0] + .05
        if not s.D and v < 1.6 and s.p.get('uspora'): return
        if not s.D: T.kvadr('sklo', (x, y + .65 * v, z), (.34 * v, .5 * v, .34 * v), ao=False); T.kvadr('zlato', (x, y + 1.0 * v, z), (.4 * v, .2 * v, .4 * v), ao=False); return
        T.tocene('zlato', (x, y, z), (0, 1, 0), [(0, .06 * v), (.30 * v, .05 * v), (.34 * v, .16 * v)], 6); T.tocene('sklo', (x, y + .34 * v, z), (0, 1, 0), [(0, .13 * v), (.38 * v, .19 * v)], 6, konce=False, ao=False)
        T.tocene('zlato', (x, y + .72 * v, z), (0, 1, 0), [(0, .23 * v), (.05, .23 * v), (.17 * v, .10 * v), (.24 * v, .09 * v), (.32 * v, .01)], 6)

    def zadni_okna(s):
        """Řady oken na zrcadle s lištami, pilastry a případně ochozem, k tomu boční galerie."""
        T, D, p = s.trup, s.D, s.p; Z = p.get('zad_lista', 'zlato'); u = np.linspace(-1.02, 1.02, 9 if D else 4)
        def rozklad(u, y): a, b, c, d = [s.zad(np.array(q), np.array(w)) for q, w in ((u - .02, y), (u + .02, y), (u, y - .05), (u, y + .05))]; return s.zad(np.array(u), np.array(y)), b - a, d - c
        for y, h, n, *moz in p['okna']:
            ochoz = moz[0] if moz else 0; sir = 2 * float(s.pul(s.T[4](y), y)) * .94 / n
            if D:
                for i in range(n): c, vp, na = rozklad((-1 + (2 * i + 1) / n) * .94, y); s.okno(c - [.02, 0, 0], vp, na, sir * .68, h, *(p.get('pricky', (2, 3))))
                for i in range(n + 1): v = np.clip((-1 + 2 * i / n) * .94, -.985, .985); q = np.stack([s.zad(np.array(v), np.array(w)) - [.05, 0, 0] for w in (y - h * .72, y + h * .74)]); T.lista(Z, q, .13, .08, (0, 0, 1), konce=False)
            else:
                m = min(n, 3 - s.p.get('uspora', 0))
                for i in range(m): c, vp, na = rozklad((-1 + (2 * i + 1) / m) * .92, y); s.okno(c - [.05, 0, 0], vp, na, sir * n / m * .8, h, 1, 1, False)
            for w, sr, vy in ((y - h * .86, .26, .13), (y + h * .74, .26, .13)):
                if not D and w > y: continue
                q = s.zad(u, np.full_like(u, w)); q[:, 0] -= .04; T.lista(Z, q, sr, vy, (1, 0, 0))
            if ochoz:                                                             # vystouplý ochoz s kuželkami
                q = s.zad(u * .97, np.full_like(u, y - h * .84)); q[:, 0] -= ochoz / 2; T.lista(Z, q, ochoz, .12, (1, 0, 0)); q = q - [ochoz / 2 - .06, -.62, 0]; T.lista(Z, q, .14, .10, (1, 0, 0))
                if D:
                    for v in np.linspace(-.95, .95, 2 * n + 3 if len(p['okna']) < 4 else n + 4): c = s.zad(np.array(v), np.array(y - h * .84)) - [ochoz - .06, -.1, 0]; T.trubka(Z, [c, c + [0, .26, 0], c + [0, .54, 0]], [.03, .075, .03], 4, False, ao=False)
        if D and p.get('rozviliny'):
            for y, a in p['rozviliny']:
                for zn in (1, -1):
                    q = [s.zad(np.array(zn * (.2 + .7 * t)), np.array(y + a * math.sin(t * 3 * math.pi))) - [.07, 0, 0] for t in np.linspace(0, 1, 16)]; T.trubka('zlato', q, np.linspace(.09, .035, 16), 4)
                    for t in (.17, .5, .83): c = s.zad(np.array(zn * (.2 + .7 * t)), np.array(y)) - [.08, 0, 0]; T.elipsoid('zlato', c, (.07, .13, .19), 5, 3)
        if D and p.get('narozi', True):
            for zn in (1, -1): a, b = p.get('narozi_y', (s.zab * .9, s.zad_vrch)); q = np.stack([s.zad(np.array(zn * .985), np.array(y)) - [.04, 0, 0] for y in np.linspace(a, b, 6)]); T.trubka(Z, q, [.09, .13, .10, .13, .10, .16], 5)
        if p.get('galerie'): s.galerie2(**p['galerie'])

    def galerie2(s, x0, vyklon=.72, okna=3):
        T, D, p = s.trup, s.D, s.p; zn = len(T.dily); Z = p.get('zad_lista', 'zlato'); R = p['okna']; prof = []
        for i, (y, h, *_) in enumerate(R):
            d, n = y - h * .62, y + h * .62
            if i == 0: prof += [(d - h * .95, .02, 'trup_barva'), (d - h * .5, vyklon * .45, 'trup_barva')]
            prof += [(d - .12, vyklon * 1.12, Z), (d, vyklon, 'okna'), (n, vyklon, Z), (n + .14, vyklon * 1.14, 'trup_barva')]
        y = prof[-1][0]; prof += [(y + .12, vyklon * .8, 'trup_barva'), (y + .6, vyklon * .3, 'trup_barva'), (y + .85, 0., None)]
        if not D: prof = [q for q in prof if q[2] in ('okna', Z, None) or q is prof[0]]
        xs = np.array([0, .06, .14, .45, .75, 1.0]) if D else np.array([0, .12, 1.]); fx = np.interp(xs, [0, .06, .14, 1], [0, .62, 1, 1.])
        def g(y, o): xk = float(s.T[4](y)) + .01; x = x0 + (xk - x0) * xs; return np.stack([x, np.full_like(x, y), s.pul(x, y) + o * fx], -1)
        G = np.stack([g(y, o) for y, o, _ in prof])
        for i in range(len(prof) - 1): s.plocha('trup_barva' if prof[i][2] == 'okna' else prof[i][2], G[i:i + 2], (0, 0, 1), .95)
        vn = np.stack([[float(s.T[4](y)) + .01, y, float(s.pul(s.T[4](y), y)) - .15] for y, *_ in prof]); s.plocha('trup_barva', np.stack([G[:, -1], vn], 1), (-1, 0, 0), .95)
        for i, (_, _, m) in enumerate(prof[:-1]):
            if m != 'okna': continue
            a, b = G[i], G[i + 1]; q = (a + b) / 2; sv = b - a; h = (b[0][1] - a[0][1]) * .78
            if D:
                L = np.linalg.norm(q[-1] - q[2]); e = q[-1] - q[2]
                for j in range(okna): c = q[2] + e * (j + .5) / okna; s.okno(c + [0, 0, .03], -e, sv[3], L / okna * .74, h, 2, 3)
                s.okno(np.array([q[-1][0] - .03, q[-1][1], q[-1][2] - vyklon * .5]), (0, 0, 1), sv[-1] * [1, 1, 0], vyklon * .58, h, 1, 3)
            else: s.okno((q[1] + q[2]) / 2 + [0, 0, .04], q[1] - q[2], sv[1], abs(q[1][0] - q[2][0]) * .85, h, 1, 1, False)
        if D: c = g(prof[0][0] + .05, .15)[3]; T.elipsoid('zlato', c, (.30, .28, .18), 8, 4)
        T.zrcadli(zn)

    def galerie(s): pass

    # --- paluby ---
    def obrys(s, x): return max(.05, float(s.pul(x, s.paluba_y(x))) - .20)

    def paluby(s):
        T, D, p = s.trup, s.D, s.p; st = p['stupne']
        for i, (x0, x1, dp, dz) in enumerate(st):
            xa, xb = min(x0, float(s.T[1](p['paluba'] + dp + float(s.sh(x0)))) - .15) if i == 0 else x0 - 1e-3, max(x1, s.xz + .3) if i == len(st) - 1 else x1 + 1e-3
            n = max(2, int((xa - xb) / (max(1.5, s.xp * .08) if D else 6))); w = float(s.pul(0, p['paluba'])); k = max(8, int(w * 2 / max(.5, w * .1))) if D else 2; u = np.linspace(-1, 1, k + 1)
            G = np.array([[[x, p['paluba'] + dp + float(s.sh(x)) + .1 * (1 - q * q), q * max(.05, float(s.pul(x, p['paluba'] + dp + float(s.sh(x)))) - .2)] for x in np.linspace(xa, xb, n + 1)] for q in u])
            s.plocha('paluba', G, (0, 1, 0), .93, prkna=dict(rozptyl=.14, zaklad=.84))
        for i in range(len(st) - 1):
            x = st[i][1]; a, b = st[i][2], st[i + 1][2]
            if abs(a - b) < .05: continue
            s.prepazka(x, min(a, b), max(a, b), 1 if b > a else -1)
        for co, *q in p.get('vybava', []):
            if D or co in ('naklad', 'stan', 'kajuta') or co == 'cluny' and len(p['dela']) < 4: getattr(s, co)(*q)
        if not D:
            for x, l, w in p.get('krabice', []): T.kvadr('drevo_tmave', (x, s.paluba_y(x) + .3, 0), (l, .6, w), bez=('-y',))

    def prepazka(s, x, d, n, smer):
        """Čelo vyvýšené paluby: stěna s dveřmi, okny a zábradlím nahoře. smer = kam se dívá (+1 k přídi)."""
        T, D, p = s.trup, s.D, s.p; y0 = p['paluba'] + float(s.sh(x)); w = float(s.pul(x, y0 + (d + n) / 2)) - .18; o = np.array([smer, 0, 0.]); Z = p.get('zad_lista', 'zlato')
        s.plocha(p.get('prepazka', 'drevo'), [[(x, y0 + d - .05, z) for z in np.linspace(-w, w, 9 if D else 2)], [(x, y0 + n + .04, z) for z in np.linspace(-w, w, 9 if D else 2)]], o, .85)
        T.kvadr(Z, (x + smer * .06, y0 + n - .02, 0), (.2, .16, 2 * w), barva=.95)
        if not D: return
        h = n - d
        if h > 1.4:
            for z in (-w * .16, w * .16): T.kvadr('drevo_tmave', (x + smer * .03, y0 + d + .85, z), (.06, 1.6, .7), barva=.8)
            for z in (-w * .42, -w * .66, w * .42, w * .66): s.okno((x + smer * .02, y0 + d + h * .56, z), (0, 0, -smer), (0, 1, 0), min(.75, w * .16), h * .36, 2, 2)
            for zz in (-1, 1):                                                    # schůdky po stranách
                A, B = np.array([x + smer * .05, y0 + n, zz * w * .87]), np.array([x + smer * h * .8, y0 + d + .05, zz * w * .87])
                for k in (-.32, .32): T.tram('drevo', A + [0, 0, k], B + [0, 0, k], .07, .2)
                for t in np.linspace(.14, .9, 5): T.kvadr('drevo', A + (B - A) * t, (.24, .05, .64), bez=('-y', '+z', '-z'))
        s.zabr([(x + smer * -.06, y0 + n + .05, -w), (x - smer * .06, y0 + n + .05, w)], .95, max(.9, s.xp / 18), p.get('zabradli_mat', 'drevo'))

    def karonady(s, *xs, r=.13):
        T = s.trup
        for z in (1, -1):
            for x in xs:
                Y = s.paluba_y(x) + .1; c = np.array([x, Y + .62, z * (s.obrys(x) - .30)]); T.tocene('kov', c, (0, 0, -z), [(0, r * 1.1), (.12, r), (.95, r * 1.5), (1.05, r * .8)], 6)
                T.kvadr('drevo', c + [0, -.38, -z * .72], (.42, .36, 1.05), barva=(.8, .55, .42), bez=('-y',)); T.kvadr('drevo_tmave', c + [0, -.58, -z * .72], (.70, .16, 1.15), bez=('-y',))

    def zabrdlo(s, x0, x1, h=.6):
        """Lehké zábradlí na boku mezi x0 a x1."""
        for z in (1, -1):
            xs = np.linspace(x0, x1, max(3, int((x0 - x1) / 1.2))); q = s.bod(xs, s.zab + s.stupen((x0 + x1) / 2)[1]) * [1, 1, z]; q[:, 2] -= z * .13; q[:, 1] += .10; s.zabr(q, h, max(1.4, s.xp / 11), s.p.get('zabradli_mat', 'drevo'))

    def lana(s, *xs):
        rng = random.Random(7); T = s.trup
        for z in (1, -1):
            for x in xs: r = rng.uniform(.22, .30); c = np.array([x, s.paluba_y(x) + .08, z * max(.3, s.obrys(x) - .6)]); T.trubka('lano', [c + [r * math.cos(q), .05, r * math.sin(q)] for q in np.linspace(0, 2 * math.pi, 7)], .08, 3, False)

    def sudy(s, *body):
        for x, z in body: s.trup.tocene('drevo_tmave', (x, s.paluba_y(x) + .05, z), (0, 1, 0), [(0, .24), (.42, .32), (.85, .24)], 8, barva=(1., .95, .9))

    def kormidlo_paka(s, x):
        """Kormidelní páka malých lodí."""
        y = s.paluba_y(x); s.trup.tram('drevo', (x, y + .95, 0), (s.xz + .2, y + .75, 0), .12, .14)

    def kajuta(s, x, l, w, h):
        """Nízká palubní nástavba s okénky."""
        T = s.trup; y = s.paluba_y(x); T.kvadr('drevo', (x, y + h / 2, 0), (l, h, w), barva=.92, bez=('-y',)); T.kvadr(s.p.get('strecha', 'trup_barva'), (x, y + h + .04, 0), (l + .25, .09, w + .25))
        if s.D:
            for z in (1, -1):
                for t in (-.3, 0, .3): s.okno((x + t * l, y + h * .55, z * w / 2), (z, 0, 0), (0, 1, 0), .34, h * .38, 2, 1)

    def naklad(s, x0, x1, vrstev=2):
        """Žoky, bedny a sudy na palubě kupce, přes ně lana."""
        T, D = s.trup, s.D; rng = random.Random(11)
        for v in range(vrstev):
            x = x0 - v * .5
            while x > x1 + v * .5:
                l = rng.uniform(1.0, 1.7) if D else 3.4; sir = s.obrys(x) - 1.5 - v * .7; m = max(2, int(2 * sir / 1.25)) if D else 1
                for i in range(m):
                    z = -sir + (i + .5) * 2 * sir / m; y = s.paluba_y(x) + .1 + v * .85; h = rng.uniform(.72, .95); b = 2 * sir / m
                    if D and rng.random() < .55: T.elipsoid('platno', (x - l / 2, y + h * .46, z), (l * .54, h * .56, b * .54), 7, 4, barva=np.array([.62, .50, .34]) * rng.uniform(.75, 1.05))
                    elif D and rng.random() < .3: [T.tocene('drevo_tmave', (x - l * q, y, z), (0, 1, 0), [(0, .28), (.42, .37), (.85, .28)], 7, barva=(1., .95, .9)) for q in (.25, .75)]
                    else: T.kvadr('drevo', (x - l / 2, y + h / 2, z), (l * .94, h, b * .92), barva=np.array([.75, .62, .48]) * rng.uniform(.75, 1.1), bez=('-y',))
                x -= l
        if D:
            for x in np.arange(x0 - .8, x1, -1.6): w = s.obrys(x); y = s.paluba_y(x); h = .95 * vrstev; T.trubka('lano', krivka([(x, y + .1, -w + .2), (x, y + h * .92, -w + 1.6), (x, y + h + .16, 0), (x, y + h * .92, w - 1.6), (x, y + .1, w - .2)], 9), .045, 3, False)

    # --- příď ---
    def prid(s):
        T, D, p = s.trup, s.D, s.p; q = p['prid']; k = q.get('k', 1.); yr = s.zab + float(s.sh(s.xp)); typ = q['typ']; Z = 'zlato' if q.get('zlato', True) else 'drevo'
        X = lambda x: s.xp + (x - 20.3) * k; Yy = lambda y: yr + (y - 5.6) * k; m = lambda x, y, z=0.: (X(x), Yy(y), z * k); H = lambda x, y: float(s.pul(x, y))
        # klounovec sleduje vaz trupu, nahoře vybíhá dopředu
        yh = np.array([-p['ponor'], -p['ponor'] * .5, .28, yr * .45, yr * .78, yr - .1]); xv = s.T[1](yh) - .45; vy = np.array([.9, 1.4, 1.5, 1.7, 2.5, 3.4]) * k * q.get('vylozeni', 1.); n = 11 if D else 6
        vn, ven = krivka(np.stack([xv, yh, 0 * yh], -1), n), krivka(np.stack([xv + vy, yh, 0 * yh], -1), n); tl = np.linspace(.17, .12, n)[:, None] * [[0, 0, 1]] * max(.6, k)
        for i0, i1, mt in ((0, (n - 1) * 2 // 5, 'podvodni'), ((n - 1) * 2 // 5, n - 1, 'trup_barva')):
            a = slice(i0, i1 + 1)
            for z in (1, -1): s.plocha(mt, np.stack([vn[a] + z * tl[a] * 1.6, ven[a] + z * tl[a]]), (0, 0, z), .9)
            s.plocha(mt, np.stack([ven[a] + tl[a], ven[a] - tl[a]]), (1, 0, 0), .9)
        s.plocha('drevo', [[vn[-1] - tl[-1], vn[-1] + tl[-1]], [ven[-1] - tl[-1], ven[-1] + tl[-1]]], (0, 1, 0)); spic = ven[-1]
        zn = len(T.dily)
        if typ == 'galion':
            # zlacená oblouková zábradlí zobu, sbíhají se pod figurou
            def obl(yb, dx, dy, zs):
                xb = X(17.3 + dx); a = np.array([xb, Yy(yb), H(xb, Yy(yb)) + .06]); e = spic + [-.1 + (dx - .2) * -.3, dy * k, zs]; return krivka([a, a + (e - a) * [.36, .1, .42] + [0, -.42 * k, 0], a + (e - a) * [.72, .42, .80] + [0, -.42 * k, 0], e], 14 if D else 5)
            rl = [obl(5.15, 0, .75, .16), obl(4.45, .3, -.15, .20), obl(3.75, .7, -.85, .16)]; T.lista('drevo', rl[0], .16, .17); T.lista(Z, rl[1], .13, .13); T.lista(Z, rl[2], .15, .15)
            for nz in (0, 1): s.plocha('trup_barva', np.stack([rl[2], rl[1]]) - [0, 0, .05 * nz], (0, 0, 1 - 2 * nz), .95 - .35 * nz)
            if D:
                for i in (2, 4, 6, 8, 10): T.trubka('drevo', [rl[2][i], rl[1][i] + [0, .05, .03], rl[0][i] + [0, .05, 0]], .07 * k, 4)
                for i in (3, 5, 7, 9): T.elipsoid(Z, (rl[1][i] + rl[2][i]) / 2 + [.02, .06, .05], (.24 * k, .17 * k, .07), 6, 3)
                T.trubka(Z, [spic + [-.75 * k + .5 * k * (1 - t / 9.5) * math.cos(t), -1.0 * k + .5 * k * (1 - t / 9.5) * math.sin(t), .16] for t in np.linspace(0, 8.5, 16)], np.linspace(.10, .045, 16) * k, 4)
        elif typ == 'zob':                                                         # dlouhý plochý zob galeony: rošt s nízkým bokem
            L = q['delka']; xb = X(18.6); yb = yr - .9; e = np.array([xb + L, yb + .9, 0]); xs = np.linspace(0, 1, 9 if D else 3); wz = H(xb - .6, yb) * .62
            K = np.stack([[xb - .3 + (L + .3) * t, yb + .9 * t, wz * (1 - t)**.75 + .16] for t in xs])
            s.plocha('trup_barva', np.stack([K - [0, .55, 0], K + [0, .35, 0]]), (.3, 0, 1), .95); s.plocha('drevo', np.stack([K + [0, .35, 0], K + [0, 0, -.04]]), (0, 0, -1), .7); T.lista(Z, K + [0, .33, .02], .16, .13); T.lista(Z, K - [0, .60, -.03], .16, .13)
            s.plocha('drevo', np.stack([K, K * [1, 1, 0]]), (0, 1, 0), .75); s.plocha('trup_barva', np.stack([K - [0, .55, 0], K * [1, 1, 0] - [0, .75, 0]]), (0, -1, 0), .7)
            if D:
                for i in range(1, 8): T.trubka(Z, [K[i] + [0, -.5, .06], K[i] + [0, .3, .06]], [.09, .06], 4)
                for i in range(1, 8, 2): T.elipsoid(Z, (K[i] + K[i + 1]) / 2 + [0, -.1, .06], (.32, .18, .08), 6, 3)
                T.trubka(Z, krivka([K[7] - [0, .7, 0], (spic + K[5]) / 2 - [0, .9, -.1], spic + [-.8, -1.2, .1]], 8), .12, 5)
            spic = e
        # kotva
        ka = q.get('kotva', .0)
        if ka:
            xa = X(16.4); ya = yr - .35; A, B = np.array([xa, ya, H(xa, ya) - .5]), np.array([xa + 1.5 * ka, ya + .4 * ka, H(xa, ya) + 1.15 * ka]); T.tram('drevo', A, B, .30 * ka, .32 * ka); T.kvadr(Z, B, (.10, .36 * ka, .36 * ka), (jedn(B - A), (0, 1, 0), np.cross(jedn(B - A), (0, 1, 0))))
            if D:
                kk = B + [-.05, -.40 * ka, 0]; T.lano(B, kk, .05); xp_ = X(14.7); yp = ya - .75 * ka; pata = np.array([xp_, yp, H(xp_, yp) + .38]); d = pata - kk; T.trubka('kov', [kk, pata], [.08 * ka, .12 * ka], 6)
                T.tram('drevo_tmave', kk + d * .12 + np.array([.10, .75, .55]) * ka, kk + d * .12 + np.array([-.10, -.75, -.25]) * ka, .15, .20, (1, 0, 0)); e = jedn(d); nn = jedn(np.cross(e, [0, 0, 1.]))
                T.trubka('kov', krivka([pata + (nn * .85 - e * .62) * ka, pata + (nn * .5 - e * .16) * ka, pata, pata - (nn * .5 + e * .16) * ka, pata - (nn * .85 + e * .62) * ka], 9), np.array([.05, .08, .1, .11, .12, .11, .1, .08, .05]) * ka, 5)
        T.zrcadli(zn)
        fm = q.get('figura', 1.)
        if fm:
            f = spic + np.array(q.get('figura_posun', (-.45, 0, 0))) * fm
            if D: s.kotva('figura', f, fm)
            else: T.elipsoid('zlato', f + np.array([.4, .55, 0]) * fm, (.36 * fm, 1.05 * fm, .30 * fm), 5, 4)
        s.spic = spic; s.celen()

    def celen(s):
        """Čelen s čnělkou; pevná součást trupu."""
        T, D = s.trup, s.D; C = s.p.get('celen')
        if not C: return
        pa, ca, sp = [np.array([x, y, 0.]) for x, y in (C['pata'], C['cap'], C['spicka'])]; e = jedn(ca - pa); up = np.array([-e[1], e[0], 0]); r = C.get('r', .42)
        T.trubka('drevo', [pa, pa + (ca - pa) * .3, pa + (ca - pa) * .7, ca], [r, r, r * .86, r * .64], 9 if D else 5); L = np.linalg.norm(sp - ca)
        j0 = ca - e * L * .4 + up * r * 1.15; s.jib0, s.jib1 = j0, sp; T.trubka('drevo', [j0, (j0 + sp) / 2, sp], [r * .48, r * .43, r * .22], 6 if D else 4)
        T.kvadr('drevo_tmave', ca + up * r * .5, (.28, r * 3, r * 1.5), (e, up, (0, 0, 1)))
        if D:
            for t in (.18, .5, .82): q = pa + (ca - pa) * t; T.tocene('lano', q - e * .10, e, [(0, r * (1.04 - .24 * t)), (.2, r * (1.02 - .24 * t))], 9, konce=False)
            dol = ca + np.array([.25, -r * 7, 0]); vaz = np.array([s.T[1](.6) + .9, 1.0, 0]); T.trubka('drevo', [ca + [.1, -.2, 0], dol], [r * .26, r * .15], 5); T.lano(dol, sp, .035); T.lano(dol, vaz + [0, .8, 0], .035); T.lano(pa + (ca - pa) * .8 - up * r * .7, vaz, .055)
            xk = s.xp * .87; yk = s.zab + float(s.sh(xk)) - .3
            for z in (1, -1): T.lano(ca, (xk, yk, z * float(s.pul(xk, yk))), .045); T.lano(sp, (xk - 1, yk, z * float(s.pul(xk - 1, yk))), .03, .1, 2)

    # --- záď pod vodou a kormidlo ---
    def kormidlo(s):
        T, t = s.trup, s.p['ponor']; yv = s.p.get('kormidlo', 2.2); k = max(.55, t / 3.6)
        for y0, y1, mt in ((-t * .985, .28, 'podvodni'), (.28, yv, 'trup_barva')):
            q = np.array([[(float(s.T[4](y)) - .02 - np.interp(y, [-t, 0, yv], [1.55, 1.25, .75]) * k, y, 0), (float(s.T[4](y)) - .02, y, 0)] for y in (y0, y1)])
            for z in (1, -1): s.plocha(mt, q + [0, 0, z * .15 * k], (0, 0, z), .88)
            o = np.array([[0, 0, .15 * k]]); s.plocha(mt, np.stack([q[:, 0] - o, q[:, 0] + o]), (-1, 0, 0), .88)
            if mt == 'trup_barva': s.plocha(mt, np.stack([q[1] - o, q[1] + o]), (0, 1, 0), .88)

    def lavice(s):
        """Boční lavice s kladkami vantů, vlajkový stožár, stíhací děla."""
        T, D, p = s.trup, s.D, s.p; zn = len(T.dily); s.kotveni = []; yl = p['lavice']; vyl = p.get('lavice_vyl', .50)
        for m in p['stezne']:
            n = m['vanty']; roz = m.get('roztec', .62); x1 = m['x'] - m.get('vzad', .3); xs = [x1 - i * roz for i in range(n)] + [x1 - (n + .3) * roz, x1 - (n + 1.1) * roz]; yy = m.get('lavice', yl)
            q = s.bod(np.linspace(x1 + .35, xs[-1] - .35, 5 if D else 2), yy); q[:, 2] += vyl * .56; T.lista('drevo_tmave', q, vyl * 1.24, .12, None, 1., bez=(1,) if not D else ()); body = []
            for x in xs:
                b = s.bod(x, yy + .12); k = b + [0, .02, vyl]; body.append(k)
                if D: T.tocene('drevo_tmave', k + [0, .18, -.05], (0, 0, 1), [(0, .03), (.05, .15), (.10, .03)], 5, konce=False); T.lano(k + [0, .1, 0], s.bod(x, yy - .55) + [0, 0, .05], .035, mat='kov')
            s.kotveni.append(body)
        if D and p.get('schudky') is not None:
            x = p['schudky']
            for y in np.arange(.7, s.zab, .46 + .3 * p.get('uspora', 0)): c = s.bod(x, y, min(1., y / 2.5)); n = s.kolmice(x, y); T.kvadr('drevo', c + n * .08, (.95, .07, .2), ((1, 0, 0), jedn(np.cross(n, [1, 0, 0])), n), .95, bez=('-z',))
        T.zrcadli(zn); v = p.get('stozar', 7.6); y0 = s.vrch_zad; x0 = float(s.T[4](y0))
        s.vlajka = [np.array([x0 + .35, y0 - .6, 0]), np.array([x0 + .35 - v * .2, y0 + v, 0])]
        if v > 1: T.trubka('drevo', s.vlajka, [.10, .05], 6 if D else 4); T.elipsoid('zlato', s.vlajka[1], (.12, .12, .12), 6, 4)
        s.prazdne['stihaci_prid'] = (None, np.array([s.xp + .6, s.zab + float(s.sh(s.xp)), 0])); s.prazdne['stihaci_zad'] = (None, np.array([s.xz - .8, min(s.zab, 3.2), 0]))

    # --- jednoduchý stěžeň malých lodí a latinská takeláž ---
    def stezen(s, i):
        m = s.p['stezne'][i]
        if not m.get('prosty'): return Lod.stezen(s, i)
        h, D = s.hlavy[i], s.D; N = i + 1; o = h['zakl']; S = s.uzel(f'stezen_{N}', None, o); r = m['r']; L = lambda v: np.asarray(v, float) - o; yk, yv = m['kos'] - o[1], m['spicka'] - o[1]; kl = m.get('klon', 0.)
        osa = lambda y: np.array([-kl * y, y, 0.]); s.sklon = kl; h['kos'] = o + osa(yk); h['spicka'] = o + osa(yv); lb = 1. if D else (.22, .24, .30); ml = 'lano' if D else 'drevo'; tm = 'drevo_tmave' if D else 'drevo'
        S.trubka('drevo', [osa(-.4), osa(yk * .4), osa(yk), osa(yv)], [r, r * .97, r * .72, r * .22], 9 if D else 5); S.kvadr(tm, osa(yk) + [.1, 0, 0], (r * 2.6, .18, r * 4), barva=1. if D else (.42, .38, .36))
        if D:
            for t in np.linspace(.12, .85, 6): S.tocene('drevo', osa(yk * t), (0, 1, 0), [(0, r * 1.06), (.12, r * 1.05)], 9, konce=False, barva=(.62, .52, .42))
            S.tocene('drevo_tmave', (0, -.12, 0), (0, 1, 0), [(0, r * 1.8), (.14, r * 1.7), (.2, r * 1.1)], 9); S.tocene('drevo', osa(yv), (0, 1, 0), [(-.02, .10), (.05, .16), (.14, .13), (.2, .02)], 7)
        if m.get('hnizdo'):                                                       # strážní koš jako soudek
            c = osa(m['hnizdo'] - o[1]); S.tocene('drevo_tmave', c, (0, 1, 0), [(0, r * 1.2), (.15, .62), (1.1, .78)], 9 if D else 5, barva=1.); S.tocene('drevo', c + [0, 1.05, 0], (0, 1, 0), [(0, .82), (.12, .82)], 9 if D else 5)
        body = [L(b) for b in s.kotveni[i]]; nv = m['vanty']; hore = osa(yk - .1)
        for z in (1, -1):
            dole = [b * np.array([1, 1, z]) + [0, .42, 0] for b in body[:nv]]
            for j in range(nv) if D else range(0, nv, max(1, nv - 1)): S.lano(dole[j], hore + [0, 0, z * r * .7], .036 if D else .05, barva=lb, mat=ml)
            if D:
                for q in dole: S.tocene('drevo_tmave', q - [0, .02, .05], (0, 0, 1), [(0, .03), (.05, .13), (.10, .03)], 6, konce=False, ao=False); S.lano(q, q - [0, .36, 0], .045)
            for y in np.arange(.55, hore[1] * .92, .5 if D else 2.4): t = y / hore[1]; H = hore + [0, 0, z * r * .7]; S.lano(dole[0] + (H - dole[0]) * t, dole[-1] + (H - dole[-1]) * t, .016 if D else .04, barva=lb, mat=ml)
            S.lano(body[-1] * [1, 1, z] + [0, .3, 0], osa(yv * .93), .024 if D else .045, barva=lb, mat=ml)
        if i == 0 and s.p.get('celen'):
            s.stehy = []; ca = np.array([*s.p['celen']['cap'], 0.])
            for t, y, us, cip in s.p.get('kosatky', []):
                d = s.jib0 + (s.jib1 - s.jib0) * (.42 + .58 * t) + [0, .1, 0] if t > .1 else (ca + [0, .4, 0] if t >= 0 else np.array([s.xp + .3, s.zab + float(s.sh(s.xp)) + .2, 0])); hh = o + osa(y - o[1]) + [r * .6, 0, 0]; s.stehy.append((d, hh)); S.lano(L(hh), L(d), .036 if D else .05, barva=lb, mat=ml)
            S.lano(osa(yv * .97), L(s.jib1), .022 if D else .04, barva=lb, mat=ml)
        elif i and D: S.lano(osa(yk), L(s.hlavy[i - 1]['zakl'] + [0, 1., 0]), .04)
        if m.get('latina'): s.latina(i, m['latina']); s.uzel(f'rahna_{N}', f'stezen_{N}', (0, 0, 0))
        else: s.rahna(i, S)

    def latina(s, i, q):
        """Latinská plachta: dlouhé šikmé ráhno zavěšené na stěžni, trojúhelník pod ním. Otáčí se jako vratiplachta."""
        D = s.D; m = s.p['stezne'][i]; o = s.hlavy[i]['zakl']; N = i + 1; ot = np.array([-.0, 0, 0]); r = m['r'] * .62; zz = m['r'] + r + .04
        A, B, C = [np.array([x - o[0], y - o[1], zz]) for x, y in (q['spodek'], q['spicka'], q['cip'])]
        for jm, svin in ((f'latina_{N}', False), (f'latina_{N}_svinuta', True)):
            K = s.uzel(jm, f'stezen_{N}', (0, 0, 0), False); W = s.uzel(jm + '_drevo', jm, (0, 0, 0), False) if D else K; dm = 'drevo' if D else 'platno'; db = (.95, .85, .75) if D else (.55, .30, .12); t = np.linspace(0, 1, 7 if D else 4)
            W.trubka(dm, A + (B - A) * t[:, None], r * (1 - .6 * np.abs(2 * t - 1)**1.8), 7 if D else 4, barva=np.array([db] * len(t)), ao=False)
            if D:
                for w in np.linspace(.12, .88, 9): c = A + (B - A) * w; W.tocene('lano', c, B - A, [(0, r * 1.12), (.12, r * 1.12)], 6, konce=False, ao=False)
            if svin:
                k = 13 if D else 5; w = np.linspace(.03, .97, k); rr = (.10 + .20 * np.sin(np.pi * w)) * (1 + (.12 * np.cos(np.arange(k) * math.pi) if D else 0)) * q.get('balik', 1.); K.trubka('platno', A + (B - A) * w[:, None] + [0, -r - .12, 0], rr, 6 if D else 4, barva=np.repeat((.92 + .05 * np.cos(np.arange(k) * math.pi))[:, None], 3, 1)); continue
            Lp = np.linalg.norm(B - A)
            def f(u, v, w):
                """u: po ráhně od předního konce, v: od ráhna k cípu."""
                a = A + (B - A) * (.02 + .96 * u[..., None]) + [0, -r, 0]; v1 = v * .985; P = a + (C - a) * v1[..., None]; sv = np.sin(np.pi * np.minimum(1, v * .9 + .05)); P[..., 0] += .05 * Lp * u**3 * np.sin(np.pi * v); P[..., 1] += .035 * Lp * np.sin(np.pi * u) * v**2 * (1 - v)
                P[..., 2] += w * Lp * .15 * sv * np.sin(np.pi * (.08 + .84 * u)) * (1 - .35 * v); return P
            s.bunka = 12 if i == len(s.p['stezne']) - 1 else 15; s.plachta(K, f, 12 if D else 5, 10 if D else 4, 6)

    def takelaz(s):
        st = s.p['stezne']; s.hlavy = [dict(zakl=np.array([m['x'], s.paluba_y(m['x']) + .1, 0.]), kos=np.array([m['x'], m['kos'], 0.]), saling=np.array([m['x'] + .5, m.get('saling', m['kos']), 0.]), tg=np.array([m['x'] + .72, m['spicka'] * .905, 0.]), spicka=np.array([m['x'] + (0 if m.get('prosty') else .72), m['spicka'], 0.])) for m in st]
        for i in range(len(st)): s.stezen(i)
        if s.p.get('kosatky'): s.kosatky()
        if s.p.get('vratiplachta'): s.vratiplachta()
        s.vlajky()

    # --- vesla a galérové kusy ---
    def vesla(s, n, x0, roztec, thol, konec, r=.09):
        """Řada vesel na bok. UV.x = vzdálenost od havlinky, podle ní hra veslem zabírá."""
        for jm, z in (('vesla_P', 1), ('vesla_L', -1)):
            K = s.uzel(jm, None, (0, 0, 0), False)
            for i in range(n):
                x = x0 - i * roztec; o = np.array([1, 1, z]); a, b = np.array([x, thol[1], thol[0]]), np.array([x - 1.1, konec[1], konec[0]]); vn = a - (b - a) * .22; body = [vn, a, a + (b - a) * .72, b]; od = len(K.dily)
                K.trubka('veslo', np.array(body) * o, [r * .8, r, r * .75, r * .6], 5 if s.D else 3, barva=.95, ao=False); d = jedn(b - a); p = np.array([1., 0, 0]) * .17 * (r / .09); l0 = a + (b - a) * .72
                Q = np.array([l0, l0 + p * .8 + d * .3, b + p, b - p, l0 - p * .8 + d * .3]) * o
                for zn in (1, -1): q = Q + np.array([0, .03 * zn, 0]); F = [[0, 1, 4], [1, 2, 3], [1, 3, 4]]; nn = np.cross(q[1] - q[0], q[4] - q[0]); F = F if nn[1] * zn > 0 else [f[::-1] for f in F]; K.dej('veslo', q, F, None, 1.05 if zn > 0 else .8, ao=False)
                D0 = np.linalg.norm(b - a)
                for q in K.dily[od:]: t = (q['V'] * o - a) @ d / D0; q['uv'] = np.stack([t, np.full(len(t), i / n)], -1)

    def vyloznik(s, x0, x1, sir, y):
        """Vnější rám galéry (apostis), o který se opírají vesla."""
        T, D = s.trup, s.D; xs = np.linspace(x0, x1, 12 if D else 3)
        for z in (1, -1):
            q = np.stack([xs, y + s.sh(xs), np.full_like(xs, z * sir)], -1); T.lista('trup_pruh', q, .34, .30); T.lista('zlato', q + [0, .30, z * .06], .30, .07)
            v = np.array([[x, y + .12 + float(s.sh(x)), z * (float(s.pul(x, s.zab)) - .1)] for x in xs]); s.plocha('paluba', np.stack([q + [0, .14, 0], v]), (0, 1, 0), .85); s.plocha('drevo', np.stack([q + [0, .02, 0], v - [0, .12, 0]]), (0, -1, 0), .55)
            for x in (x0, x1): T.tram('drevo', (x, y + .12 + float(s.sh(x)), z * (float(s.pul(x, s.zab)) - .3)), (x, y + .12 + float(s.sh(x)), z * (sir + .15)), .3, .3)
            if D:
                for x in xs[1:-1]: T.tram('drevo', (x, 1.0, z * float(s.pul(x, 1.0))), (x, y + float(s.sh(x)), z * (sir - .1)), .12, .16, barva=.85)

    def lavicky(s, x0, x1, n):
        T = s.trup; s0 = lambda x: s.paluba_y(x)
        for x in np.linspace(x0, x1, n):
            w = s.obrys(x)
            for z in (1, -1): T.kvadr('drevo', (x, s0(x) + .48, z * (w * .5 + .35)), (.34, .08, w - .7), barva=.9); T.kvadr('drevo', (x, s0(x) + .24, z * (w * .5 + .35)), (.08, .45, w - .9), barva=.7)
        q = np.array([[x, s0(x) + .1, 0] for x in np.linspace(x0 + .5, x1 - .5, 6)]); T.lista('drevo', q, 1.0, .5, barva=.95)      # ulička středem

    def stan(s, x0, x1, vys, sir):
        """Klenutý stan na zádi galéry: pruhovaná látka na žebrech, zlacené sloupky."""
        T, D = s.trup, s.D; xs = np.linspace(x0, x1, 13 if D else 5); u = np.linspace(-1, 1, 11 if D else 5); y = s.paluba_y((x0 + x1) / 2)
        G = np.array([[[x, y + vys * (.62 + .38 * math.cos(q * math.pi / 2)) + .3 * ((x - x0) / (x1 - x0))**2, sir * math.sin(q * math.pi / 2)] for x in xs] for q in u])
        for i in range(len(xs) - 1): m = 'trup_pruh' if i % 2 else 'trup_barva'; s.plocha(m, G[:, i:i + 2], G[:, i:i + 2] - [x0, y, 0], .95); s.plocha(m, G[:, i:i + 2] - [0, .04, 0], -(G[:, i:i + 2] - [x0, y, 0]), .6)
        for j in (0, -1): T.lista('zlato', G[j] - [0, .1, 0], .12, .14)
        for i in ((0, 4, 8, 12) if D else (0, 4)):
            T.trubka('zlato' if i in (0, len(xs) - 1) else 'drevo', G[:, i], .07, 4 if D else 3, False)
            for z in (0, -1): T.trubka('zlato', [G[z, i] * [1, 0, 1] + [0, y, 0], G[z, i]], [.09, .06], 5 if D else 3, False)

    def rambada(s, x0, x1, h):
        """Bojová plošina na přídi galéry."""
        T = s.trup; xs = np.linspace(x0, x1, 5); y = s.paluba_y((x0 + x1) / 2)
        for z in (1, -1):
            q = np.array([[x, y + h, z * min(2.4, float(s.pul(x, s.zab)) + .1)] for x in xs]); s.zabr(q, .9, .9)
            for x, _, zz in q[::2]: T.tram('drevo', (x, y, zz * .92), (x, y + h, zz), .16, .16, (1, 0, 0))
        G = np.array([[[x, y + h, k * min(2.4, float(s.pul(x, s.zab)) + .1)] for x in xs] for k in np.linspace(-1, 1, 7)]); s.plocha('paluba', G, (0, 1, 0), .9, prkna=dict(rozptyl=.12, zaklad=.85)); s.plocha('drevo', G - [0, .12, 0], (0, -1, 0), .6)

    def ostruha(s, L, y):
        """Okovaná ostruha galéry nad hladinou."""
        T = s.trup; a = np.array([s.xp - 1.2, y - .3, 0]); b = np.array([s.xp + L, y + .35, 0]); n = 8 if s.D else 5; T.trubka('trup_barva', [a, a + (b - a) * .5, b - (b - a) * .12], [.62, .42, .26], n); T.trubka('zlato', [b - (b - a) * .13, b - (b - a) * .10, b], [.32, .32, .07], n)
        if s.D:
            for t in (.35, .55, .72): c = a + (b - a) * t; T.tocene('zlato', c, b - a, [(0, .60 - .32 * t), (.16, .60 - .32 * t)], n, konce=False)
            for z in (1, -1): T.trubka('drevo', [(s.xp - 1.6, s.zab + float(s.sh(s.xp)) - .1, z * .7), a + (b - a) * .7], [.10, .07], 5)

    def cela(s):
        """Velká zlacená koruna nad zádí vlajkové lodi."""
        T, D = s.trup, s.D; x = float(s.T[4](s.zad_vrch)) - .1; y = s.zad_vrchol + .1; R = 1.7; n = 8 if D else 4; Z = 'zlato'
        T.tocene(Z, (x, y, 0), (0, 1, 0), [(-.2, R * .7), (.15, R * .95), (.3, R), (.75, R), (.85, R * 1.08), (1.0, R * 1.04)], 12 if D else 6)
        for i in range(n):
            a = 2 * math.pi * i / n; d = np.array([math.cos(a), 0, math.sin(a)]); q = krivka([np.array([x, y + .9, 0]) + d * R, np.array([x, y + 2.1, 0]) + d * R * 1.12, np.array([x, y + 3.0, 0]) + d * R * .7, np.array([x, y + 3.2, 0]) + d * .12], 7 if D else 4); T.trubka(Z, q, np.linspace(.17, .09, len(q)), 5 if D else 3, False)
            if D: T.elipsoid(Z, np.array([x, y + 1.35, 0]) + d * R * 1.1, (.2, .3, .2), 6, 4); T.elipsoid('sklo', np.array([x, y + .55, 0]) + d * R * 1.0, (.14, .16, .14), 5, 3, ao=False)
        T.elipsoid('sklo' if D else Z, (x, y + 1.2, 0), (R * .62, .75, R * .62), 8 if D else 5, 5 if D else 3, ao=False); T.elipsoid(Z, (x, y + 3.45, 0), (.36, .36, .36), 8, 5); T.kvadr(Z, (x, y + 4.15, 0), (.13, .95, .13)); T.kvadr(Z, (x, y + 4.25, 0), (.13, .13, .6))

    def postav(s):
        s.plast(); s.paluby(); s.prid(); s.kormidlo(); s.lavice(); s.takelaz()
        for co, *q in s.p.get('navic', []): getattr(s, co)(*q)
        return s


# ---------- pevnost ----------

class Pevnost:
    """Pobřežní pevnost: skála, bastionová hradba s kasematami, horní pevnůstka a věž. Hra ji neotáčí ani nekolébá."""
    dal = 26.

    def __init__(s, p, detail):
        s.p, s.D, s.rng = p, detail, random.Random(1588); s.uzly, s.prazdne = {}, {}; d = Dilna(True); s.uzly['trup'] = (None, np.zeros(3), d); s.trup = d

    plocha = Plavidlo.plocha; kotva = Lod.kotva

    @staticmethod
    def ven(a, b, B):
        """Vnější normála hrany a–b obrysu B (podle smyslu obíhání, platí i pro nevypuklý půdorys)."""
        x, z = B[:, 0], B[:, 1]; smysl = np.sign(np.sum(x * np.roll(z, -1) - np.roll(x, -1) * z)); e = jedn(b - a); return np.array([e[1], -e[0]]) * smysl

    def zed(s, body, y0, y1, svah=.0, mat='kamen', okna=(), jas=.95, uzavrena=True):
        """Zeď nad obrysem body (x, z) z kvádříkové mřížky; svah = o kolik se nahoře zužuje. okna = {strana: [t]} otvory kasemat."""
        B = np.asarray(body, float); c = B.mean(0); n = len(B); H = B + (c - B) * (svah / np.linalg.norm(B - c, axis=1))[:, None]
        for i in range(n if uzavrena else n - 1):
            a, b, ha, hb = B[i], B[(i + 1) % n], H[i], H[(i + 1) % n]; L = np.linalg.norm(b - a); k = max(1, int(L / 3.4)) if s.D else 1; r = max(1, round((y1 - y0) / 1.5)) if s.D else 1
            t, w = np.meshgrid(np.linspace(0, 1, k + 1), np.linspace(0, 1, r + 1)); P = np.zeros((r + 1, k + 1, 3)); xz = (a + (b - a) * t[..., None]) * (1 - w[..., None]) + (ha + (hb - ha) * t[..., None]) * w[..., None]; P[..., 0], P[..., 2], P[..., 1] = xz[..., 0], xz[..., 1], y0 + (y1 - y0) * w
            o = s.ven(a, b, B); q = np.array([o[0], 0, o[1]])
            s.plocha(mat, P, q, jas, prkna=dict(rozptyl=.15, zaklad=jas - .08, delka=(1, 2)))
        return H

    def deska(s, body, y, mat='dlazba', jas=.9):
        B = np.asarray(body, float); c = B.mean(0); V = np.vstack([np.c_[B[:, 0], np.full(len(B), y), B[:, 1]], [[c[0], y, c[1]]]]); n = len(B); F = np.array([[n, i, (i + 1) % n] for i in range(n)]); g = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])[:, 1] < 0; F[g] = F[g][:, ::-1]; s.trup.dej(mat, V, F, np.tile([0, 1., 0], (n + 1, 1)), jas)

    def cimburi(s, H, y, h=1.6, d=1.4, krok=4.2, mezera=1.5):
        """Předprseň se stínkami podél horní hrany."""
        T = s.trup; n = len(H); c = H.mean(0)
        for i in range(n):
            a, b = H[i], H[(i + 1) % n]; L = np.linalg.norm(b - a); e = (b - a) / L; k = max(1, round(L / krok / (1 if s.D else 1.7))); o = s.ven(a, b, H); osy = ([e[0], 0, e[1]], [0, 1, 0], [o[0], 0, o[1]])
            m = (a + b) / 2 - o * d / 2; T.kvadr('kamen', (m[0], y + h * .28, m[1]), (L, h * .56, d), osy, .9, bez=('-y',)); T.kvadr('rimsa', ((a + b)[0] / 2, y - .25, (a + b)[1] / 2), (L + .3, .45, .7), osy, 1.)
            if not s.D and L < 12: continue
            for j in range(k):
                q = a + e * L * (j + .5) / k - o * d / 2; T.kvadr('kamen', (q[0], y + h * .78, q[1]), (L / k - mezera, h * .46, d), osy, s.rng.uniform(.84, 1.0), bez=('-y',))

    def hlaska(s, x, z, y, r=1.7, h=4.2):
        """Rohová strážní budka s kupolí."""
        T = s.trup; n = 10 if s.D else 6; T.tocene('kamen', (x, y, z), (0, 1, 0), [(-3.0, .25), (-1.2, r * .9), (-.3, r * 1.12), (0, r * 1.12), (.02, r), (h * .62, r)], n, barva=.95); T.tocene('rimsa', (x, y + h * .62, z), (0, 1, 0), [(0, r * 1.18), (.3, r * 1.2)], n)
        T.tocene('tasky', (x, y + h * .62 + .3, z), (0, 1, 0), [(0, r * 1.08), (.7, r * .95), (1.35, r * .6), (1.75, .16)], n); T.tocene('kov', (x, y + h * .62 + 2., z), (0, 1, 0), [(0, .12), (.7, .05)], 4); 
        if s.D:
            for a in np.arange(4) * math.pi / 2 + .4: d = np.array([math.cos(a), 0, math.sin(a)]); T.kvadr('drevo_tmave', np.array([x, y + 1.5, z]) + d * r * .97, (.12, 1.1, .4), (d, (0, 1, 0), np.cross(d, (0, 1, 0))), .2, ao=False)

    def delo(s, x, y, z, zn, sirka=2.2):
        """Kasemata: rám, tma a hlaveň; ústí je uzel delo_*."""
        T = s.trup; o = np.array([0, 0, zn]); T.kvadr('drevo_tmave', (x, y, z - zn * .1), (sirka, 1.9, .5), barva=.12, ao=False); r = .27
        for a, b, w, h in ((0, 1.15, sirka + .9, .45), (0, -1.1, sirka + .9, .4), (-sirka / 2 - .22, 0, .45, 1.9), (sirka / 2 + .22, 0, .45, 1.9)): T.kvadr('rimsa', (x + a, y + b, z + zn * .16), (w, h, .5), barva=.95)
        u = np.array([x, y - .15, z + zn * 1.9])
        if s.D: T.tocene('kov', u, -o, [(0, r * .95), (.08, r * 1.2), (.3, r * .85), (2.3, r * 1.2)], 8, konce=1); T.kotouc('kov', u + o * .01, o, r * .6, 8, .05)
        else: T.trubka('kov', [u - o * 1.8, u], [r * 1.2, r], 4, 1)
        return u

    def postav(s):
        T, D, rng = s.trup, s.D, s.rng
        # skála pod hradbami: prstence rozrušené šumem, dole mokrá a tmavá
        n = 72 if D else 22; a = np.linspace(0, 2 * math.pi, n + 1); prst = [(-6, 86, 74), (-.5, 80, 68), (2.0, 75, 63), (4.8, 71, 59), (7.8, 66.5, 54.5), (10.8, 62.5, 50.5), (12.4, 57, 45), (12.6, 20, 20)] if D else [(-6, 86, 74), (1, 77, 65), (10.5, 63, 51), (12.6, 57, 45), (12.6, 20, 20)]; G = []
        for j, (y, rx, rz) in enumerate(prst):
            sum_ = np.array([.055 * math.sin(3 * q + j) + .05 * math.sin(7 * q + 2 * j) + .045 * math.sin(13 * q + 4 * j) + rng.uniform(-.035, .035) for q in a[:-1]]) * (1 if j < len(prst) - 2 else .3); sum_ = np.r_[sum_, sum_[0]]; e = 3.2; ru = 1 / (np.abs(np.cos(a))**e + np.abs(np.sin(a))**e)**(1 / e)
            G.append(np.stack([rx * ru * np.cos(a) * (1 + sum_), y + np.r_[(q := np.array([rng.uniform(-1, 1) for _ in a[:-1]]) * (1.1 if 0 < j < len(prst) - 2 else 0)), q[0]], rz * ru * np.sin(a) * (1 + sum_)], -1))
        G = np.array(G)
        for i in range(len(G) - 1):
            zak = ([.40, .55, .72, .84, .94, .98, .9] if D else [.45, .75, .95, .9])[i]; m = 'skala' if i < len(G) - 2 else 'trava'
            for k in range(n):                                                    # skála je hranatá: každá ploška má vlastní normálu
                q = G[i:i + 2, k:k + 2]; od = q * [1, 0, 1] + [0, 14, 0]; s.plocha(m, q, od, zak * rng.uniform(.82, 1.1))
        # hradba: obdélník se čtyřmi šípovými bastiony
        X, Z, bx = 44., 32., 13.
        ob = []
        for sx, sz in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
            q = [(sx * (X - 1), sz * (Z - bx)), (sx * (X + 8), sz * (Z - bx + 3)), (sx * (X + 9), sz * (Z + 8)), (sx * (X - bx + 3), sz * (Z + 7)), (sx * (X - bx), sz * (Z - 1))]; ob += q if sx * sz > 0 else q[::-1]
        y0, y1 = 9.5, 25.; H = s.zed(ob, y0, y1, 2.0); s.deska(H, y1, 'dlazba'); s.cimburi(H, y1)
        # deset kasemat na každém dlouhém boku, obě řady stejně
        i = 0; k = []
        for t in range(10):
            x = 27. - t * 6.; zz = Z - 1 - 2.0 * (17.2 - y0) / (y1 - y0) * .85
            for zn in (1, -1): k.append((zn, s.delo(x, 17.2, zn * zz, zn)))
        for zn, jm in ((1, 'P'), (-1, 'L')):
            for j, u in enumerate([u for z, u in k if z == zn]): s.prazdne[f'delo_{jm}_{j + 1:02d}'] = (None, u)
        for zn in (1, -1): s.trup.kvadr('rimsa', (0, 13.4, zn * (Z - 1.0)), (62, .5, .9), barva=.9)
        s.prazdne['stihaci_prid'] = (None, np.array([X + 9., 27., 0])); s.prazdne['stihaci_zad'] = (None, np.array([-X - 9., 27., 0]))
        for sx in (1, -1):
            for sz in (1, -1): s.hlaska(sx * (X + 7.6), sz * (Z + 6.4), y1 + .2)
        # horní pevnůstka a hranolová věž s majákem
        ob2 = [(24, 15), (-20, 15), (-20, -15), (24, -15)]; H2 = s.zed(ob2, y1, 37.5, 1.2); s.deska(H2, 37.5); s.cimburi(H2, 37.5, 1.5, 1.2, 3.6, 1.3)
        for x, z in ((23, 14), (-19, 14), (-19, -14), (23, -14)): s.hlaska(x, z, 37.6, 1.4, 3.8)
        vez = [(-3 + 7.5 * math.cos(q), 7.5 * math.sin(q)) for q in np.arange(8) * math.pi / 4 + math.pi / 8]; H3 = s.zed(vez, 37.5, 51., .8); s.deska(H3, 51.); s.cimburi(H3, 51., 1.5, 1.0, 2.8, 1.1)
        n = 12 if D else 6; T.tocene('kamen', (-3, 51., 0), (0, 1, 0), [(0, 3.0), (3.4, 2.8)], n); T.tocene('sklo', (-3, 54.4, 0), (0, 1, 0), [(0, 2.1), (2.4, 2.1)], n, konce=False, ao=False); T.tocene('rimsa', (-3, 54.3, 0), (0, 1, 0), [(0, 3.2), (.35, 3.2)], n); T.tocene('tasky', (-3, 56.8, 0), (0, 1, 0), [(0, 2.9), (.9, 2.5), (2.0, 1.5), (2.9, .2)], n); T.tocene('zlato', (-3, 59.6, 0), (0, 1, 0), [(0, .3), (.5, .5), (1., .12), (2.2, .05)], 6)
        if D:
            for q in np.arange(6) * math.pi / 3: T.kvadr('kov', (-3 + 2.15 * math.cos(q), 55.6, 2.15 * math.sin(q)), (.22, 2.4, .22))
        # ubikace se sedlovými střechami na spodní plošině
        for x, z, l, w, h in ((33, 0, 9, 22, 4.6), (-32, 9, 14, 9, 4.2), (-32, -9, 14, 9, 4.2)):
            T.kvadr('omitka', (x, y1 + h / 2, z), (l, h, w), barva=.95, bez=('-y',)); po = l > w; a_, b_ = (l, w) if po else (w, l); R = lambda u, v, y: (x + u, y, z + v) if po else (x + v, y, z + u)
            for zn in (1, -1): s.plocha('tasky', [[R(u, zn * (b_ / 2 + .5), y1 + h - .1) for u in np.linspace(-a_ / 2 - .4, a_ / 2 + .4, 9 if D else 2)], [R(u, 0, y1 + h + b_ * .30) for u in np.linspace(-a_ / 2 - .4, a_ / 2 + .4, 9 if D else 2)]], np.array(R(0, zn, 1.5)) - R(0, 0, 0), .95, prkna=dict(rozptyl=.12, zaklad=.9, delka=(1, 2)))
            for u in (-1, 1): q = [R(u * a_ / 2, -b_ / 2, y1 + h), R(u * a_ / 2, b_ / 2, y1 + h), R(u * a_ / 2, 0, y1 + h + b_ * .29)]; f = [[0, 1, 2]]; g = np.cross(np.subtract(q[1], q[0]), np.subtract(q[2], q[0])); o = np.array(R(u, 0, 0)) - R(0, 0, 0); T.dej('omitka', q, f if np.dot(g, o) > 0 else [[0, 2, 1]], None, .9)
            if D:
                for u in np.linspace(-a_ / 2 + 1.6, a_ / 2 - 1.6, max(2, int(a_ / 3.6))):
                    for zn in (1, -1): c = R(u, zn * (b_ / 2 + .02), y1 + 2.4); T.kvadr('sklo', c, (1.0, 1.4, .12) if po else (.12, 1.4, 1.0), ao=False); c = R(u, zn * (b_ / 2 + .02), y1 + 1.55); T.kvadr('rimsa', c, (1.4, .25, .3) if po else (.3, .25, 1.4))
        # okna pevnůstky a věže, brána s rampou, děla na plošinách
        if D:
            for zn in (1, -1):
                for x in (-14, -7, 0, 7, 14, 20): T.kvadr('sklo', (x, 32.6, zn * 14.48), (.8, 1.7, .5), ao=False); T.kvadr('rimsa', (x, 33.7, zn * 14.5), (1.5, .35, .6)); T.kvadr('rimsa', (x, 31.6, zn * 14.55), (1.4, .3, .6))
            for q in np.arange(8) * math.pi / 4: d = np.array([math.cos(q), 0, math.sin(q)]); T.kvadr('sklo', np.array([-3, 45., 0]) + d * 6.62, (.35, 2.0, .8), (d, (0, 1, 0), np.cross(d, (0, 1, 0))), ao=False); T.kvadr('rimsa', np.array([-3, 46.3, 0]) + d * 6.6, (.6, .35, 1.5), (d, (0, 1, 0), np.cross(d, (0, 1, 0))))
        for sx in (1, -1):
            for x, z, u in ((X + 5, Z + 4, .8), (X + 5.5, Z - 6, .05), (X - 5, Z + 4, 1.5)):
                for sz in (1, -1):
                    d = np.array([sx * math.cos(u), 0, sz * math.sin(u)]); c = np.array([sx * x, y1 + 1.35, sz * z])
                    if D: T.tocene('kov', c + d * 1.9, -d, [(0, .26), (.1, .32), (.3, .24), (2.4, .36), (2.7, .2)], 8); T.kvadr('drevo', c - d * .4 - [0, .7, 0], (2.4, .7, 1.1), (d, (0, 1, 0), np.cross(d, (0, 1, 0))), .8, bez=('-y',))
                    else: T.trubka('kov', [c - d, c + d * 1.9], [.36, .26], 4, False)
        T.kvadr('drevo_tmave', (X - .9, 15.2, 0), (1.4, 7.4, 6.0), barva=.6); T.kvadr('rimsa', (X - .5, 19.4, 0), (1.6, 1.0, 8.4)); [T.kvadr('rimsa', (X - .5, 15., z), (1.6, 8.4, 1.1)) for z in (-3.6, 3.6)]
        q = np.array([[(X - 2., 11.4, z), (X + 12, 9.4, z), (X + 24, 4.2, z)] for z in (-3.2, 3.2)]); s.plocha('dlazba', q, (0, 1, 0), .8)
        for z in (-3.2, 3.2): s.plocha('kamen', [[(a, b, z) for a, b, _ in q[0]], [(a, b - 9, z) for a, b, _ in q[0]]], (0, 0, z), .7)
        # vlajkový stožár a vlajka
        a, b = np.array([12., 37.5, 0]), np.array([12., 60., 0]); T.trubka('drevo', [a, b], [.24, .12], 6 if D else 4); T.elipsoid('zlato', b, (.35, .35, .35), 6, 4); s.kotva('znak_zad', (-X - .2, 20., 0), 3.2)
        K = Dilna(False); s.uzly['vlajka'] = (None, a + (b - a) * .84 - [.1, 0, 0], K); U, V = np.meshgrid(np.linspace(0, 1, 13 if D else 7), np.linspace(0, 1, 7 if D else 4)); P = np.stack([-U * 10, (.5 - V) * 6.2 - .6 * U**2, .6 * np.sin(U * 7.5) * U**.8], -1); K.dej('latka', P.reshape(-1, 3), mriz_F(*U.shape), None, (.97 + .03 * np.cos(U * 7.5)).ravel(), np.stack([U, V], -1).reshape(-1, 2), ao=False)
        return s


# ---------- ozdoby stran ----------

class Ozdoby:
    """Příďové figury a záďové znaky tří stran v jednom malém souboru. Hra je pověsí na uzly `figura` a `znak_zad`.

    Figura: počátek ve špičce klounovce, +X dopředu. Znak: počátek uprostřed, dívá se dozadu (−X), poloměr asi 1 m."""
    dal = 2.5

    def __init__(s, p, detail): s.D = True; s.uzly, s.prazdne = {}, {}

    def dil(s, jm): d = Dilna(True); s.uzly[jm] = (None, np.zeros(3), d); return d

    def postav(s):
        Z = 'zlato'
        # Albion: okřídlená Viktorie v řízách, nakloněná vpřed
        T = s.dil('figura_albion'); o0 = np.array([23.3, 4.95, 0]); T_ = lambda q: [np.array(a, float) - o0 for a in q]
        telo = krivka(T_([(22.95, 4.15, 0), (23.35, 4.75, 0), (23.62, 5.35, 0), (23.80, 5.80, 0), (24.0, 6.22, 0), (24.12, 6.45, 0)]), 9); T.trubka(Z, telo, [.16, .26, .33, .33, .27, .21, .27, .25, .08], 9); hl = telo[-1] + [.06, .16, 0]
        T.elipsoid(Z, hl, (.15, .19, .14), 8, 5); T.elipsoid(Z, hl + [-.11, .02, 0], (.15, .18, .17), 7, 4); T.tocene(Z, hl + [-.02, .12, 0], (.1, 1, 0), [(0, .16), (.10, .19)], 8)
        for z in (1, -1):
            T.trubka(Z, krivka(T_([(23.98, 6.18, z * .22), (23.95, 5.82, z * .40), (24.18, 5.62, z * .26), (24.30, 5.78, z * .08)]), 6), [.09, .08, .07, .065, .06, .06], 5)
            for d, sk, v in ((1.45, .62, .17), (1.25, .34, .15), (1.0, .06, .13)): o = jedn(np.array([-math.cos(sk), math.sin(sk), z * .30])); T.elipsoid(Z, np.array([23.80, 6.02, z * .24]) - o0 + o * d * .5, (d * .56, v, .045), 6, 4, (o, jedn(np.cross(np.cross(o, (0, 1, 0)), o)), jedn(np.cross(o, (0, 1, 0)))))
        # Castilla: korunovaný lev ve skoku
        T = s.dil('figura_castilla'); telo = krivka([(-.45, -.7, 0), (-.15, -.1, 0), (.25, .45, 0), (.55, .95, 0), (.72, 1.3, 0)], 8); T.trubka(Z, telo, [.22, .34, .36, .33, .36, .40, .36, .24], 9); hl = np.array([.98, 1.5, 0])
        for i in range(11): a = i * 2 * math.pi / 11; T.elipsoid(Z, np.array([.76, 1.42 + .34 * math.sin(a), .34 * math.cos(a)]), (.20, .19, .17), 6, 4)       # hříva
        T.elipsoid(Z, hl, (.30, .27, .25), 8, 5); T.elipsoid(Z, hl + [.25, -.08, 0], (.18, .14, .15), 7, 4); T.elipsoid('trup_barva', hl + [.28, -.22, 0], (.13, .05, .10), 6, 3)
        for z in (1, -1):
            T.elipsoid(Z, hl + [-.05, .27, z * .19], (.07, .10, .06), 5, 3); T.elipsoid('sklo', hl + [.20, .09, z * .13], (.05, .05, .05), 5, 3)
            T.trubka(Z, krivka([(.45, .85, z * .26), (.85, .85, z * .36), (1.15, .98, z * .30), (1.32, .90, z * .28)], 6), [.17, .14, .11, .10, .13, .12], 6); T.trubka(Z, krivka([(.0, .05, z * .28), (.35, -.10, z * .42), (.45, -.45, z * .34), (.75, -.50, z * .32)], 6), [.20, .19, .13, .11, .13, .11], 6)
        T.trubka(Z, krivka([(-.4, -.5, .1), (-.9, .1, .3), (-.8, .7, .2), (-1.15, 1.1, .05)], 8), [.09, .07, .06, .06, .06, .08, .14, .06], 5); k = hl + [-.12, .25, 0]; T.tocene(Z, k, (-.15, 1, 0), [(0, .20), (.12, .23)], 9)
        for i in range(7): a = i * 2 * math.pi / 7; T.trubka(Z, [k + [.21 * math.cos(a) - .02, .10, .21 * math.sin(a)], k + [.27 * math.cos(a) - .05, .34, .27 * math.sin(a)]], [.07, .015], 4)
        # piráti: kostlivec s hákem, rohatá lebka
        T = s.dil('figura_pirat'); K = 'kost'; pat = krivka([(-.4, -.75, 0), (-.05, -.15, 0), (.25, .45, 0), (.5, 1.0, 0), (.62, 1.35, 0)], 9); T.trubka(K, pat, [.05, .09, .06, .09, .06, .09, .06, .09, .07], 6)
        for i, w in ((4, .22), (5, .27), (6, .30), (7, .27)):
            c = pat[i]
            for z in (1, -1): T.trubka(K, krivka([c, c + [-.02, .05, z * w], c + [.22, -.02, z * w * .95], c + [.33, -.06, z * .07]], 7), .042, 4)
        T.elipsoid(K, pat[2], (.13, .15, .26), 7, 4); s.lebka(T, np.array([.86, 1.64, 0]), 1.05, (1, 0, 0))
        for z in (1, -1):
            T.trubka(K, krivka([(.74, 1.88, z * .2), (.62, 2.15, z * .48), (.85, 2.45, z * .60), (1.15, 2.5, z * .52)], 8), np.linspace(.10, .015, 8), 6); T.trubka(K, [(.50, 1.22, z * .3), (.62, .80, z * .52), (1.10, .92, z * .34)], [.06, .05, .045], 5); T.trubka(K, [(-.05, -.12, z * .2), (.35, -.45, z * .30), (.05, -.95, z * .16)], [.07, .06, .04], 5)
        T.trubka('kov', krivka([(1.10, .92, .34), (1.35, 1.0, .30), (1.48, 1.2, .24), (1.32, 1.35, .22)], 7), np.linspace(.06, .02, 7), 5); T.trubka('drevo_tmave', [(-.7, -.95, 0), (-.1, -.25, 0)], [.22, .16], 6)
        for i in range(5): a = -.6 + i * .3; T.trubka('latka_tmava', krivka([(.42, .85, .12 * (i - 2)), (0, .55, .22 * (i - 2)), (-.6, .55 + .1 * math.sin(i * 2), .3 * (i - 2))], 5), np.linspace(.09, .02, 5), 3, False)
        # znaky: hvězda, koruna na štítě, lebka se zkříženými hnáty
        T = s.dil('znak_albion'); ko = lambda r, x, m, k=20, b=1.: T.dej(m, np.vstack([[[x, 0, 0]], [[x, r * math.sin(a), r * math.cos(a)] for a in np.arange(k) * 2 * math.pi / k]]), [[0, 1 + i, 1 + (i + 1) % k] for i in range(k)], np.tile([-1., 0, 0], (k + 1, 1)), b)
        T.trubka(Z, [(0, math.sin(a) * .95, math.cos(a) * .95) for a in np.linspace(0, 2 * math.pi, 25)], .10, 6, False); ko(.95, .0, 'trup_barva')
        V = [[-.24, 0, 0]] + [[-.06, (.80 if i % 2 == 0 else .30) * math.cos(i * math.pi / 8), (.80 if i % 2 == 0 else .30) * math.sin(i * math.pi / 8)] for i in range(16)]; s.jehlan(T, Z, V, 16)
        for i in range(-6, 7):                                                    # vavřín okolo
            if i: a = -math.pi / 2 + i * .22; c = np.array([0, 1.22 * math.sin(a), 1.22 * math.cos(a)]); tt = np.array([0, math.cos(a), -math.sin(a)]) * np.sign(i); o = jedn(tt + np.array([-.2, math.sin(a) * .5, math.cos(a) * .5])); T.elipsoid(Z, c, (.20, .08, .06), 6, 3, (o, jedn(np.cross(o, (1, 0, 0))), jedn(np.cross(o, np.cross(o, (1, 0, 0))))))
        T = s.dil('znak_castilla'); st = [(0, .62), (.55, .62), (.62, .1), (.48, -.42), (0, -.85), (-.48, -.42), (-.62, .1), (-.55, .62)]; s.jehlan(T, 'trup_barva', [[-.10, .0, 0]] + [[-.03, y, z] for z, y in st], 8); T.trubka(Z, [(-.02, y, z) for z, y in st + st[:1]], .085, 5, False)
        for zn in (1, -1): T.trubka(Z, [(-.12, -.5 * zn, -.33), (-.12, .42 * zn, .38)], .075, 5)                                             # ondřejský kříž
        T.tocene(Z, (-.05, .82, 0), (0, 1, 0), [(0, .46), (.14, .50)], 12)
        for i in range(9): a = math.pi * .5 + (i - 4) * math.pi / 9; d = np.array([-abs(math.cos(a - math.pi / 2)) * .5, 0, -math.cos(a) * .55]); T.trubka(Z, [d + [-.05, .92, 0], d * 1.12 + [-.05, 1.28 + .12 * (i % 2 == 0), 0]], [.08, .02], 4); T.elipsoid(Z, d * 1.12 + [-.05, 1.32 + .12 * (i % 2 == 0), 0], (.06, .06, .06), 5, 3)
        for zn in (1, -1):
            T.trubka(Z, krivka([(-.02, -.8, zn * .1), (-.04, -.75, zn * .75), (-.04, -.2, zn * 1.05), (-.04, .35, zn * .85), (-.04, .65, zn * 1.15)], 12), np.linspace(.13, .05, 12), 5)
            for y, z, q in ((-.45, 1.05, .17), (.1, 1.12, .15), (.72, 1.18, .13)): T.elipsoid(Z, (-.05, y, zn * z), (.08, q, q * .8), 6, 4)
        T = s.dil('znak_pirat')
        for zn in (1, -1):
            a, b = np.array([-.02, -.85, -zn * 1.0]), np.array([-.02, .35, zn * 1.0]); T.trubka('kost', [a, a + (b - a) * .15, a + (b - a) * .85, b], [.13, .085, .085, .13], 6)
            for q, e in ((a, -1), (b, 1)): n = np.array([0, b[2] - a[2], a[1] - b[1]]); n = jedn(n); [T.elipsoid('kost', q + n * .12 * k + jedn(b - a) * .06 * e, (.13, .13, .13), 6, 4) for k in (1, -1)]
        s.lebka(T, np.array([-.12, .18, 0]), 1.9, (-1, 0, 0)); return s

    def jehlan(s, T, m, V, n):
        V = np.array(V, float); F = [[0, 1 + i, 1 + (i + 1) % n] for i in range(n)]; P = np.vstack([V[f] for f in F]); G = np.arange(3 * n).reshape(-1, 3); g = np.cross(P[1::3] - P[::3], P[2::3] - P[::3]); G[g[:, 0] > 0] = G[g[:, 0] > 0][:, ::-1]; T.dej(m, P, G, None)

    def lebka(s, T, c, k, smer):
        o = jedn(np.array(smer, float)); b = np.array([0, 0, 1.]); u = np.array([0, 1., 0]); q = lambda x, y, z: c + (o * x + u * y + b * z) * k
        T.elipsoid('kost', q(-.02, .10, 0), np.array([.27, .26, .24]) * k, 10, 6); T.elipsoid('kost', q(.10, -.12, 0), np.array([.17, .14, .17]) * k, 8, 4); T.kvadr('kost', q(.14, -.25, 0), np.array([.18, .10, .22]) * k)
        for z in (.105, -.105): T.elipsoid('drevo_tmave', q(.20, .05, z), np.array([.07, .075, .07]) * k, 7, 4, barva=.12, ao=False)
        T.elipsoid('drevo_tmave', q(.255, -.06, 0), np.array([.03, .05, .03]) * k, 5, 3, barva=.12, ao=False)
        for z in (-.07, -.023, .023, .07): T.kvadr('drevo_tmave', q(.235, -.22, z), np.array([.012, .10, .012]) * k, barva=.2, ao=False)


# ---------- záznamy lodí ----------

def rahno(y, pul, spodek, lem, dme): return (y, pul, spodek, lem, dme)


Z_ = 'zlato'; D_ = 'drevo'
SALUPA = dict(
    cary=cary(10.6, -10.4, 2.1, 2.55, 3.4, plnost=.92, ostrost=1.12, klon=.7), sirka=6.3, x_max=.8, delka=(10.6, -10.4), ponor=2.1, prohyb=(.75, .55), zabradli=2.55, paluba=1.55, prkno=.45, tloustka=.16,
    pasy=[(.28, 'trup_barva'), (1.55, 'trup_pruh'), (2.34, 'trup_barva')], dela=[dict(n=4, x0=4.6, roztec=2.55, spodek=1.68, vrsek=2.22, sirka=.62, raze=.125, na_palube=True, poklop=False, hloubka=.17)],
    stupne=[(10.6, -5.6, 0, 0), (-5.6, -10.4, .35, .38)], listy=[(1.46, .10, .08, D_), (2.36, .11, .08, Z_)], okna=[(1.95, .55, 4)], pricky=(2, 2), koruna=.28, znak=(2.95, .34), narozi=False, kormidlo=1.7,
    prid=dict(typ='holy', k=.55, vylozeni=1.5, figura=.62, kotva=.55), lavice=2.12, lavice_vyl=.36, stozar=4.6, vlajka_m=.62, schudky=None,
    celen=dict(pata=(8.0, 2.9), cap=(13.6, 4.5), spicka=(18.4, 6.0), r=.21), k_jib=.62,
    stezne=[dict(x=2.0, kos=17.6, spicka=25.4, r=.30, vanty=4, roztec=.55, prosty=True, rahna=[])],
    kosatky=[(.96, 22.6, (.03, .72), (8.9, 7.1)), (.02, 17.0, (.04, .80), (4.6, 4.0))], vratiplachta=dict(rahno=(14.6, 7.2, 19.6), vyloz=(3.3, 12.6, 4.1)),
    vybava=[('rost', 5.6, 1.1, 1.0), ('kajuta', -4.2, 2.0, 1.7, .75), ('kormidlo_paka', -7.8), ('rost', -.6, 1.2, 1.1), ('lana', 7.4, 3.4, -2.6, -6.6), ('sudy', (.9, 1.0), (.9, -1.0)), ('zabrdlo', -6.0, -10.0, .5)], krabice=[(-4.2, 2.0, 1.7)],
    navic=[('vesla', 6, 6.2, 1.9, (2.9, 2.5), (8.6, .0), .065)], vesla_n=6)

SALUPA_PIRAT = dict(SALUPA, seminko=13,
    cary=cary(10.4, -10.2, 2.1, 3.0, 5.4, plnost=1.25, ostrost=.92, klon=.8), sirka=6.9, delka=(10.4, -10.2), prohyb=(1.35, 1.5), zabradli=3.0, paluba=1.95,
    pasy=[(.28, 'trup_barva'), (1.2, 'trup_pruh'), (1.65, 'trup_barva')], dela=[dict(n=3, x0=3.2, roztec=3.0, spodek=2.08, vrsek=2.68, sirka=.7, raze=.135, na_palube=True, uhel=80, hloubka=.17)],
    stupne=[(10.4, 6.6, .55, .55), (6.6, -4.2, 0, 0), (-4.2, -10.2, 1.25, 1.35)], listy=[(1.18, .12, .10, D_), (1.92, .12, .10, D_), (2.95, .12, .10, D_)], okna=[(3.6, .62, 3)], zad_lista='drevo', koruna=.5, znak=(4.75, .62), lucerny=[(0, .8)], narozi_y=(2.6, 5.6),
    prid=dict(typ='holy', k=.62, vylozeni=1.7, figura=.78, kotva=.6, zlato=False), lavice=2.5, stozar=0.5, vlajka_na=(0, .97), vlajka_m=.95,
    celen=dict(pata=(7.6, 3.9), cap=(13.0, 6.6), spicka=(17.2, 8.9), r=.22),
    stezne=[dict(x=1.2, kos=15.8, spicka=22.6, r=.36, vanty=5, roztec=.6, prosty=True, hnizdo=18.4, rahna=[(16.2, 7.6, 5.4, 7.2, 2.6)])], kosatky=[(.92, 18.4, (.04, .62), (8.3, 6.6)), (.02, 15.4, (.05, .82), (4.2, 5.0))], vratiplachta=dict(rahno=(10.8, 5.2, 13.6), vyloz=(5.0, 7.6, 5.6)),
    vybava=[('rost', 3.6, 1.2, 1.2), ('kormidlo_paka', -7.6), ('kabestan', -2.0), ('lana', 5.2, 2.6, -1.6, -6.6), ('sudy', (4.6, 1.5), (4.9, .8), (-3.2, 1.6), (-3.4, -1.4)), ('zabrdlo', -4.6, -9.8, .5)], krabice=[(-2.0, 1.2, 1.2)], navic=[('vesla', 6, 5.4, 1.9, (3.2, 2.9), (8.8, .0), .07)])

KURYR = dict(SALUPA, seminko=5,
    cary=cary(9.9, -9.4, 1.8, 1.95, 2.6, plnost=.74, ostrost=1.4, klon=.5), sirka=4.9, x_max=-.6, delka=(9.9, -9.4), ponor=1.8, prohyb=(.6, .35), zabradli=1.95, paluba=1.2, prkno=.4,
    pasy=[(.28, 'trup_barva'), (1.32, 'trup_pruh'), (1.55, 'trup_barva')], dela=[dict(n=1, x0=-2.2, roztec=1, spodek=1.36, vrsek=1.8, sirka=.5, raze=.09, na_palube=True, poklop=False, hloubka=.15)], stupne=[(9.9, -9.4, 0, 0)],
    listy=[(1.24, .09, .07, D_), (1.80, .10, .07, Z_)], okna=[(1.42, .36, 3)], koruna=.16, znak=(1.95, .24), kormidlo=1.3, lavice=1.6, lavice_vyl=.42, stozar=3.4, vlajka_m=.55,
    prid=dict(typ='holy', k=.42, vylozeni=1.2, figura=.45, kotva=.4), celen=dict(pata=(7.2, 2.1), cap=(14.2, 3.4), spicka=(20.6, 4.7), r=.18), k_jib=.62,
    stezne=[dict(x=2.6, kos=16.6, spicka=27.0, r=.26, vanty=4, roztec=.5, prosty=True, klon=.06, rahna=[(20.4, 4.0, 16.4, 6.0, 1.3)])], kosatky=[(.97, 24.6, (.03, .74), (10.6, 6.6)), (.35, 19.6, (.03, .74), (7.8, 4.6)), (-1, 16.0, (.05, .82), (4.6, 2.9))], vratiplachta=dict(rahno=(13.6, 7.0, 19.6), vyloz=(2.4, 13.4, 3.4)),
    vybava=[('rost', 5.0, 1.0, .9), ('kajuta', -4.6, 1.8, 1.4, .6), ('kormidlo_paka', -7.4), ('lana', 6.6, 1.0, -3.0, -6.6)], krabice=[(-4.6, 1.8, 1.4)], navic=[('vesla', 5, 5.0, 1.8, (2.3, 1.9), (7.6, .0), .06)], vesla_n=5)

BRIGA = dict(
    cary=cary(14.8, -14.6, 2.9, 3.5, 4.3, plnost=1., ostrost=1., klon=.9), sirka=8.4, x_max=1., delka=(14.8, -14.6), ponor=2.9, prohyb=(.75, .8), zabradli=3.5, paluba=2.3, prkno=.5, tloustka=.2,
    pasy=[(.28, 'trup_barva'), (2.20, 'trup_pruh'), (3.24, 'trup_barva')], dela=[dict(n=7, x0=9.0, roztec=2.85, spodek=2.42, vrsek=3.10, sirka=.82, raze=.15, na_palube=True, poklop=False, hloubka=.21)],
    stupne=[(14.8, 10.9, .5, .3), (10.9, -9.2, 0, 0), (-9.2, -14.6, .75, .5)], listy=[(2.10, .11, .09, D_), (3.26, .12, .09, Z_), (1.35, .10, .10, D_)], okna=[(2.85, .78, 5)], koruna=.38, znak=(4.12, .42), rozviliny=[(3.86, .09)], kormidlo=1.9, narozi_y=(2.3, 4.6),
    prid=dict(typ='galion', k=.72, figura=.85, kotva=.75), lavice=2.9, stozar=5.6, vlajka_m=.8, schudky=1.8,
    celen=dict(pata=(11.8, 3.9), cap=(19.6, 6.7), spicka=(25.8, 9.2), r=.30), k_jib=.75,
    stezne=[dict(x=6.6, kos=14.0, saling=23.4, spicka=33.6, r=.34, vanty=5, rahna=[(13.0, 8.7, 6.2, 8.0, 2.0), (22.2, 6.7, 13.5, 8.1, 2.0), (27.8, 4.5, 22.8, 6.1, 1.1)]), dict(x=-4.6, kos=15.2, saling=25.4, spicka=36.6, r=.37, vanty=5, rahna=[(14.1, 9.3, 7.4, 8.7, 2.1), (24.2, 7.2, 14.7, 8.7, 2.1), (30.3, 4.9, 24.8, 6.6, 1.1)])],
    kosatky=[(.97, 29.6, (.03, .68), (18.2, 9.6)), (.45, 25.0, (.03, .72), (14.4, 7.8)), (.02, 21.6, (.04, .74), (11.0, 6.2))], vratiplachta=dict(rahno=(12.2, 7.0, 15.6), vyloz=(5.0, 10.4, 5.8)),
    vybava=[('rost', 8.7, 1.3, 1.2), ('cluny', 5.0, -2.2, ((0., 6.0, 2.0, 'trup_pruh'),), 3.0), ('rost', -6.6, 1.3, 1.3), ('kabestan', 12.2), ('kolo', -9.9), ('svetlik', -12.4), ('zvon', 11.0), ('lana', 9.6, 3.6, .6, -2.6, -6.6, -10.4), ('sudy', (-2.9, 1.5), (-2.9, -1.5)), ('zabrdlo', -9.6, -14.2, .5), ('zabrdlo', 10.4, -8.8, .42)], krabice=[(8.7, 1.3, 1.2), (-6.6, 1.3, 1.3), (-12.4, 2.2, 1.5)])

KUPEC = dict(
    cary=cary(16.4, -17.0, 3.9, 5.0, 6.8, plnost=1.7, ostrost=.74, klon=1.1, zrcadlo=.95), sirka=11.2, x_max=1., delka=(16.4, -17.0), ponor=3.9, prohyb=(1.3, 1.5), zabradli=5.0, paluba=3.9, prkno=.62, prohyb_od=2.2,
    pasy=[(.28, 'trup_lem'), (1.25, 'trup_barva'), (3.55, 'trup_pruh'), (3.95, 'trup_barva')], dela=[dict(n=2, x0=5.6, roztec=9.6, spodek=2.5, vrsek=3.35, sirka=.95, raze=.16)],
    stupne=[(16.4, 11.0, 1.1, 1.1), (11.0, -9.4, 0, 0), (-9.4, -17.0, 1.7, 1.7)], listy=[(1.22, .16, .16, D_), (2.10, .14, .14, D_), (3.5, .14, .12, D_), (3.98, .14, .12, D_), (4.9, .12, .10, D_)], okna=[(4.45, .95, 4)], zad_lista='drevo', koruna=.55, znak=(6.7, .01), lucerny=[(0, 1.)], galerie=dict(x0=-13.6, vyklon=.5, okna=2), kormidlo=2.6, narozi_y=(3.2, 6.9),
    prid=dict(typ='holy', k=.85, vylozeni=1.25, figura=0, kotva=.95, zlato=False), lavice=4.35, stozar=5.8, vlajka_m=.85, schudky=1.6,
    celen=dict(pata=(12.6, 6.6), cap=(22.0, 11.2), spicka=(27.6, 14.0), r=.36), k_jib=.85,
    stezne=[dict(x=8.4, kos=15.6, saling=25.4, spicka=30.6, r=.39, vanty=5, rahna=[(14.6, 9.4, 8.2, 8.8, 2.7), (24.0, 7.3, 15.2, 8.8, 2.8)]), dict(x=-2.6, kos=17.0, saling=28.0, spicka=34.0, r=.43, vanty=6, rahna=[(16.0, 10.4, 8.6, 9.6, 2.9), (26.6, 8.0, 16.6, 9.7, 3.0)]), dict(x=-12.6, kos=15.4, spicka=21.0, r=.28, vanty=4, prosty=True, rahna=[])],
    kosatky=[(.95, 24.2, (.03, .70), (15.6, 11.2)), (.02, 18.0, (.05, .76), (11.8, 9.0))], vratiplachta=dict(rahno=(12.6, 4.9, 15.4), vyloz=(8.2, 6.0, 9.0)),
    vybava=[('naklad', 6.6, -.9, 2), ('naklad', -4.4, -8.4, 1), ('rost', 10.0, 1.2, 1.4), ('kolo', -10.6), ('svetlik', -14.6), ('kabestan', 13.0), ('lana', 10.2, -1.6, -3.4, -11.4), ('zabrdlo', -9.8, -16.6, .55), ('sudy', (7.8, 2.6), (7.6, 1.9), (7.7, -2.4))], krabice=[(-14.6, 2.2, 1.6)])

QLOD = dict(KUPEC, seminko=77, pasy=[(.28, 'trup_lem'), (1.25, 'trup_barva'), (2.42, 'trup_pruh'), (3.55, 'trup_barva')], dela=[dict(n=9, x0=10.4, roztec=2.62, spodek=2.52, vrsek=3.38, sirka=.95, raze=.17)],
    vybava=[('naklad', 6.6, 2.9, 1), ('cluny', 2.4, -.8, ((0., 6.4, 2.1, 'drevo'),), 3.2), ('karonady', 9.6, -4.6, -7.4), ('rost', -5.6, 1.4, 1.6), *KUPEC['vybava'][2:]], znak=(6.55, .5))

GALEONA = dict(
    cary=cary(18.0, -20.0, 4.4, 5.2, 12.2, plnost=1.3, ostrost=.84, klon=1.9, zrcadlo=.86), sirka=12.4, x_max=1.5, delka=(18.0, -20.0), ponor=4.4, prohyb=(1.5, 2.7), zabradli=5.2, paluba=4.1, prkno=.58, prohyb_od=3.0,
    pasy=[(.28, 'trup_lem'), (1.5, 'trup_barva'), (4.45, 'trup_lem'), (4.85, 'trup_barva')], dela=[dict(n=8, x0=10.6, roztec=3.05, spodek=2.75, vrsek=3.62, sirka=.95, raze=.18, ram=True)],
    stupne=[(18.0, 10.6, 2.5, 2.5), (10.6, -5.4, 0, 0), (-5.4, -12.4, 2.3, 2.3), (-12.4, -20.0, 4.6, 4.5)],
    listy=[(1.46, .22, .20, D_), (2.35, .18, .13, Z_), (4.05, .20, .16, Z_), (4.86, .16, .12, Z_), (6.3, .15, .12, Z_, -5.4, -20.0), (7.3, .16, .12, Z_, -5.4, -20.0), (8.5, .15, .12, Z_, -12.4, -20.0), (6.2, .15, .12, Z_, 18.0, 10.6), (7.2, .15, .12, Z_, 18.0, 10.6)], madlo='zlato',
    okna=[(6.6, 1.15, 5, .9), (8.9, 1.10, 5, .7), (10.9, .85, 4)], koruna=1.35, znak=(12.55, .95), rozviliny=[(12.05, .12)], lucerny=[(-2.2, 1.3), (0, 1.9), (2.2, 1.3)], galerie=dict(x0=-15.4, vyklon=.95, okna=3), kormidlo=3.4, narozi_y=(5.0, 12.2), nastavba='trup_barva', zabradli_mat='zlato',
    prid=dict(typ='zob', delka=7.6, k=.95, vylozeni=1.0, figura=1.3, figura_posun=(-.1, .3, 0), kotva=1.), lavice=4.7, stozar=6.6, vlajka_m=1.15, schudky=1.0,
    celen=dict(pata=(12.6, 9.4), cap=(24.0, 16.4), spicka=(29.6, 19.9), r=.42), k_jib=.8,
    stezne=[dict(x=11.6, kos=22.0, saling=31.6, spicka=39.6, r=.44, vanty=6, rahna=[(20.6, 9.8, 11.6, 9.2, 3.5), (30.0, 6.7, 21.4, 8.8, 3.0), (35.0, 4.2, 30.6, 5.8, 1.4)]), dict(x=-1.8, kos=23.4, saling=36.0, spicka=45.6, r=.52, vanty=7, rahna=[(22.0, 12.4, 10.0, 11.2, 4.4), (34.4, 8.4, 22.8, 11.2, 3.8), (40.2, 5.1, 35.0, 7.4, 1.7)]), dict(x=-13.0, kos=26.0, spicka=33.0, r=.34, vanty=5, prosty=True, rahna=[], latina=dict(spodek=(-6.6, 13.4), spicka=(-22.0, 34.4), cip=(-22.4, 15.4)))],
    kosatky=[(.90, 27.6, (.04, .66), (19.6, 18.0))],
    vybava=[('cluny', 7.4, .2, ((0., 6.6, 2.3, 'drevo'),), 3.4), ('rost', -3.8, 1.5, 1.8), ('rost', 9.2, 1.2, 1.6), ('kabestan', -7.2), ('kolo', -9.6), ('svetlik', -16.2), ('zvon', 13.0), ('karonady', 13.6, -8.4, -14.6), ('lana', 9.0, 4.0, -.6, -4.4, -10.8), ('sudy', (8.6, 2.6), (8.6, 3.3), (-4.6, 2.8)), ('zabrdlo', -5.8, -12.0, .55), ('zabrdlo', -12.8, -19.4, .6), ('zabrdlo', 17.0, 11.0, .55)], krabice=[(-16.2, 2.4, 1.8), (-3.8, 1.5, 1.8)])

_tri = lambda x0, r, ys, sir=1.02, **k: [dict(n=n, x0=x0 - o, roztec=r, spodek=a, vrsek=b, sirka=sir, raze=q, **k) for (a, b, n, o, q) in ys]
RADOVA = dict(
    ram_bez=('+x', '-x'),
    cary=cary(27.0, -27.6, 5.2, 9.7, 14.4, plnost=1.25, ostrost=.86, klon=1.35, zrcadlo=.95), sirka=16.0, x_max=2., delka=(27.0, -27.6), ponor=5.2, prohyb=(1.1, 1.9), zabradli=9.7, paluba=8.5, prkno=.75, prohyb_od=2.4,
    pasy=[(.28, 'trup_lem'), (2.0, 'trup_barva'), (3.42, 'trup_lem'), (4.60, 'trup_barva'), (5.92, 'trup_lem'), (7.0, 'trup_barva'), (8.24, 'trup_lem'), (8.7, 'trup_barva')], dela=_tri(20.4, 3.9, [(2.18, 3.20, 11, 0, .21), (4.76, 5.72, 10, 1.95, .19), (7.14, 8.06, 9, 3.6, .17)], ram=False, poklop_mat='trup_lem'),
    stupne=[(27.0, 18.6, 1.4, 1.3), (18.6, -6.4, 0, 0), (-6.4, -18.0, 2.0, 1.9), (-18.0, -27.6, 3.9, 3.7)],
    listy=[(1.95, .18, .13, Z_), (3.44, .16, .11, Z_), (4.55, .16, .11, Z_), (5.94, .16, .11, Z_), (6.95, .16, .11, Z_), (8.26, .16, .11, Z_), (9.6, .16, .11, Z_), (10.9, .16, .11, Z_, -6.4, -27.6), (12.7, .16, .11, Z_, -18.0, -27.6)],
    okna=[(6.9, 1.2, 7), (9.3, 1.25, 7, 1.0), (11.8, 1.2, 6, .8)], koruna=1.5, znak=(14.75, 1.05), rozviliny=[(13.65, .16)], lucerny=[(-3.2, 1.5), (0, 2.2), (3.2, 1.5)], galerie=dict(x0=-22.6, vyklon=1.0, okna=3), kormidlo=4.6, narozi_y=(6.2, 15.2),
    prid=dict(typ='galion', k=1.32, figura=1.75, kotva=1.25), lavice=8.35, stozar=8.4, vlajka_m=1.35, schudky=4.2,
    celen=dict(pata=(21.6, 10.6), cap=(34.6, 16.6), spicka=(44.0, 21.0), r=.54), k_jib=1.25,
    stezne=[dict(x=16.4, kos=25.4, saling=38.6, spicka=52.6, r=.54, vanty=7, rahna=[(23.8, 13.6, 13.0, 12.6, 3.2), (37.0, 10.4, 24.8, 12.7, 3.3), (44.4, 6.8, 38.0, 9.4, 1.8)]), dict(x=-3.6, kos=27.4, saling=42.2, spicka=57.6, r=.60, vanty=8, rahna=[(25.8, 15.0, 13.4, 13.8, 3.5), (40.4, 11.4, 26.8, 14.0, 3.6), (48.6, 7.6, 41.6, 10.4, 1.9)]), dict(x=-16.6, kos=25.0, saling=35.8, spicka=47.4, r=.44, vanty=6, rahna=[(23.6, 9.8, None, None, 0), (34.2, 7.8, 24.4, 9.2, 2.4), (40.4, 5.2, 35.2, 7.2, 1.3)])],
    kosatky=[(.97, 47.0, (.03, .64), (30.0, 20.4)), (.50, 40.4, (.03, .68), (25.6, 17.6)), (.02, 35.6, (.04, .70), (21.6, 15.2))], vratiplachta=dict(rahno=(21.6, 7.4, 26.0), vyloz=(14.6, 8.6, 15.6)),
    vybava=[('cluny', 11.6, 1.6, ((-1.7, 8.6, 2.5, 'trup_pruh'), (1.7, 8.0, 2.3, 'drevo')), 8.0), ('rost', -.8, 1.8, 2.2), ('rost', 14.2, 1.6, 2.0), ('kabestan', -8.8), ('kolo', -13.0), ('svetlik', -22.6), ('zvon', 19.6), ('lana', 13.6, 8.0, 2.0, -5.4, -10.8, -15.6, -21.0), ('zabrdlo', 18.2, -6.0, .6), ('zabrdlo', -18.4, -27.0, .6)], krabice=[(-22.6, 2.6, 2.), (14.2, 1.6, 2.), (-9, 1.8, 1.8)])

RADOVA_ALBION = dict(
    ram_bez=('+x', '-x'),
    cary=cary(25.6, -26.0, 5.0, 7.6, 10.8, plnost=1.15, ostrost=.92, klon=1.1, zrcadlo=.95), sirka=14.8, x_max=2., delka=(25.6, -26.0), ponor=5.0, prohyb=(.9, 1.1), zabradli=7.6, paluba=6.5, prkno=.72, prohyb_od=2.4,
    pasy=[(.28, 'trup_barva'), (2.0, 'trup_pruh'), (3.50, 'trup_barva'), (4.62, 'trup_pruh'), (5.98, 'trup_barva')], dela=_tri(20.2, 2.98, [(2.20, 3.22, 14, 0, .21), (4.80, 5.74, 14, 1.0, .18)], .98),
    stupne=[(25.6, 17.2, 1.1, .7), (17.2, -7.6, 0, 0), (-7.6, -19.0, 1.5, 1.2), (-19.0, -26.0, 3.1, 2.5)],
    listy=[(1.90, .13, .11, D_), (3.52, .13, .10, Z_), (4.54, .13, .11, D_), (6.0, .13, .10, Z_), (7.5, .14, .11, D_), (8.6, .13, .10, Z_, -7.6, -26.0)],
    okna=[(5.6, 1.2, 7), (8.05, 1.2, 7, .9)], koruna=.95, znak=(10.6, .85), rozviliny=[(9.85, .13)], lucerny=[(-2.4, 1.3), (0, 1.6), (2.4, 1.3)], galerie=dict(x0=-21.4, vyklon=.85, okna=3), kormidlo=3.8, narozi_y=(4.8, 11.0),
    prid=dict(typ='galion', k=1.2, figura=1.45, kotva=1.15), lavice=6.45, stozar=8.4, vlajka_m=1.3, schudky=4.0,
    celen=dict(pata=(20.8, 8.2), cap=(33.4, 13.2), spicka=(43.6, 17.4), r=.50), k_jib=1.2,
    stezne=[dict(x=15.2, kos=23.0, saling=37.0, spicka=52.4, r=.50, vanty=7, rahna=[(21.6, 13.4, 10.6, 12.4, 2.9), (35.4, 10.2, 22.4, 12.5, 3.0), (43.4, 6.8, 36.2, 9.4, 1.7)]), dict(x=-3.8, kos=25.0, saling=40.4, spicka=57.0, r=.56, vanty=8, rahna=[(23.5, 14.7, 11.0, 13.4, 3.1), (38.8, 11.2, 24.4, 13.7, 3.2), (47.4, 7.5, 39.6, 10.3, 1.8)]), dict(x=-16.6, kos=21.4, saling=33.4, spicka=46.4, r=.41, vanty=6, rahna=[(20.0, 9.8, None, None, 0), (32.0, 7.8, 20.8, 9.2, 2.3), (39.0, 5.3, 32.8, 7.2, 1.25)])],
    kosatky=[(.97, 46.6, (.03, .65), (29.6, 16.8)), (.50, 39.4, (.03, .69), (25.0, 14.2)), (.02, 34.6, (.04, .71), (20.8, 12.0))], vratiplachta=dict(rahno=(18.4, 7.4, 22.6), vyloz=(10.6, 9.2, 11.6)),
    vybava=[('cluny', 10.6, 1.2, ((-1.7, 8.4, 2.4, 'trup_pruh'), (1.7, 7.6, 2.2, 'drevo')), 7.6), ('rost', -.9, 1.8, 2.0), ('rost', 13.0, 1.6, 1.8), ('kabestan', -9.6), ('kolo', -13.4), ('svetlik', -22.0), ('zvon', 18.0), ('lana', 12.4, 7.4, 1.8, -5.4, -11.4, -15.2, -20.6), ('zabrdlo', 16.8, -7.2, .6), ('zabrdlo', -8.0, -18.6, .5), ('zabrdlo', -19.4, -25.4, .6)], krabice=[(-22.0, 2.6, 2.), (13.0, 1.6, 1.8), (-9.6, 1.8, 1.8)])

CORONA = dict(RADOVA, seminko=3, uspora=1, delka_prken=(5, 9),
    cary=cary(30.4, -31.4, 5.8, 12.0, 19.6, plnost=1.3, ostrost=.82, klon=1.55, zrcadlo=.97), sirka=18.4, delka=(30.4, -31.4), ponor=5.8, prohyb=(1.6, 2.9), zabradli=12.0, paluba=10.8, prkno=1.1,
    pasy=[(.28, 'trup_lem'), (2.0, 'trup_pruh'), (3.40, 'trup_lem'), (4.50, 'trup_pruh'), (5.80, 'trup_lem'), (6.90, 'trup_pruh'), (8.12, 'trup_lem'), (9.18, 'trup_pruh'), (10.42, 'trup_lem'), (11.5, 'trup_barva')],
    dela=_tri(22.8, 4.4, [(2.16, 3.20, 10, 0, .22), (4.64, 5.62, 9, 2.2, .20), (7.02, 7.96, 8, 4.1, .18), (9.32, 10.24, 7, 6.3, .17)], ram=False, poklop_mat='trup_lem'),
    stupne=[(30.4, 20.6, 2.2, 2.2), (20.6, -6.8, 0, 0), (-6.8, -19.6, 2.4, 2.4), (-19.6, -31.4, 5.0, 5.0)],
    listy=[(1.95, .20, .14, Z_), (3.42, .17, .11, Z_), (5.82, .17, .11, Z_), (8.14, .17, .11, Z_), (10.44, .17, .11, Z_), (11.9, .20, .15, Z_), (13.4, .17, .12, Z_, -6.8, -31.4), (15.2, .17, .12, Z_, -19.6, -31.4), (16.3, .17, .12, Z_, -19.6, -31.4), (13.2, .17, .12, Z_, 30.4, 20.6)], madlo='zlato',
    okna=[(7.0, 1.2, 7), (9.6, 1.3, 7, 1.2), (12.4, 1.3, 7, 1.2), (15.2, 1.3, 6, 1.0)], pricky=(2, 2), koruna=1.6, znak=(18.35, 1.35), rozviliny=[(17.25, .2)], lucerny=[(-4.9, 1.9), (4.9, 1.9), (-3.0, 1.5), (3.0, 1.5)], galerie=dict(x0=-25.6, vyklon=1.25, okna=3), kormidlo=5.0, narozi_y=(6.4, 19.8),
    prid=dict(typ='galion', k=1.55, figura=2.3, kotva=1.4), lavice=10.5, stozar=0.6, vlajka_m=1.7, vlajka_na=(1, .97), schudky=4.6,
    celen=dict(pata=(24.4, 14.0), cap=(38.6, 21.4), spicka=(49.0, 26.8), r=.62), k_jib=1.4,
    stezne=[dict(x=18.4, kos=30.0, saling=45.0, spicka=67.4, r=.62, vanty=7, rahna=[(28.2, 15.2, 16.4, 14.0, 3.6), (43.2, 11.8, 29.4, 14.2, 3.7), (51.6, 8.4, 44.4, 11.0, 2.1), (57.6, 5.6, 52.2, 7.8, 1.3)]), dict(x=-3.6, kos=32.4, saling=49.0, spicka=73.6, r=.70, vanty=8, rahna=[(30.4, 16.8, 16.4, 15.4, 4.0), (47.0, 13.0, 31.6, 15.7, 4.1), (56.4, 9.2, 48.4, 12.1, 2.3), (63.0, 6.1, 57.0, 8.5, 1.4)]), dict(x=-18.2, kos=30.4, saling=42.4, spicka=56.0, r=.52, vanty=6, rahna=[(28.6, 11.0, None, None, 0), (40.6, 8.8, 29.6, 10.4, 2.7), (47.8, 6.0, 41.8, 8.2, 1.5)])],
    kosatky=[(.97, 56.0, (.03, .62), (33.4, 26.0)), (.50, 47.0, (.03, .67), (28.6, 22.4)), (.02, 41.4, (.04, .70), (24.0, 19.6))], vratiplachta=dict(rahno=(26.6, 8.6, 31.4), vyloz=(18.4, 10.0, 19.6)),
    vybava=[('cluny', 13.4, 2.4, ((-1.9, 9.4, 2.7, 'trup_pruh'), (1.9, 8.6, 2.5, 'drevo')), 8.8), ('rost', -.8, 2.0, 2.4), ('kabestan', -9.2), ('kolo', -14.0), ('svetlik', -25.6), ('zvon', 22.0), ('zabrdlo', 20.2, -6.4, .6)], krabice=[(-25.6, 2.8, 2.2), (-9.2, 1.8, 1.8)], navic=[('cela',)])

GALERA = dict(
    cary=cary(20.6, -19.6, 1.7, 2.0, 3.6, plnost=1.05, ostrost=.80, klon=.4, zrcadlo=.7), sirka=6.4, x_max=-1., delka=(20.6, -19.6), ponor=1.7, prohyb=(.7, 1.1), zabradli=2.0, paluba=1.35, prkno=.45, tloustka=.16, prohyb_od=.9,
    pasy=[(.28, 'trup_lem'), (.75, 'trup_barva'), (1.55, 'trup_pruh')], dela=[dict(n=3, x0=16.0, roztec=2.0, spodek=1.10, vrsek=1.72, sirka=.72, raze=.15, na_palube=False, poklop=False, hloubka=.17)],
    stupne=[(20.6, -13.2, 0, 0), (-13.2, -19.6, .8, .9)], listy=[(.72, .12, .10, Z_), (1.52, .11, .08, Z_)], okna=[], koruna=.9, znak=(3.35, .55), lucerny=[(-.9, 1.), (0, 1.35), (.9, 1.)], narozi_y=(1.6, 3.9), kormidlo=1.8,
    prid=dict(typ='holy', k=.3, vylozeni=1.2, figura=0, kotva=0), lavice=1.75, lavice_vyl=.3, stozar=4.4, vlajka_m=.95,
    stezne=[dict(x=9.0, kos=12.4, spicka=14.0, r=.32, vanty=4, roztec=.6, prosty=True, klon=-.06, rahna=[], latina=dict(spodek=(17.6, 5.0), spicka=(-1.6, 23.8), cip=(-1.4, 5.4))), dict(x=-3.4, kos=15.6, spicka=17.4, r=.37, vanty=5, roztec=.6, prosty=True, rahna=[], latina=dict(spodek=(6.4, 5.4), spicka=(-15.0, 28.6), cip=(-14.4, 6.0)))],
    vybava=[('lavicky', 10.0, -11.6, 17), ('rambada', 18.6, 12.2, 1.9), ('stan', -12.8, -19.8, 3.1, 2.5), ('sudy', (11.6, .9), (11.6, -.9))],
    navic=[('vyloznik', 11.6, -12.8, 4.3, 1.75), ('ostruha', 7.4, 1.6), ('vesla', 18, 10.6, 1.28, (4.35, 2.15), (11.6, -.25), .085)], vesla_n=18)

LODE = {
    'fregata': FREGATA, 'salupa': SALUPA, 'salupa-pirat': SALUPA_PIRAT, 'kuryr': KURYR, 'briga': BRIGA, 'kupec': KUPEC, 'qlod': QLOD, 'galeona': GALEONA,
    'radova': RADOVA, 'radova-albion': RADOVA_ALBION, 'corona': CORONA, 'galera': GALERA,
    # Castilla: o dělo na bok víc, vyšší záď
    'fregata-castilla': dict(FREGATA, dela=dict(FREGATA['dela'], n=14, x0=15.5, roztec=2.41, sirka=.96), schody=[(-6.6, .62), (-13.0, 1.55)]),
    'pevnost': dict(stavba='Pevnost', dela=[dict(n=10)]), 'ozdoby': dict(stavba='Ozdoby', dela=[]),
}
for _j, _p in LODE.items(): _p.setdefault('stavba', 'Lod' if _j.startswith('fregata') else 'Plavidlo')


# ---------- zastínění ----------

def zastin(lod, paprsku):
    """Pro každý vrchol spočítá zakrytí polokoule a ztmaví jím barvu (bez lan a plachet)."""
    V, F, z = [], [], 0
    for jm, (rod, pos, d) in lod.uzly.items():
        if not d.ao: continue
        p = pos + (lod.uzly[rod][1] if rod else 0)
        if rod and lod.uzly[rod][0]: p = p + lod.uzly[lod.uzly[rod][0]][1]
        for q in d.dily:
            if q['mat'] in ('lano',): continue
            V.append(q['V'] + p); F.append(q['F'] + z); z += len(q['V'])
    V, F = np.vstack(V), np.vstack(F); strom = BVHTree.FromPolygons(V.tolist(), F.tolist(), all_triangles=True)
    zl = math.pi * (3 - 5**.5); smery = []
    for i in range(paprsku): t = (i + .5) / paprsku; r = math.sqrt(t); smery.append((r * math.cos(i * zl), r * math.sin(i * zl), math.sqrt(1 - t)))
    smery = np.array(smery); dal = getattr(lod, 'dal', 7.); pamet = {}
    for jm, (rod, pos, d) in lod.uzly.items():
        p = pos + (lod.uzly[rod][1] if rod else 0)
        if rod and lod.uzly[rod][0]: p = p + lod.uzly[lod.uzly[rod][0]][1]
        for q in d.dily:
            if not q['ao'] or not len(q['F']): continue
            Vv, N, Ff = q['V'], q['N'], q['F']; st = Vv[Ff].mean(1); s, k = np.zeros_like(Vv), np.zeros(len(Vv))
            for i in range(3): np.add.at(s, Ff[:, i], st); np.add.at(k, Ff[:, i], 1)
            s = np.where(k[:, None] > 0, s / np.maximum(k, 1)[:, None], Vv); B = Vv + np.clip((s - Vv) * .15, -.15, .15) + N * .03 + p; A = np.ones(len(Vv))
            for i in range(len(Vv)):
                kl = (*np.round(B[i], 2), *np.round(N[i], 1))
                if kl not in pamet:
                    n = N[i]; a = np.array([0, 1., 0]) if abs(n[1]) < .9 else np.array([1., 0, 0]); u = jedn(np.cross(a, n)); w = np.cross(n, u); zak = 0.; o = Vector(B[i])
                    for sm in smery @ np.stack([u, w, n]):
                        h = strom.ray_cast(o, Vector(sm), dal)
                        if h[3] is not None: zak += 1 - .75 * h[3] / dal
                    pamet[kl] = 1 - zak / paprsku
                A[i] = pamet[kl]
            q['C'] = q['C'] * np.clip(.16 + .90 * A, 0, 1)[:, None] ** np.array([1.0, 1.03, 1.06])    # stíny mírně do tepla


# ---------- zápis .glb ----------

# v LOD se tyhle materiály přebarví barvou vrcholů a spojí s dřevem, ušetří to vykreslovací volání
SLOUCIT = {'drevo_tmave': (.20, .16, .12), 'kov': (.035, .045, .075)}


def zapis(lod, cesta, jmeno):
    """Vlastní zápis glTF 2.0: pozice float32, barvy uint8, morf `naduti`.

    Normály jsou v int8 (KHR_mesh_quantization, three.js umí sám), jen plachty s morfem mají float32."""
    uspora = not isinstance(lod, Lod) or isinstance(lod, Plavidlo)               # normály plachet v int8 i s morfem
    if not lod.D:
        for _, _, d in lod.uzly.values():
            for q in d.dily:
                if q['mat'] in SLOUCIT: q['C'] = q['C'] * SLOUCIT[q['mat']]; q['mat'] = 'drevo'
    G = dict(asset=dict(version='2.0', generator='tools/blender/lode.py'), scene=0, scenes=[dict(name=jmeno, nodes=[])], nodes=[], meshes=[], accessors=[], bufferViews=[], buffers=[], materials=[])
    G['extensionsUsed'] = G['extensionsRequired'] = ['KHR_mesh_quantization']
    kusy = {'f': bytearray(), 'c': bytearray(), 'i': bytearray(), 'n': bytearray()}; mats = {}
    def acc(sk, A, typ, ct, mm=False):
        b = kusy[sk]; a = dict(bufferView='fcin'.index(sk), byteOffset=len(b), componentType=ct, count=len(A), type=typ)
        if ct in (5120, 5121): a['normalized'] = True
        if mm: a['min'], a['max'] = [float(str(x)) for x in A.min(0)], [float(str(x)) for x in A.max(0)]
        if sk == 'n': A = np.hstack([A, np.zeros((len(A), 1), 'i1')])         # doplnění na 4 bajty
        b += A.tobytes(); b += b'\0' * (-len(b) % 4); G['accessors'].append(a); return len(G['accessors']) - 1
    def mat(m):
        if m not in mats:
            h, dr, ko, sv, ob = MATERIALY[m]; q = dict(name=m, pbrMetallicRoughness=dict(baseColorFactor=[round(x, 4) for x in lin(h)] + [1], roughnessFactor=dr, metallicFactor=ko))
            if sv: q['emissiveFactor'] = [round(x * sv[1], 4) for x in lin(sv[0])]
            if ob: q['doubleSided'] = True
            mats[m] = len(G['materials']); G['materials'].append(q)
        return mats[m]
    idx = {}
    for jm, (rod, pos, d) in lod.uzly.items():
        u = dict(name=jm); u.update(translation=[round(float(x), 4) for x in pos] if np.any(np.abs(pos) > 1e-6) else [0., 0., 0.]); prims, morf = [], any(q['V1'] is not None for q in d.dily)
        for m in dict.fromkeys(q['mat'] for q in d.dily):
            dl = [q for q in d.dily if q['mat'] == m and len(q['F'])]
            if not dl: continue
            z = 0; Fv = []
            for q in dl: Fv.append(q['F'] + z); z += len(q['V'])
            V, N, F = np.vstack([q['V'] for q in dl]), np.vstack([q['N'] for q in dl]), np.vstack(Fv); C = np.clip(np.vstack([q['C'] for q in dl]), 0, 1)
            uv = np.vstack([q['uv'] if q['uv'] is not None else np.full((len(q['V']), 2), .999) for q in dl]) if any(q['uv'] is not None for q in dl) else None
            sl = [np.round(V, 4), np.round(N, 3), np.round(C * 255)] + ([np.round(uv, 5)] if uv is not None else [])
            if morf: sl += [np.round(np.vstack([(q['V1'] if q['V1'] is not None else q['V']) - q['V'] for q in dl]), 4), np.round(np.vstack([(q['N1'] if q['N1'] is not None else q['N']) - q['N'] for q in dl]), 3)]
            W, inv = np.unique(np.hstack(sl), axis=0, return_inverse=True); inv = inv.ravel()
            # pořadí podle prvního použití kvůli mezipaměti vrcholů
            F = inv[F]; por = np.unique(F.ravel(), return_index=True); por = por[0][np.argsort(por[1])]; nov = np.zeros(len(W), int); nov[por] = np.arange(len(por)); W, F = W[por], nov[F]
            assert len(W) < 65535, (jm, m, len(W))
            at = dict(POSITION=acc('f', W[:, :3].astype('<f4'), 'VEC3', 5126, True), NORMAL=acc('n', np.round(jedn(W[:, 3:6]) * 127).astype('i1'), 'VEC3', 5120) if not morf or uspora else acc('f', jedn(W[:, 3:6]).astype('<f4'), 'VEC3', 5126), COLOR_0=acc('c', np.hstack([W[:, 6:9], np.full((len(W), 1), 255)]).astype('u1'), 'VEC4', 5121)); k = 9
            if uv is not None: at['TEXCOORD_0'] = acc('f', W[:, 9:11].astype('<f4'), 'VEC2', 5126); k = 11
            pr = dict(attributes=at, indices=acc('i', F.ravel().astype('<u2'), 'SCALAR', 5123), material=mat(m))
            if morf: pr['targets'] = [dict(POSITION=acc('f', W[:, k:k + 3].astype('<f4'), 'VEC3', 5126, True), NORMAL=acc('n', np.round(np.clip(W[:, k + 3:k + 6], -1, 1) * 127).astype('i1'), 'VEC3', 5120) if uspora else acc('f', W[:, k + 3:k + 6].astype('<f4'), 'VEC3', 5126))]
            prims.append(pr)
        if prims:
            me = dict(name=jm, primitives=prims)
            if morf: me.update(weights=[0.], extras=dict(targetNames=['naduti']))
            u['mesh'] = len(G['meshes']); G['meshes'].append(me)
        idx[jm] = len(G['nodes']); G['nodes'].append(u)
        (G['scenes'][0]['nodes'] if rod is None else G['nodes'][idx[rod]].setdefault('children', [])).append(idx[jm])
    for jm, (rod, pos, *mer) in sorted(lod.prazdne.items()):
        G['scenes'][0]['nodes'].append(len(G['nodes'])); G['nodes'].append(dict(name=jm, translation=[round(float(x), 3) for x in pos], **(dict(scale=[round(float(mer[0]), 3)] * 3) if mer and mer[0] != 1 else {})))
    data = b''
    for k, t in (('f', 34962), ('c', 34962), ('i', 34963), ('n', 34962)):
        if not kusy[k]: continue
        G['bufferViews'].append(dict(buffer=0, byteOffset=len(data), byteLength=len(kusy[k]), target=t, **(dict(byteStride=4) if k == 'n' else {}))); data += bytes(kusy[k])
    G['buffers'].append(dict(byteLength=len(data))); js = json.dumps(G, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
    os.makedirs(os.path.dirname(cesta), exist_ok=True)
    with open(cesta, 'wb') as f: f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(data)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(data), 0x004E4942) + data)


# ---------- kontrola hotového souboru ----------

def kontrola(cesta, max_kb, max_prim, zaznam=None):
    b = open(cesta, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; G = json.loads(b[20:20 + n]); bin_ = b[28 + n:]; chyby = []
    def cti(i):
        a = G['accessors'][i]; dt = {5126: '<f4', 5121: 'u1', 5120: 'i1', 5123: '<u2'}[a['componentType']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        bv = G['bufferViews'][a['bufferView']]; sk = bv.get('byteStride', 0) or k * np.dtype(dt).itemsize; kr = sk // np.dtype(dt).itemsize
        A = np.frombuffer(bin_, dt, a['count'] * kr, bv['byteOffset'] + a['byteOffset']).reshape(-1, kr)[:, :k]; return A / 127. if dt == 'i1' else A
    U = {u['name']: u for u in G['nodes']}; rod = {G['nodes'][c]['name']: u['name'] for u in G['nodes'] for c in u.get('children', [])}
    def svet(j): t = np.array(U[j].get('translation', [0, 0, 0])); return t + (svet(rod[j]) if j in rod else 0)
    def ok(p, t): chyby.append(t) if not p else None
    pr = tr = vr = 0; print(f'== {os.path.basename(cesta)}: {len(b) / 1024:.0f} kB')
    for u in G['nodes']:
        if 'mesh' not in u: continue
        M = G['meshes'][u['mesh']]; V = np.vstack([cti(p['attributes']['POSITION']) for p in M['primitives']]) + svet(u['name']); t = [G['accessors'][p['indices']]['count'] // 3 for p in M['primitives']]
        pr += len(t); tr += sum(t); vr += len(V); mt = [G['materials'][p['material']]['name'] for p in M['primitives']]
        print(f"  {rod.get(u['name'], '-'):>20} > {u['name']:<27}{sum(t):6d} tr  {dict(zip(mt, t))}  x {V[:, 0].min():.1f}..{V[:, 0].max():.1f} y {V[:, 1].min():.1f}..{V[:, 1].max():.1f} z {V[:, 2].min():.1f}..{V[:, 2].max():.1f}" + (f"  morf {M['extras']['targetNames']}" if 'extras' in M else ''))
        for p in M['primitives']:
            ok('COLOR_0' in p['attributes'], f"{u['name']}: chybí COLOR_0"); Vp, Np, Fp = cti(p['attributes']['POSITION']), cti(p['attributes']['NORMAL']), cti(p['indices']).reshape(-1, 3)
            g = np.cross(Vp[Fp[:, 1]] - Vp[Fp[:, 0]], Vp[Fp[:, 2]] - Vp[Fp[:, 0]]); sp = np.sum(g * Np[Fp].sum(1), 1) < 0
            ok(np.isfinite(Vp).all() and np.isfinite(Np).all(), f"{u['name']}: NaN"); ok(sp.mean() < .01, f"{u['name']}/{G['materials'][p['material']]['name']}: {sp.sum()} ploch proti normále")
        if u['name'].startswith('plachty') or u['name'] in ('kosatky', 'vratiplachta'):
            ok(M.get('extras', {}).get('targetNames') == ['naduti'] and all(len(p.get('targets', [])) == 1 for p in M['primitives']), f"{u['name']}: morf"); ok(len(M['primitives']) == 1 and 'TEXCOORD_0' in M['primitives'][0]['attributes'], f"{u['name']}: 1 materiál a UV")
            d = cti(M['primitives'][0]['targets'][0]['POSITION']); os_ = 0 if u['name'].startswith('plachty') else 2; ok(d[:, os_].max() > .5 and d[:, os_].min() > -.05, f"{u['name']}: směr nadutí")
    if zaznam is not None:
        n = sum(g['n'] for g in ([zaznam['dela']] if isinstance(zaznam['dela'], dict) else zaznam['dela'])); st = zaznam.get('stezne', [])
        for N, m in enumerate(st, 1): ok(rod.get(f'rahna_{N}') == f'stezen_{N}', f'rahna_{N} rodič'); ok(abs(U[f'rahna_{N}']['translation'][0]) + abs(U[f'rahna_{N}']['translation'][2]) < 1e-6, 'osa rahna'); [ok(rod.get(f'{q}_{N}') == f'rahna_{N}', f'{q}_{N}') for q in ('plachty', 'svinute', 'rahnaDrevo') if m['rahna']]
        for q in ['trup', 'vlajka', 'stihaci_prid', 'stihaci_zad'] + (['plamenec'] if st else []) + (['kosatky', 'kosatky_svinute'] if zaznam.get('kosatky') else []) + (['vratiplachta', 'vratiplachta_svinuta'] if zaznam.get('vratiplachta') else []): ok(q in U, 'chybí ' + q)
        ok(sum(j.startswith('delo_P') for j in U) == n, 'počet děl')
        for i in range(1, n + 1): ok(svet(f'delo_L_{i:02d}')[2] < -1 and svet(f'delo_P_{i:02d}')[2] > 1, f'dělo {i} strana'); ok(i == 1 or svet(f'delo_L_{i:02d}')[0] < svet(f'delo_L_{i - 1:02d}')[0], f'dělo {i} pořadí')
    ok(len(b) <= max_kb * 1024, 'velikost'); ok(pr <= max_prim, f'primitiv {pr} > {max_prim}'); ok(set(G.get('extensionsUsed', [])) <= {'KHR_mesh_quantization'}, 'rozšíření')
    print(f'  celkem {tr} trojúhelníků, {vr} vrcholů, {pr} primitiv, {len(G["nodes"])} uzlů, materiály: ' + ', '.join(m['name'] for m in G['materials'])); print('  KONTROLA', 'V POŘÁDKU' if not chyby else 'CHYBY: ' + '; '.join(chyby)); return not chyby


def postav(jmeno):
    """Postaví jeden záznam (detail i LOD), zapíše a zkontroluje."""
    p = LODE[jmeno]; trida = {'Lod': Lod, 'Plavidlo': Plavidlo, 'Pevnost': Pevnost, 'Ozdoby': Ozdoby}[p['stavba']]; dobre = True
    for detail, pripona, kb, prim in ((True, '', 1.2e6 / 1024, 50), (False, '-lod', 195, 28)):
        if jmeno == 'ozdoby' and not detail: continue                            # zdálky ozdoby nejsou vidět
        lod = trida(p, detail).postav(); zastin(lod, 56 if detail else 40); cesta = os.path.join(KOREN, 'public', 'models', f'{jmeno}{pripona}.glb'); zapis(lod, cesta, jmeno); dobre &= kontrola(cesta, kb, prim, p if p['stavba'] != 'Ozdoby' else None)
    return dobre


if __name__ == '__main__':
    co = sys.argv[1:] or ['fregata']
    if co[0] == 'kontrola': jm = os.path.basename(co[1])[:-4]; lodm = jm.endswith('-lod'); sys.exit(0 if kontrola(co[1], 195 if lodm else 1.2e6 / 1024, 28 if lodm else 50, LODE.get(jm.removesuffix('-lod')) if jm != 'ozdoby' else None) else 1)
    sys.exit(0 if all([postav(j) for j in (LODE if co == ['vse'] else co)]) else 1)
