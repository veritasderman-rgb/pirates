# 3D pohled

Zapíná se tlačítkem 3D nebo adresou `?r=3d` (volba se zapamatuje, zpět `?r=2d`). Kvalitu zamkne `?q=high` nebo `?q=low`.

| Co | Kde |
|---|---|
| Skládání scény, kamera, efekty salvy, ostrovy | `src/ui/plot3d.ts` |
| Denní doba mise, obloha | `src/ui/three/env.ts` (`LIGHTS`) |
| Vlny, pěna, brázdy, mělčiny, taktická kresba na hladině | `src/ui/three/ocean.ts` |
| Kouř, plamen, třísky, gejzíry | `src/ui/three/particles.ts` |
| Která třída má který model, plachty podle větru, barvy stran, vlajky, vesla, pád stěžňů | `src/ui/three/ship-model.ts` |
| Díry a ohoření trupu, požár, kouř od děl | `src/ui/three/damage.ts` |
| Potápění, rozpad pevnosti, plovoucí trosky | `src/ui/three/wreck.ts` |
| Lana háků a mušketová palba | `src/ui/three/boarding.ts` |
| Filmové záběry (časování, přeskočení, vypínač) | `src/ui/three/director.ts` |
| Modely | `python3 tools/blender/lode.py <záznam>` nebo `vse` → `public/models/` |
| Render modelu bez hry | `python3 tools/blender/nahled.py model.glb složka bok prid --strana castilla --meritko 1.3` |
| Kontrolní snímky a video | `tools/snimky/` (`prehled.py` všechny lodě a záběr z mise, `snimky.py` video salvy, `poskozeni.py` poškození, požár, potápění a boarding) |

Plachty čtou simulaci přímo: natočení ráhen = směr větru vůči lodi, vydutí = síla větru a bod plavby, třepání = mrtvý úhel, díry = stav ráhnoví, chybějící patra = trim. Pod 35 % ráhnoví jde přes palubu zadní stěžeň, pod 12 % další; jednostěžník ztratí svůj pod 12 %.

## Modely

Každá třída z `defs.ts` má záznam v `MODELS`. Modely jsou v metrech, měřítko se nemění. Hra stáhne jen lodě, které jsou v misi vidět, a k nim společné `ozdoby.glb`.

| Záznam v `LODE` | Třída | Děl na bok | Poznáš ji podle |
|---|---|---|---|
| `salupa` | sloop-albion | 4 | jeden stěžeň, velká vratiplachta |
| `salupa-pirat` | sloop-pirate | 3 | jedna příčná plachta, strážní koš, zvednutá záď |
| `kuryr` | courier-castilla | 1 | nízký úzký trup, zakloněný stěžeň, dlouhý čelen |
| `briga` | brig-albion, brig-pirate | 7 | dva stěžně |
| `fregata` | frigate-albion | 13 | tři stěžně, jeden pás děl |
| `fregata-castilla` | frigate-castilla | 14 | totéž s vyšší zádí |
| `kupec` | merch | 2 | baculatý trup, náklad na palubě, malý zadní stěžeň |
| `qlod` | qship-castilla | 9 | trup kupce s řadou střílen; v přestrojení se kreslí `kupec` |
| `galeona` | galleon-castilla | 8 | prohnutý trup, vysoké kastely, dlouhý zob, latinská plachta vzadu |
| `radova` | liner-castilla | 30 (11 + 10 + 9) | tři dělové paluby, červenočerný bok |
| `radova-albion` | liner-albion | 28 (14 + 14) | dvě dělové paluby, bílé pásy |
| `corona` | flagship-castilla | 34 (10 + 9 + 8 + 7) | čtyři zlaté pásy děl, koruna na zádi, čtvrté patro plachet, vlajka na hlavním stěžni |
| `galera` | galley-corsair | 3 | vesla, dvě latinské plachty, ostruha, stan |
| `pevnost` | fort-coastal | 10 | skála, bastiony, maják |

