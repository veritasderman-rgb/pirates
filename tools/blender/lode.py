"""Postaví v Blenderu plachetnici do hry a uloží ji jako .glb (detail a zjednodušená LOD verze).

Trup se počítá z tabulky čar, takěláž ze seznamu stěžňů, zastínění (AO) se peče do barev vrcholů.
Další lodě se přidají jako další záznam ve slovníku LODE.
Spuštění: python3 tools/blender/lode.py fregata            -> public/models/fregata.glb + fregata-lod.glb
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
LODE = {'fregata': FREGATA}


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
            T.kvadr('zlato', g(a, b, .05), (ww, hh, .14), (vp, na, n), bez=('-z',) + (() if a == 0 else ('+y', '-y')))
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
            T.elipsoid('zlato', c, (.10, .30, .34), 10, 5); T.elipsoid('trup_barva', c - [.05, 0, 0], (.09, .18, .20), 8, 4); T.elipsoid('zlato', c + [0, .38, 0], (.09, .10, .20), 6, 4)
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

    def cluny(s, a, b):
        T, D = s.trup, s.D; y = s.paluba_y(3) + .02
        for x in np.linspace(b + 1.3, a - 1.3, 4 if D else 2): T.kvadr('drevo', (x, y - .12, 0), (.28, .26, 8.6 if D else 8), barva=.85)
        for z, L, B, bar in ((-1.45, 7.9, 2.35, 'trup_pruh'), (1.55, 7.0, 2.0, 'drevo')):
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
        # kabestan
        x = -8.1; T.tocene('drevo_tmave', (x, Y(x) - .05, 0), (0, 1, 0), [(0, .55), (.10, .55), (.12, .34), (.65, .26), (.70, .50), (.92, .52), (.98, .40)], 10, barva=1.)
        for i in range(6): q = i * math.pi / 3; d = np.array([math.cos(q), 0, math.sin(q)]); T.tram('drevo', np.array([x, Y(x) + .76, 0]) + d * .3, np.array([x, Y(x) + .76, 0]) + d * 1.75, .09, .09)
        # kormidelní kolo dvojité, kompasová skříňka
        x = -12.0; y = Y(x) + .95
        for dx in (-.22, .22):
            kr = [(x + dx, y + .62 * math.cos(q), .62 * math.sin(q)) for q in np.linspace(0, 2 * math.pi, 13)]; T.trubka('drevo', kr, .05, 3, False)
            for i in range(8): q = i * math.pi / 4; T.trubka('drevo', [(x + dx, y, 0), (x + dx, y + .82 * math.cos(q), .82 * math.sin(q))], .03, 3, False)
        T.trubka('drevo_tmave', [(x - .45, y, 0), (x + .45, y, 0)], .13, 8)
        for dx in (-.42, .42): T.kvadr('drevo_tmave', (x + dx, y - .48, 0), (.12, .98, .3))
        T.kvadr('drevo', (x + 1.25, Y(x) + .42, 0), (.45, .9, 1.1)); T.kvadr('sklo', (x + .99, Y(x) + .55, 0), (.05, .3, .5), ao=False); T.kvadr('zlato', (x + 1.25, Y(x) + .92, 0), (.55, .08, 1.2))
        # světlík nad kajutou
        x = -17.6; T.kvadr('drevo', (x, Y(x) + .20, 0), (2.5, .5, 1.7), barva=.9)
        for z in (1, -1):
            A, B, C, E = np.array([x + 1.15, Y(x) + .47, z * .8]), np.array([x - 1.15, Y(x) + .47, z * .8]), np.array([x - 1.15, Y(x) + .85, 0]), np.array([x + 1.15, Y(x) + .85, 0]); T.ctyruh('sklo', *((A, E, C, B) if z > 0 else (A, B, C, E)), barva=.6)
            for t in np.linspace(0, 1, 5): T.tram('drevo', A + (B - A) * t, E + (C - E) * t, .09, .06)
        for q in (1.15, -1.15): V = [(x + q, Y(x) + .45, -.8), (x + q, Y(x) + .45, .8), (x + q, Y(x) + .85, 0)]; T.dej('drevo', V, [[0, 2, 1]] if q > 0 else [[0, 1, 2]])
        T.kvadr('drevo', (x, Y(x) + .87, 0), (2.4, .07, .12))
        # lodní zvon v zlacené věžičce, komín kuchyně, pacholata
        x = a + .75
        for z in (-.5, .5): T.kvadr('drevo', (x, Y(x) + .75, z), (.14, 1.5, .14))
        T.kvadr('drevo', (x, Y(x) + 1.52, 0), (.55, .10, 1.5)); T.elipsoid('zlato', (x, Y(x) + 1.62, 0), (.12, .16, .12), 6, 4)
        T.tocene('zlato', (x, Y(x) + 1.45, 0), (0, -1, 0), [(0, .08), (.10, .17), (.28, .20), (.42, .27)], 8)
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
        # figura: okřídlená Viktorie v řízách, nakloněná vpřed
        Z = 'zlato'
        if D:
            telo = krivka([(22.95, 4.15, 0), (23.35, 4.75, 0), (23.62, 5.35, 0), (23.80, 5.80, 0), (24.0, 6.22, 0), (24.12, 6.45, 0)], 9)
            T.trubka(Z, telo, [.16, .26, .33, .33, .27, .21, .27, .25, .08], 9); hl = telo[-1] + [.06, .16, 0]
            T.elipsoid(Z, hl, (.15, .19, .14), 8, 5); T.elipsoid(Z, hl + [-.11, .02, 0], (.15, .18, .17), 7, 4); T.tocene(Z, hl + [-.02, .12, 0], (.1, 1, 0), [(0, .16), (.10, .19)], 8)
            for z in (1, -1):
                T.trubka(Z, krivka([(23.98, 6.18, z * .22), (23.95, 5.82, z * .40), (24.18, 5.62, z * .26), (24.30, 5.78, z * .08)], 6), [.09, .08, .07, .065, .06, .06], 5)
                for d, sk, v in ((1.45, .62, .17), (1.25, .34, .15), (1.0, .06, .13)):               # letky dozadu podél přídě
                    o = jedn(np.array([-math.cos(sk), math.sin(sk), z * .30])); T.elipsoid(Z, np.array([23.80, 6.02, z * .24]) + o * d * .5, (d * .56, v, .045), 6, 4, (o, jedn(np.cross(np.cross(o, (0, 1, 0)), o)), jedn(np.cross(o, (0, 1, 0)))))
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
        s.bunka = 0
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
            H = hore[1] - dole[0][1]; kr = .50 if D else 2.2
            for y in np.arange(.55, H * .95, kr): t = y / H; S.lano(dole[0] + (hore - dole[0]) * t, dole[nv - 1] + (hore - dole[nv - 1]) * t, .017 if D else .04, barva=lb, mat=ml)
            # čnělkové vanty z okraje koše na saling
            hs = np.array([.45, ys - .35, z * .12]); ko = [np.array([x, yk + .2, z * w * 1.0]) for x in np.linspace(.35, -w * .5, 4)]
            for j in (range(4) if D else (0, 3)): S.lano(ko[j], hs, .028 if D else .045, barva=lb, mat=ml)
            if D:
                for y in np.arange(.5, (ys - yk) * .93, .64): t = y / (ys - yk); S.lano(ko[0] + (hs - ko[0]) * t, ko[3] + (hs - ko[3]) * t, .014)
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
        """Každá plachta má svou buňku v mřížce 4×4 (číslo buňky roste po řádcích)."""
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
        s.bunka += 1

    def rahna(s, i, S):
        m, D = s.p['stezne'][i], s.D; N = i + 1; y0 = s.hlavy[i]['zakl'][1]; s.uzly[f'rahna_{N}'] = (f'stezen_{N}', np.zeros(3), Dilna())
        R = s.uzel(f'rahnaDrevo_{N}', f'rahna_{N}', (0, 0, 0)); P = s.uzel(f'plachty_{N}', f'rahna_{N}', (0, 0, 0), False); Z = s.uzel(f'svinute_{N}', f'rahna_{N}', (0, 0, 0), False)
        osa = [m['r'] + .42, .5 + m['r'] * .5 + .30, .74 + m['r'] * .3 + .22]; ry = [m['r'] * .62, m['r'] * .48, m['r'] * .34]; zav = [m['kos'] - y0 + 2.4, m['saling'] - y0 + 1.3, m['spicka'] - y0 - 2.6]
        for j, (y, pd, yd, ps, bel) in enumerate(m['rahna']):
            y -= y0; x = osa[j]; r = ry[j]; t = np.array([-1, -.82, -.5, 0, .5, .82, 1]) if D else np.array([-1, 0, 1.])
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
            yd -= y0; x0, x1 = x + r * .5 + .08, (osa[j - 1] + ry[j - 1] + .10 if j else x + .30); obl = [1.5, 1.7, .75][j] * (pd / 11 + .2)
            def f(u, v, w, y=y - r * .55, yd=yd, pd=pd * .93, ps=ps, x0=x0, x1=x1, bel=bel, obl=obl):
                a = 2 * u - 1; b = np.abs(a); g = np.where(v < .56, np.sin(np.pi / 2 * v / .56), 1 - .50 * (np.maximum(v - .56, 0) / .44)**2)
                sv = np.sin(np.pi * v); z = a * (pd + (ps - pd) * v) * (1 - .035 * sv - .035 * w * sv)
                Y = y + (yd - y) * v + obl * (1 - b**2.2) * v**3 + w * .10 * bel * (1 - b**2) * v**2
                X = x0 + (x1 - x0) * v + .06 * np.sin(a * 19) * v * (1 - b**6) * (1 - .7 * w) + w * bel * ((1 - b**2.3) * g + .20 * sv * b**2.3)
                return np.stack([X, Y, z], -1)
            nu, nv = (20, 10) if D else (6, 4)
            s.plachta(P, f, nu, nv, 10, [[(.42, 11)], [(.16, 10), (.32, 11)], []][j])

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
            s.plachta(K, f, 10 if D else 4, 10 if D else 4, 5)
            q = np.linspace(0, 1, 11 if D else 4); rr = .10 + .16 * np.sin(np.pi * q)**.7 * (1 + (.12 * np.cos(np.arange(len(q)) * math.pi) if D else 0))
            p = d + (s.jib0 - s.jib1) / np.linalg.norm(s.jib0 - s.jib1) * (q * 4.2)[:, None] + [0, .16 if i < 2 else -.05, 0]
            Z.trubka('platno', p, rr, 6 if D else 4, barva=np.repeat((.92 + .05 * np.cos(np.arange(len(q)) * math.pi))[:, None], 3, 1))

    def vratiplachta(s):
        D = s.D; V = s.p['vratiplachta']; i = len(s.p['stezne']) - 1; y0 = s.hlavy[i]['zakl'][1]; r = s.p['stezne'][i]['r']
        (g0, gl, g1), (b0, bl, b1) = V['rahno'], V['vyloz']; g0, g1, b0, b1 = g0 - y0, g1 - y0, b0 - y0, b1 - y0; x0 = -r - .06
        A, B, C, E = [np.array(q, float) for q in ((x0 - .1, g0 - .15, 0), (x0 - gl * .95, g1 - .30, 0), (x0 - bl * .95, b1 + .45, 0), (x0 - .1, b0 + .55, 0))]
        def drevo(U):
            m = 'drevo' if D else 'platno'; c = (.95, .85, .75) if D else (.55, .30, .12)
            for (p, q) in (((x0, g0, 0), (x0 - gl, g1, 0)), ((x0, b0, 0), (x0 - bl, b1, 0))):
                p, q = np.array(p), np.array(q); U.trubka(m, [p, (p + q) / 2, q], [.13, .14, .08], 6 if D else 4, barva=np.array([c] * 3), ao=False)
                if D: U.kvadr(m, p + [-.05, 0, 0], (.5, .3, .5), barva=.6, ao=False)
        S = s.uzel('vratiplachta', f'stezen_{i + 1}', (0, 0, 0), False); Z = s.uzel('vratiplachta_svinuta', f'stezen_{i + 1}', (0, 0, 0), False)
        if D: drevo(s.uzel('vratiplachta_drevo', 'vratiplachta', (0, 0, 0), False)); drevo(s.uzel('vratiplachta_svinuta_drevo', 'vratiplachta_svinuta', (0, 0, 0), False))
        else: drevo(S); drevo(Z)
        def f(u, v, w):
            h = A + (B - A) * u[..., None]; d = E + (C - E) * u[..., None]; P = h + (d - h) * v[..., None]; sv = np.sin(np.pi * v)
            P[..., 0] += .25 * sv * u**3; P[..., 1] -= .22 * np.sin(np.pi * u) * v**5
            P[..., 2] += w * (1.55 * np.sin(np.pi * u**.72) * (.16 + .84 * np.sin(np.pi * (.12 + .74 * v))) * np.minimum(1, v * 6) * (1 - .55 * v**4) + .62 * u**1.6 * sv)
            return P
        s.plachta(S, f, 10 if D else 4, 10 if D else 4, 5, [(.80, 9)] if False else [])
        q = np.linspace(0, 1, 13 if D else 4); rr = .12 + .15 * np.sin(np.pi * np.minimum(q + .1, 1)) * (1 + (.12 * np.cos(np.arange(len(q)) * math.pi) if D else 0))
        for a, b in ((A, B), (A, E + (A - E) * .12)): Z.trubka('platno', a + (b - a) * q[:, None] + [-.02, -.05, 0], rr, 6 if D else 4, barva=np.repeat((.92 + .05 * np.cos(np.arange(len(q)) * math.pi))[:, None], 3, 1))

    def vlajky(s):
        def list_(jm, rod, posun, sir, vys, nu, nv, zuz, vlna):
            K = s.uzel(jm, rod, posun, False); U, V = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1)); h = vys * (1 + (zuz - 1) * U)
            P = np.stack([-U * sir, (.5 - V) * h - (.06 * sir * U**2 if zuz == 1 else 0), vlna * np.sin(U * 7.5) * U**.8 + .25 * vlna * np.sin(V * 3 + U * 5) * U], -1)
            K.dej('latka', P.reshape(-1, 3), mriz_F(nv + 1, nu + 1), None, (.97 + .03 * np.cos(U * 7.5)).ravel(), np.stack([U, V], -1).reshape(-1, 2), ao=False)
        a, b = s.vlajka; D = s.D; list_('vlajka', None, a + (b - a) * .80 + [-.06, 0, 0], 4.8, 3.0, 12 if D else 6, 6 if D else 3, 1., .30)
        i = max(range(len(s.hlavy)), key=lambda q: s.hlavy[q]['spicka'][1]); h = s.hlavy[i]; list_('plamenec', f'stezen_{i + 1}', h['spicka'] - h['zakl'] + [-.10, -.45, 0], 8.5, .60, 16 if D else 7, 1, .12, .35)

    def postav(s):
        s.plast(); s.galerie(); s.paluby(); s.prid(); s.kormidlo(); s.lavice(); s.takelaz(); return s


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
    smery = np.array(smery); dal = 7.; pamet = {}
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
            at = dict(POSITION=acc('f', W[:, :3].astype('<f4'), 'VEC3', 5126, True), NORMAL=acc('n', np.round(jedn(W[:, 3:6]) * 127).astype('i1'), 'VEC3', 5120) if not morf else acc('f', jedn(W[:, 3:6]).astype('<f4'), 'VEC3', 5126), COLOR_0=acc('c', np.hstack([W[:, 6:9], np.full((len(W), 1), 255)]).astype('u1'), 'VEC4', 5121)); k = 9
            if uv is not None: at['TEXCOORD_0'] = acc('f', W[:, 9:11].astype('<f4'), 'VEC2', 5126); k = 11
            pr = dict(attributes=at, indices=acc('i', F.ravel().astype('<u2'), 'SCALAR', 5123), material=mat(m))
            if morf: pr['targets'] = [dict(POSITION=acc('f', W[:, k:k + 3].astype('<f4'), 'VEC3', 5126, True), NORMAL=acc('f', W[:, k + 3:k + 6].astype('<f4'), 'VEC3', 5126))]
            prims.append(pr)
        if prims:
            me = dict(name=jm, primitives=prims)
            if morf: me.update(weights=[0.], extras=dict(targetNames=['naduti']))
            u['mesh'] = len(G['meshes']); G['meshes'].append(me)
        idx[jm] = len(G['nodes']); G['nodes'].append(u)
        (G['scenes'][0]['nodes'] if rod is None else G['nodes'][idx[rod]].setdefault('children', [])).append(idx[jm])
    for jm, (rod, pos) in sorted(lod.prazdne.items()):
        G['scenes'][0]['nodes'].append(len(G['nodes'])); G['nodes'].append(dict(name=jm, translation=[round(float(x), 3) for x in pos]))
    data = b''
    for k, t in (('f', 34962), ('c', 34962), ('i', 34963), ('n', 34962)):
        if not kusy[k]: continue
        G['bufferViews'].append(dict(buffer=0, byteOffset=len(data), byteLength=len(kusy[k]), target=t, **(dict(byteStride=4) if k == 'n' else {}))); data += bytes(kusy[k])
    G['buffers'].append(dict(byteLength=len(data))); js = json.dumps(G, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
    os.makedirs(os.path.dirname(cesta), exist_ok=True)
    with open(cesta, 'wb') as f: f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(data)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(data), 0x004E4942) + data)


# ---------- kontrola hotového souboru ----------

def kontrola(cesta, max_kb, max_prim):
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
    for N in (1, 2, 3): ok(rod.get(f'rahna_{N}') == f'stezen_{N}', f'rahna_{N} rodič'); [ok(rod.get(f'{q}_{N}') == f'rahna_{N}', f'{q}_{N}') for q in ('plachty', 'svinute', 'rahnaDrevo')]; ok(abs(U[f'rahna_{N}']['translation'][0]) + abs(U[f'rahna_{N}']['translation'][2]) < 1e-6, 'osa rahna')
    for q in ('trup', 'kosatky', 'kosatky_svinute', 'vratiplachta', 'vratiplachta_svinuta', 'vlajka', 'plamenec', 'stihaci_prid', 'stihaci_zad'): ok(q in U, 'chybí ' + q)
    for i in range(1, 14): ok(svet(f'delo_L_{i:02d}')[2] < -1 and svet(f'delo_P_{i:02d}')[2] > 1, f'dělo {i} strana'); ok(i == 1 or svet(f'delo_L_{i:02d}')[0] < svet(f'delo_L_{i - 1:02d}')[0], f'dělo {i} pořadí')
    ok(len(b) <= max_kb * 1024, 'velikost'); ok(pr <= max_prim, f'primitiv {pr} > {max_prim}'); ok(set(G.get('extensionsUsed', [])) <= {'KHR_mesh_quantization'}, 'rozšíření')
    print(f'  celkem {tr} trojúhelníků, {vr} vrcholů, {pr} primitiv, {len(G["nodes"])} uzlů, materiály: ' + ', '.join(m['name'] for m in G['materials'])); print('  KONTROLA', 'V POŘÁDKU' if not chyby else 'CHYBY: ' + '; '.join(chyby)); return not chyby


if __name__ == '__main__':
    co = sys.argv[1] if len(sys.argv) > 1 else 'fregata'
    if co == 'kontrola': lodm = 'lod' in os.path.basename(sys.argv[2]); sys.exit(0 if kontrola(sys.argv[2], 195 if lodm else 1.2e6 / 1024, 25 if lodm else 45) else 1)
    dobre = True
    for detail, pripona, kb, prim in ((True, '', 1.2e6 / 1024, 45), (False, '-lod', 195, 25)):
        lod = Lod(LODE[co], detail).postav(); zastin(lod, 56 if detail else 40); cesta = os.path.join(KOREN, 'public', 'models', f'{co}{pripona}.glb'); zapis(lod, cesta, co); dobre &= kontrola(cesta, kb, prim)
    sys.exit(0 if dobre else 1)
