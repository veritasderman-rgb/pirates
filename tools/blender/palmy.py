"""Převede stažené palmy (tools/blender/zdroje/palm_trees.glb) na úsporný model do hry.

Zdroj: "Palm Trees", YadroGames (sketchfab.com/erroratten), CC BY 4.0,
https://sketchfab.com/3d-models/palm-trees-55690379305145488e20afb05fc687e6
Změny: jeden společný atlas, jedna síť na palmu, metry, barvy listů.

Spuštění: python3 tools/blender/palmy.py -> public/models/palmy.glb (uzly palma_1…4, pata v počátku, +Y nahoru)
"""
import io, json, os, struct
import numpy as np
from PIL import Image

KOREN = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
b = open(os.path.join(KOREN, 'tools/blender/zdroje/palm_trees.glb'), 'rb').read()
n = struct.unpack('<I', b[12:16])[0]; G = json.loads(b[20:20 + n]); BIN = b[28 + n:]
TYP = {5123: '<u2', 5125: '<u4', 5126: '<f4'}; POC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}
METR = 4.1                                                 # palma vysoká 14–20 m
ST = 256                                                   # políčko atlasu


def acc(i):
    a = G['accessors'][i]; v = G['bufferViews'][a['bufferView']]; k = POC[a['type']]; t = np.dtype(TYP[a['componentType']])
    kr = v.get('byteStride', t.itemsize * k); o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.stack([np.frombuffer(BIN, t, k, o + j * kr) for j in range(a['count'])]).reshape(a['count'], k)


def obrazek(m):
    i = G['images'][G['textures'][G['materials'][m]['pbrMetallicRoughness']['baseColorTexture']['index']]['source']]; v = G['bufferViews'][i['bufferView']]
    return Image.open(io.BytesIO(BIN[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])).convert('RGBA')


