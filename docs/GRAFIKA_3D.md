# 3D pohled

Zapíná se tlačítkem 3D nebo adresou `?r=3d` (volba se zapamatuje, zpět `?r=2d`). Kvalitu zamkne `?q=high` nebo `?q=low`.

| Co | Kde |
|---|---|
| Skládání scény, kamera, efekty salvy | `src/ui/plot3d.ts` |
| Denní doba mise, obloha | `src/ui/three/env.ts` (`LIGHTS`) |
| Vlny, pěna, brázdy, mělčiny, taktická kresba na hladině | `src/ui/three/ocean.ts` |
| Kouř, plamen, třísky, gejzíry | `src/ui/three/particles.ts` |
| Plachty podle větru, barvy stran, vlajky | `src/ui/three/ship-model.ts` |
| Modely | `python3 tools/blender/lode.py fregata` → `public/models/` |
| Kontrolní snímky a video | `tools/snimky/` |

Plachty čtou simulaci přímo: natočení ráhen = směr větru vůči lodi, vydutí = síla větru a bod plavby, třepání = mrtvý úhel, díry = stav ráhnoví, chybějící patra = trim.

Vlastní model má zatím jen fregata. Ostatní třístěžníky si ji půjčují v jiném měřítku (`MODELS` v `ship-model.ts`), šalupa, briga, galéra a pevnost jsou pořád jednoduchá geometrie.
