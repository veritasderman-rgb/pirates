# Pirates

Browserová taktická simulace **plachetnicových bitev** — dvě koruny, kupci
a volní piráti mezi nimi. Manévr podle **větru** (body plavby, křižování,
přechod na **vesla** do protivětru), **ostrovy** jako překážky (obeplouvání,
mělčiny, závětří, mlha) a boční **dělové salvy** s raking fire a boardingem.

Stavíme na architektuře už hotové vesmírné hry **„Wall of Battle"** (repo
`honorverse`): TypeScript + Canvas + Web Worker, deterministická simulace,
data-driven mise se zvraty. Mění se měřítko, lodě a přibývají tři nové
mechaniky (vítr, plavba/vesla, terén).

**Stav projektu:** hratelný prototyp (milníky M1–M4). Vítr a body plavby,
vesla + křižování, ostrovy (kolize / závětří / mlha), boční dělové salvy se
třemi typy střeliva, raking, kapitulace a boarding, tutoriál a kampaň
s příběhem.

## Kde to běží

Produkční adresa je **<https://pirates-alpha.vercel.app>**.

Vlastní doménu hra zatím nemá: `weathergage.io` u projektu na Vercelu není a
přesměrovává na cizí web. Až doména bude, změň ji i v hlavičce `index.html`.

Adresa je zapsaná v `index.html` (canonical + Open Graph) a v
`public/manifest.webmanifest` (`id`, PWA). Doména se přidává v nastavení
projektu na Vercelu; případné další domény ať jen přesměrovávají sem, aby
odkazy a náhledy na sociálních sítích mířily na jedno místo.

## Spuštění

```bash
npm install
npm run dev        # vývojový server (Vite) → otevři vypsanou adresu
npm run build      # produkční build (tsc --noEmit && vite build)
npm test           # testy (Vitest)
npm run balance    # obtížnost misí měřená botem (--n 20, --mise mission05, --kontrola)
```

**Ovládání:** klik na vlastní loď = výběr · klik na cíl = zaměření · klik na
vodu = kurz · Shift+táhnutí = posun mapy · kolečko = zoom · mezerník = pauza ·
`W` plachty · `E` vesla · `Q`/`R` boční salva · `A` auto-palba · `1`/`2`/`3`
náboj (koule/řetěz/kartáč). Vpravo nahoře je růžice větru s no-go zónou a
aktuálním bodem plavby vybrané lodi.

## Loď od admirality

Na každou misi přidělí admiralita loď, se kterou mise počítá (= loď hráče ve
scénáři). Hráč ji má vždy k dispozici v plném stavu. Vlastní loď z loděnice si
může vzít místo ní, když je stejně silná či silnější; jen jí se pak nese
poškození do další mise. Vylepšení platí pro obě. Pravidlo je v `canSailOwn`
(`src/data/profile.ts`).

Po úpravě mise pusť `npm run balance`: bot má s přidělenou lodí vyhrát mise 1–4
aspoň v 60 %, pozdější ve 30–70 %, a bez rozkazů nejvýš v 10 % her.
Botem je kapitán, který velí stejně chytře jako nepřítel (`scripts/bot.ts`);
`--bot koule` pustí původního prostého bota. Poměr střeliva měří
`npm run balance -- --strelivo`: lov kořisti (řetěz → kartáče → boarding) má
vyhrávat o něco méně než samé plné koule, ale vydělat víc dublonů.

## Kořist, volby a rozbor po bitvě

**Zajatá loď** (`src/data/prizes.ts`). U každé obsazené lodi hráč po výhře
rozhodne, jestli ji prodá (cena podle třídy a stavu trupu, v průměru kolem 180
dublonů), nebo si ji nechá. Flotila má dvě místa. Jedna loď z ní může plout
s hráčem do misí, kde bojuje eskadra (`ESCORT_MISSIONS`); vede ji AI s kořistní
posádkou. Trup má nejvýš 50 % své třídy a 30 % lodi, se kterou mise počítá,
salvu nejvýš 50 % a 25 %. První ránu nechává hráči: do té doby se drží u něj. Poškození si nese, oprava stojí víc, než o kolik zvedne
prodejní cenu, a potopená je pryč. Kořist z opakované mise má sazbu 0,4 napořád.

**Volby** (`src/data/choices.ts`). Po misích 3, 4, 5, 6 a 8 se hráč rozhoduje
a následek přijde v dalších misích. Volba platí napořád a zaplatí se jednou.
Novou přidáš jen do dat: text, možnosti a u nich změny lodí, posily, hlášky, vítr
a odstavec do briefingu. Český překlad patří do `src/i18n/cs-campaign.ts`.