Limity (hlídá je `lode.py` i `tests/model.test.ts`): detail 1,2 MB, `-lod` 200 kB, kB = 1000 B.

Nová loď: `Plavidlo` umí libovolný počet dělových palub (`dela`), stupňů paluby (`stupne`), řad oken (`okna`) a stěžňů (`stezne`), stačí zkopírovat nejbližší záznam a změnit čísla. Pak řádek v `MODELS` a v `RIG` v testu.

### Smlouva o názvech

Souřadnice: +X příď, +Y nahoru, +Z pravobok, hladina y = 0.

| Uzel | Význam |
|---|---|
| `trup` | trup s palubou |
| `stezen_N` | N od přídě, 1–3; na něm visí všechno, co s ním spadne |
| `rahna_N` | pod `stezen_N`, otáčí se podle větru |
| `plachty_N`, `svinute_N` | pod `rahna_N`; plachty mají morf `naduti` a UV v mřížce 4×4 |
| `kosatky`, `kosatky_svinute` | pod `stezen_1` |
| `vratiplachta`, `latina_N` a jejich `_svinuta` | otáčejí se kolem stěžně na závětrnou stranu |
| `vesla_L`, `vesla_P` | UV.x = vzdálenost od havlinky, podle ní vesla zabírají |
| `delo_L_01…`, `delo_P_01…` | ústí děl od přídě k zádi, počet = `gunsPerBroadside` |
| `stihaci_prid`, `stihaci_zad` | ústí stíhacích děl |
| `figura`, `znak_zad` | sem hra pověsí ozdobu strany (jen detail) |
| `vlajka`, `plamenec` | vlají po větru |

Buňky UV plachet: 0–8 = stěžeň × 3 + patro, 9–11 kosatky, 12 a 15 vratiplachta a latinské, 13–14 čtvrté patro.

Hra přebarvuje materiály `trup_barva`, `trup_pruh`, `trup_lem` (obruby mezi řadami děl), `platno`, `zlato`, `latka`, u pirátů i `drevo` a `paluba`. Ostatní zůstávají, jak vyšly z Blenderu.

## Strany

Rozhoduje `faction()` v `ship-model.ts`; piráti jsou v simulaci nepřítel, poznají se podle třídy.

| Strana | Trup | Plachty | Figura a znak |
|---|---|---|---|
| Albion | námořnická modř, bílé pásy | čisté bílé | okřídlená Viktorie, hvězda s vavřínem |
| Castilla | rudá, zlaté pásy, černé obruby | teplé plátno, rudá koruna na košových plachtách | korunovaný lev, štít s korunou |
| Piráti | prkna z různých lodí, zašlé zlato | tmavé, záplatované, potrhané | rohatý kostlivec, lebka se zkříženými hnáty |
| Kupci | holé dřevo | režné | bez ozdob |

Barvy jsou v `LIVERY`; `tools/blender/nahled.py` má jejich kopii pro rendery.

## Plynulost

- Svět se v simulaci hýbe jen 4× za sekundu. Oba pohledy proto kreslí lodě přes `src/ui/sim-view.ts`, který má vlastní hodiny a polohu plynule mísí mezi dvěma kroky. Pozici nikdy nepočítej od posledního snapshotu, loď by cukala.
- HUD přepisuj přes `put()` z `src/ui/dom.ts`; stejný obsah se znovu nestaví.
- Pod otevřeným oknem (briefing, mapa, výsledek) se 3D po načtení zastaví.
- Kdo neudrží 60 snímků, jede rovnoměrných 30. Teprve pak klesá rozlišení.
- `?fps=1` ukáže počet snímků, nejhorší snímek a rozlišení přímo na telefonu.

## Mapa ve scéně (`src/ui/three/chart.ts`)