# políčka: 0 kůra, 1–3 listy
POLE = {'Bark': 0, 'Leaf_3': 1, 'Leaf_1': 2, 'Leaf_2': 3}
atlas = Image.new('RGBA', (ST * 2, ST * 2))
for m, q in enumerate(G['materials']):
    k = POLE.get(q['name'], POLE['Bark'] if q['name'] == 'Bark_2' else None)
    if k is None: continue
    im = obrazek(m).resize((ST, ST), Image.LANCZOS)
    if k:                                                  # barva pod průhledným okrajem, ať list nemá světlý lem
        A = np.asarray(im).astype(float); al = A[..., 3:] / 255; pr = (A[..., :3] * al).sum((0, 1)) / al.sum(); A[..., :3] = A[..., :3] * al + pr * (1 - al); im = Image.fromarray(A.astype('u1'))
    atlas.paste(im, ((k % 2) * ST, (k // 2) * ST))
atlas = atlas.quantize(128, method=Image.Quantize.FASTOCTREE)


def projdi(i, M, vys, palma):
    u = G['nodes'][i]; L = np.array(u['matrix'], float).reshape(4, 4).T if 'matrix' in u else np.eye(4); M = M @ L
    j = u.get('name', '')
    if j.startswith('Bark_') and len(j) == 6: palma = int(j[-1])
    if 'mesh' in u:
        for p in G['meshes'][u['mesh']]['primitives']:
            V, N, U, F = acc(p['attributes']['POSITION']), acc(p['attributes']['NORMAL']), acc(p['attributes']['TEXCOORD_0']).astype(float), acc(p['indices']).reshape(-1, 3)
            jm = G['materials'][p['material']]['name']; k = 0 if jm.startswith('Bark') else POLE[jm]
            V = (M @ np.c_[V, np.ones(len(V))].T).T[:, :3]; N = N @ np.linalg.inv(M[:3, :3]); N /= np.linalg.norm(N, axis=1, keepdims=True)
            vys.setdefault(palma, []).append((V, N, U, F, k))
    for c in u.get('children', []): projdi(c, M, vys, palma)
    return vys


out = dict(asset=dict(version='2.0', generator='tools/blender/palmy.py', copyright='Palm Trees by YadroGames (CC BY 4.0), upraveno'), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], accessors=[], bufferViews=[],
           materials=[dict(name='palma', doubleSided=True, alphaMode='MASK', alphaCutoff=.42, pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=.9))],
           textures=[dict(source=0, sampler=0)], samplers=[dict(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)], images=[dict(mimeType='image/png', bufferView=0)])
buf = bytearray(); pom = io.BytesIO(); atlas.save(pom, 'PNG', optimize=True)


def pohled(d):
    while len(buf) % 4: buf.append(0)
    out['bufferViews'].append(dict(buffer=0, byteOffset=len(buf), byteLength=len(d))); buf.extend(d); return len(out['bufferViews']) - 1


pohled(pom.getvalue())
for palma, dily in sorted(projdi(0, np.eye(4), {}, 0).items()):
    VV, NN, UU, FF, z = [], [], [], [], 0
    kmen = np.vstack([d[0] for d in dily if d[4] == 0]); pata = kmen[kmen[:, 1] < kmen[:, 1].min() + .5].mean(0); pata[1] = 0
    for V, N, U, F, k in dily:
        if k == 0:                                         # kůra se po výšce opakuje: do jednoho políčka ji srazíme
            U = np.c_[U[:, 0] % 1.0001, (U[:, 1] - U[:, 1].min()) / max(1e-6, np.ptp(U[:, 1]))]
        U = np.clip(U, .004, .996); V = (V - pata) * METR
        if k: N = N * .35 + np.array([0, .65, 0]) + .3 * (V - V.mean(0)) / (np.abs(V - V.mean(0)).max() + 1e-6); N /= np.linalg.norm(N, axis=1, keepdims=True)
        VV.append(V); NN.append(N); UU.append(np.c_[(U[:, 0] + k % 2) / 2, (U[:, 1] + k // 2) / 2]); FF.append(F + z); z += len(V)
    V, N, U, F = np.vstack(VV).astype('<f4'), np.vstack(NN).astype('<f4'), np.vstack(UU).astype('<f4'), np.vstack(FF).astype('<u2'); at = {}
    for jm, A, t in (('POSITION', V, 'VEC3'), ('NORMAL', N, 'VEC3'), ('TEXCOORD_0', U, 'VEC2')):
        a = dict(bufferView=pohled(A.tobytes()), componentType=5126, count=len(A), type=t)
        if jm == 'POSITION': a.update(min=[float(x) for x in A.min(0)], max=[float(x) for x in A.max(0)])
        out['accessors'].append(a); at[jm] = len(out['accessors']) - 1
    out['accessors'].append(dict(bufferView=pohled(F.ravel().tobytes()), componentType=5123, count=F.size, type='SCALAR'))
    out['meshes'].append(dict(primitives=[dict(attributes=at, indices=len(out['accessors']) - 1, material=0)])); out['nodes'].append(dict(name=f'palma_{palma}', mesh=len(out['meshes']) - 1)); out['scenes'][0]['nodes'].append(len(out['nodes']) - 1)
    print(f'palma_{palma}: {len(F)} trojúhelníků, výška {np.ptp(V[:, 1]):.1f} m, šířka {np.ptp(V[:, 0]):.1f} m, pata y {V[:, 1].min():.2f}')
out['buffers'] = [dict(byteLength=len(buf))]
js = json.dumps(out, separators=(',', ':'), ensure_ascii=False).encode(); js += b' ' * (-len(js) % 4); buf += b'\0' * (-len(buf) % 4)
cesta = os.path.join(KOREN, 'public/models/palmy.glb')
with open(cesta, 'wb') as f: f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(buf)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(buf), 0x004E4942) + buf)
print(cesta, os.path.getsize(cesta), 'B')