Scénář skládá čistá funkce `prepareScenario` (`src/data/prepare.ts`) na hlavním
vlákně: mise + následky voleb + doprovod. Worker dostane hotový anglický scénář
a sám ho přeloží. Hlášky voleb nejsou namluvené, proto mají trigger `silent`.

**Rozbor** (`src/sim/stats.ts`, `src/data/debrief.ts`). Simulace sčítá do
`SimState.stats` salvy, zásahy, podélné zásahy, návětří a největší ránu vlajkové
lodi. Nečerpá náhodu, takže průběh bitvy nemění. Větu „co rozhodlo“ vybírá z čísel
`verdict`.

Obtížnost s následky a doprovodem změříš takhle:

```bash
npm run balance -- --volby rourke=release,herrera=letter --doprovod brig-pirate
```

### Jak bojuje nepřítel (`src/sim/ai.ts`)

- Zdálky míří do návětří cíle, uvnitř dostřelu ho obeplouvá a hledá podélnou salvu.
- Prchajícímu pálí řetěz do ráhnoví a nadbíhá mu.
- Castilla jde blízko a spoléhá na tonáž. Piráti si rozdělí cíle (jedna loď na
  doprovod, ostatní na kupce), zblízka sypou kartáče a jdou na abordáž. Mohou
  zajmout i vlajkovou loď hráče; nemá-li ji kdo nahradit, je to prohra.
- Loď pod 30 % trupu se jednou za bitvu na 90 s odpoutá, opraví a vrátí se.

## Architektura

`src/sim/` je čistá deterministická simulace (běží ve Web Workeru), `src/ui/`
je prezentace (Canvas + DOM HUD), `src/data/` jsou třídy lodí, mise a příběh.
Podrobnosti a plán dalších milníků viz níže.

📖 **[Svět, příběh a mechanika](docs/LORE.md)** — historie Souostroví Halcyon,
dvě koruny (Albion vs. Castilla) a volní piráti, hlavní zápletka kampaně (6 misí),
postavy, popis všech typů lodí a herní mechanika tak, jak ji hráč zažívá.

🎨 **[Grafika — zadání a prompty](docs/ART_PROMPTS.md)** — portréty postav
(a další grafika) s přesnými názvy souborů a prompty pro renderování.

🎵 **[Hudba — prompty a generátor](docs/AUDIO_PROMPTS.md)** — adaptivní stopy
(menu/plavba/napětí/boj/výhra/porážka), **vlastní bitevní hudba ke každé misi**
a ambient racků, s jednotnou hudební identitou.

🧊 **[3D pohled](docs/GRAFIKA_3D.md)** — moře, modely z Blenderu, plachty podle větru
  a jak dělat kontrolní snímky.

🎬 **[Video — úvodní film a briefingy](docs/VIDEO.md)** — úvodní film
s komentářem vypravěče a rozpohybované smyčky pod briefingy misí (Veo 3.1).

📄 **[Herní návrh a plán přenosu](docs/GAME_DESIGN.md)** — koncept vesmír→moře,
recyklační tabulka (co kopírovat / upravit / napsat nově), detailní návrh
větru a plavby, třídy lodí, model boje, mise a milníky implementace.

### Assety (grafika, hudba, video)

Nic z toho není pro běh hry nutné — chybějící soubor se **tiše přeskočí**.
Briefing bez videa zůstane u statické malby, mise bez vlastní stopy si vezme
obecnou bojovou hudbu, chybějící úvodní film jde rovnou na kampaňovou mapu.

Generátory berou API klíče **jen z prostředí** (nikdy z repa):

```bash
export GEMINI_API_KEY=...       # Veo 3.1 — video
export ELEVENLABS_API_KEY=...   # dabing, hudba, ruchy

node scripts/gen-voiceovers.mjs   # dabing replik (public/vo/)
node scripts/gen-music.mjs        # bitevní hudba misí + racci
node scripts/gen-videos.mjs       # záběry pro intro a briefingy
node scripts/gen-intro.mjs        # slepí intro.mp4 (obraz + komentář + hudba)
```

Hotové soubory se přeskakují, takže opakované spuštění nespotřebovává kvótu —
přegenerování vynutí `--force`. Video navíc potřebuje **ffmpeg** (`$FFMPEG`,
`node_modules/ffmpeg-static`, nebo `ffmpeg` v PATH).

Grafika ani hudba nejsou pro běh nutné. Jakmile vyrenderuješ **portréty**
(`public/img/<mluvčí>.webp`) nebo **hudbu** (`public/audio/music-<stav>.mp3`)
podle promptů výše a vložíš je do `public/`, hra je **sama načte** — portréty
naskočí v logu komunikace, hudba se rozezní adaptivně. Nic v kódu se neupravuje.