Kurz vybrané lodi je skutečná předpověď dráhy z fyziky (`predictPath`), ne rovná čára, takže ukáže i obrat a křižování. Praporek stojí v posledním bodě kurzu. Dál kreslí dostřel poznaných pevností, jména lodí a větrnou růžici, která se točí s kamerou (nahoře je směr pohledu).

## Ostrovy a světlo misí

- `src/ui/three/islands.ts`: terén z obrysu ostrova v misi. Pevnina je vidět přesně tam, kde do ní loď v simulaci narazí (břeh se smí vlnit nejvýš 15 m ven). Co na ostrově stojí, určuje `PLANS` podle `id` ostrova; nový ostrov tam musí mít záznam, hlídá to test.
- Domy, kostel, molo, jeřáb, maják, chatrče, vraky, skály a koruny stromů: `tools/blender/ostrov.py` → `ostrov.glb`. Stavby jednoho ostrova se slepí do jedné sítě, porost jsou instance se dvěma stupni podrobnosti.
- Palmy: `tools/blender/palmy.py` → `palmy.glb` ze Sketchfabu, YadroGames (Erroratten), CC BY 4.0. Autor je uvedený na mapě kampaně a musí tam zůstat.
- `LIGHTS` v `env.ts`: každá mise má vlastní denní dobu, dohlednost (`haze`), oblačnost (`gloom`) a noc (`night`).
- Nad mělčinou se vlny srazí, jinak by v bouřce prorážely pláž. Opar lodí a ostrovů počítá týž vzorec jako voda.

## Poškození a konec lodi

- **Díry** kreslí shader na trupu. Bok je rozdělený na buňky a každá má vlastní práh, takže děr s poškozením přibývá a žádná se nestěhuje. Kolik jich je, určuje ztráta trupu; na kterém boku, umlčená děla (`gunsPort`, `gunsStbd`) a strana, do které dopadaly koule. Bez opravy trupu nemizí.
- **Požár** začne pod 25 % trupu (`FIRE_HULL`) a hasne, když se stav zlepší nebo se loď vzdá. Hoří na třech místech paluby, která si loď najde v modelu. Počítač k tomu přidá jedno bodové světlo (nejbližší požár), telefon jen žár v shaderu.
- **Potápění**: zničenou loď simulace hned vyřadí a kontakt na ni zmizí. `syncShips` ji proto předá třídě `Wrecks`, která ji 12–18 s nechá klesat (`sinkPose`), a trosky plavou další asi minutu. Loď známá jen z paměti hlídky zmizí bez efektu. Pevnost se sesype a zůstanou rozvaliny.
- **Vlajka**: vzdaná loď má bílou a svinuté plachty, obsazená vlajku toho, kdo na ni naposledy posílal výsadek; když to nejde zjistit, hráčovu (u hráčovy lodi castilskou).
- Hra stojí → stojí i vraky a oheň. Po konci mise ale vrak doklesá.

## Filmové záběry

Záběr (3,9 s) přijde při obsazení lodi, které se týká hráče, při potopení nepřítele od brigy výš a při potopení vlastní vlajkové lodi. Nejvýš jednou za 20 s, ne při kompresi nad 2× a ne, když hráč drží prst na mapě. Úhel se vybírá tak, aby v cestě nestál ostrov ani jiná loď; když žádný nevyhoví, záběr se vynechá.

Jakékoli ťuknutí, klávesa, kolečko nebo tažení záběr přeruší. Gesto na mapě se přitom celé spolkne (`bindSkip`), takže nezadá kurz; tlačítka HUD fungují normálně. Vypíná se v briefingu (`localStorage` `pirates.cinema` = `0`). Výsledek mise čeká přes `afterShot`, až záběr doběhne.

Kamera záběru je jen vypůjčená: po vykreslení snímku se `camTarget`, `dist` a `yaw` vrátí na pohled hráče.

Částice se nahrávají po nových řádcích (`Particles.update`), ne celé pole. Nové efekty používají jeden předem vytvořený `Spec`, za jízdy nic nezakládej.
