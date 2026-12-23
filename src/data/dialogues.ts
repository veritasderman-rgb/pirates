/**
 * Hovory posádky a de Vegovy vzkazy během bitvy. Drží se mimo soubory misí, aby
 * šly číst a upravovat najednou; missions/index.ts je připojí ke spouštěčům.
 *
 * Každý má svou řeč, poznatelnou i bez jména:
 *  Rusk       krátké suché věty, počty, žádné vykřičníky
 *  Hargrove   bručí, mluví o dělech jako o ženských, s de Vegou má starý účet (Amity)
 *  Pip        kluk na stěžni; počítá všechno, mise od mise líp, z hlídky je důstojník
 *  Tarr       pověry, přísloví a šetrná péče o loď i o Pipa
 *  de Vega    zdvořilý obchodník; vede si účetní knihu a kapitán v ní zdražuje
 *
 * Český text je hned vedle anglického (EN je klíč překladu). `as` je popisek
 * mluvčího, když ho posádka ještě nezná nebo mluví dopisem. Repliky zatím nejsou
 * namluvené: až klipy vzniknou, stačí přepnout VOICED.
 */
import type { Speaker, Trigger, TriggerCondition } from '../sim/types'

/** Jsou nahrané klipy public/vo/<mise>-dlg-*.mp3 (i česky)? */
export const VOICED = false

interface Line { id: string; who: Speaker; when: TriggerCondition[]; en: string; cs: string; as?: [en: string, cs: string] }

const at = (t: number): TriggerCondition => ({ kind: 'time', t })
const near = (shipA: number, shipB: number, distance: number): TriggerCondition => ({ kind: 'distanceBelow', shipA, shipB, distance })
const hull = (shipId: number, fraction: number): TriggerCondition => ({ kind: 'hullBelow', shipId, fraction })
const flag = (f: string): TriggerCondition => ({ kind: 'flag', flag: f })

export const DIALOGUES: Record<string, Line[]> = {
  mission00: [
    { id: 'pip', who: 'lookout', when: [at(52)],
      en: 'I can see the whole Academy from up here, sir! And my mum\'s washing! Unless it\'s a signal. Is it a signal?',
      cs: 'Pane, odsud je vidět celá akademie! A mámino prádlo! Leda že by to byl signál. Je to signál?' },
  ],
  mission01: [
    { id: 'vega', who: 'agent', when: [flag('fleeing'), at(48)], as: ['A passenger aboard the Sea Maiden', 'Cestující na palubě Mořské panny'],
      en: 'Do not argue with the patrol, skipper. Argue with the wind. Today it is working for us.',
      cs: 'S hlídkou se nehádejte, kapitáne. Hádejte se s větrem. Dnes pracuje pro nás.' },
    { id: 'tarr', who: 'bosun', when: [at(78)],
      en: 'New captain, and we sailed on a Friday. I\'ve nailed a horseshoe under the wheel, so the Friday is seen to. The captain is your affair, Mister Rusk.',
      cs: 'Nový kapitán, a ještě vyplujeme v pátek. Pod kormidlo jsem přibil podkovu, takže pátek je vyřízený. Kapitána si, pane Rusku, srovnejte sám.' },
    { id: 'hargrove', who: 'gunner', when: [at(98)],
      en: 'Four guns a side. I\'ve sat in rowing boats with more. Put me abeam of her and I\'ll make do, same as always.',
      cs: 'Čtyři děla na bok. Seděl jsem i v pramici, co jich měla víc. Dejte mi ji na bok a já si poradím, jako vždycky.' },
    { id: 'pip', who: 'lookout', when: [near(1, 2, 620)],
      en: 'There\'s a gentleman in grey climbing down into her boat, captain! He\'s brought his own chair! Who takes a chair into a boat?',
      cs: 'Do jejího člunu leze nějaký pán v šedém, kapitáne! A bere si s sebou židli! Kdo si bere do člunu židli?' },
  ],
  mission02: [
    { id: 'rusk', who: 'mate', when: [at(20)],
      en: 'Two merchantmen, four knots between them. We are not here to win, captain. We are here to be in the way.',
      cs: 'Dvě kupecké lodě, čtyři uzly dohromady. Nejsme tu od vítězství, kapitáne. Jsme tu od překážení.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 4, 520)],
      en: 'I\'ve named number three gun Margaret, after my wife\'s mother. She never missed a man running away either.',
      cs: 'Trojku jsem pokřtil Markéta, po tchyni. Ta taky nikdy neminula chlapa na útěku.' },
    { id: 'vega', who: 'agent', when: [at(128)], as: ['A voice from the pirate brig', 'Hlas z pirátské brigy'],
      en: 'The escort may keep its guns, gentlemen. It was the merchants I paid for.',
      cs: 'Doprovod ať si děla nechá, pánové. Já platil za ty kupce.' },
    { id: 'pip', who: 'lookout', when: [flag('p1-out')],
      en: 'One down! There were three, so that\'s two! Unless you count the brig, captain. Did I count the brig?',
      cs: 'Jedna je pryč! Byly tři, takže zbývají dvě! Teda jestli jsem počítal i brigu, kapitáne. Počítal jsem brigu?' },
    { id: 'tarr', who: 'bosun', when: [hull(1, 0.7)],
      en: 'Two foot of water in the well. A ship drinks before she drowns, my old bosun used to say. I\'ll have the pumps sung to.',
      cs: 'V podpalubí je po kolena vody. Loď napřed pije a teprve pak se topí, říkával můj starý lodní mistr. Dám chlapům k pumpám zpěváka.' },
  ],
  mission03: [
    { id: 'pip', who: 'lookout', when: [at(38), near(1, 2, 2600)],
      en: 'Her paint\'s wrong, captain! It\'s all old and flaky, only there\'s neat square bits along her side, and the squares are new!',
      cs: 'Ten nátěr nesedí, kapitáne! Všude je starý a loupe se, jenom po boku jsou takové rovné čtverce, a ty jsou nové!' },
    { id: 'tarr', who: 'bosun', when: [at(62), near(1, 2, 2400)],
      en: 'No merchant keeps his yards that square. He can\'t pay for the men. Square yards and a crooked errand, that is.',
      cs: 'Žádný kupec nemá ráhna takhle srovnaná. Na tolik chlapů nemá peníze. Rovná ráhna, křivý úmysl.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 2, 440)],
      en: 'I know that voice. Eleven years, and he still talks like a man ordering supper. The Amity, captain. I\'ll tell you after. Load, you lot. Load!',
      cs: 'Ten hlas znám. Jedenáct let, a pořád mluví, jako když si objednává večeři. Amity, kapitáne. Povím vám to potom. Nabíjet, vy tam! Nabíjet!' },
    { id: 'vega', who: 'agent', when: [hull(1, 0.45)],
      en: 'One frigate, paid for in advance. Do sink promptly, captain. I have a ledger to close.',
      cs: 'Jedna fregata, zaplacená předem. Potopte se laskavě včas, kapitáne. Potřebuji uzavřít účetní knihu.' },
  ],
  mission04: [
    { id: 'pip', who: 'lookout', when: [at(34)],
      en: 'That\'s her, fine on the bow! Three miles. No, two. Mister Rusk says I\'m to say one number and stick to it. Two.',
      cs: 'To je ona, skoro rovnou před přídí! Tři míle. Ne, dvě. Pan Rusk říká, že mám říct jedno číslo a držet se ho. Dvě.' },
    { id: 'vega', who: 'agent', when: [at(56)], as: ['A letter found on your chart table', 'Dopis, který ležel na mapovém stole'],
      en: 'Captain. I have entered you in my ledger, under repairs. Let the little courier go and I shall move you to gifts.',
      cs: 'Kapitáne, zapsal jsem si Vás do účetní knihy, zatím mezi opravy. Nechte toho malého kurýra plout a přepíšu Vás mezi dary.' },
    { id: 'hargrove', who: 'gunner', when: [at(92)],
      en: 'You asked about the Amity, so you\'ll have it once. He ran up a white flag. We stopped our guns. He didn\'t stop his. Nine of my crew. I\'ve a list.',
      cs: 'Ptal jste se na Amity, tak to řeknu jednou. Vytáhl bílou vlajku. My přestali střílet. On ne. Devět chlapů od mých děl. Mám seznam.' },
    { id: 'tarr', who: 'bosun', when: [hull(1, 0.75)],
      en: 'There goes a stay. Never you mind, captain. Rope grows back if you shout at it.',
      cs: 'A stěhové lano je v tahu. Nic si z toho nedělejte, kapitáne. Lano doroste, když se na něj pořádně zařve.' },
  ],
  mission05: [
    { id: 'rusk', who: 'mate', when: [at(24)],
      en: 'One battery, three ships at anchor, one shoal. I would keep Rourke\'s own ships between us and that battery. It will have to think before it fires.',
      cs: 'Jedna baterie, tři lodě na kotvách, jedna mělčina. Držel bych Rourkovy lodě mezi námi a baterií. Bude si muset rozmyslet, kam střílí.' },
    { id: 'pip', who: 'lookout', when: [at(44)],
      en: 'Three sail and the battery, captain. I counted twice. It came out the same both times!',
      cs: 'Tři plachty a baterie, kapitáne. Počítal jsem to dvakrát. A dvakrát to vyšlo stejně!' },
    { id: 'vega', who: 'agent', when: [near(1, 4, 700)], as: ['De Vega\'s letter to Rourke, nailed to a mooring post', 'De Vegův dopis Rourkovi, přibitý na kůlu v přístavišti'],
      en: 'Master Rourke. That captain grows dearer every month. Four hundred doubloons for the ship. Five hundred for whoever sits in the good chair.',
      cs: 'Mistře Rourku, ten kapitán je měsíc od měsíce dražší. Čtyři sta dublonů za loď. Pět set za toho, kdo na ní sedí v dobré židli.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 6, 520)],
      en: 'Nice brig. Whoever laid those guns ought to be made to carry them. Mind your feet, Margaret\'s about to say something.',
      cs: 'Pěkná briga. Kdo na ní míří děly, ten by je měl za trest nosit. Pozor na nohy, Markéta chce něco říct.' },
    { id: 'tarr', who: 'bosun', when: [hull(1, 0.6)],
      en: 'Knee deep below, and she still answers the helm. Good girl. My gran leaked worse than that and lived to ninety.',
      cs: 'Dole vody po kolena, a kormidla poslouchá pořád. Hodná holka. Moje bába tekla hůř a dožila se devadesáti.' },
  ],
  mission06: [
    { id: 'pip', who: 'lookout', when: [at(38)],
      en: 'Ship of the line, frigate astern of her, two and a half miles. Thirty ports on this side. Thirty, Mister Rusk. I\'m not rounding.',
      cs: 'Řadová loď, za ní fregata, dvě a půl míle. Na téhle straně třicet střílen. Třicet, pane Rusku. Nezaokrouhluju.' },
    { id: 'tarr', who: 'bosun', when: [at(58)],
      en: 'Three beacons burning and nobody paid to light them. The lads from the old war see to that, they say. Cap off as we pass, Pip.',
      cs: 'Tři majáky svítí, a nikdo nebere plat za to, že je rozžíhá. Prý se o to starají kluci z té staré války. Až popluješ kolem, Pipe, čepici dolů.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 4, 560)],
      en: 'Never mind her teeth, captain, show me her backside! Thirty guns a side, and not one of them points at where she\'s been.',
      cs: 'Zuby mě nezajímají, kapitáne, ukažte mi její zadek! Třicet děl na bok, a ani jedno nemíří tam, odkud připlula.' },
    { id: 'vega', who: 'agent', when: [hull(4, 0.3)], as: ['Don Cristóbal de Vega, from a cutter out of range', 'Don Cristóbal de Vega, z kutru mimo dostřel'],
      en: 'Almirante, I ordered silver and you send me smoke. My compliments, captain. I shall have to look up what you cost now.',
      cs: 'Almirante, objednal jsem stříbro a posíláte mi kouř. Má poklona, kapitáne. Musím se podívat, na kolik jste mi přišel.' },
  ],
  mission07: [
    { id: 'pip', who: 'lookout', when: [at(18)],
      en: 'Three frigates to windward, four miles, line abreast. Midshipman Pip, captain. I\'ve never said that part out loud before.',
      cs: 'Tři fregaty v návětří, čtyři míle, vedle sebe. Hlásí kadet Pip, kapitáne. Tohle jsem ještě nikdy neřekl nahlas.' },
    { id: 'tarr', who: 'bosun', when: [at(34)],
      en: 'He has. To the ship\'s cat, since Tuesday. The cat hasn\'t saluted yet, but she\'s thinking about it.',
      cs: 'Ale řekl. Od úterka to říká lodní kočce. Ještě mu nezasalutovala, ale už o tom přemýšlí.' },
    { id: 'rusk', who: 'mate', when: [at(52)],
      en: 'Three against three, and theirs are heavier. Take the nearest while the other two are still turning. After that it is subtraction.',
      cs: 'Tři proti třem a jejich jsou těžší. Vezměme si tu nejbližší, než se zbylé dvě otočí. Potom už je to odčítání.' },
    { id: 'vega', who: 'agent', when: [at(74)], as: ['De Vega\'s letter, sent ahead by fishing boat', 'De Vegův dopis, poslaný napřed po rybářích'],
      en: 'Captain. You now stand at eleven hundred doubloons, which is more than I gave for my house. Pray regard these three frigates as an estimate.',
      cs: 'Kapitáne, jste už na jedenácti stech dublonech. To je víc, než jsem dal za dům. Ty tři fregaty berte prosím jako předběžný odhad.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 4, 520)],
      en: 'Wide broadsides, no schooling. They fire on the down roll and plough the sea for us. We go on the up, my lovelies. On the up. Wait for it.',
      cs: 'Široké salvy, žádná škola. Pálí, když jde bok dolů, a orají nám moře. My až nahoru, holky moje. Až nahoru. Ještě chvilku.' },
  ],
  mission08: [
    { id: 'hargrove', who: 'gunner', when: [at(17)],
      en: 'De Vega! Hargrove, gunner of the Amity! You owe me nine men!',
      cs: 'De Vego! Hargrove, dělmistr z Amity! Dlužíš mi devět chlapů!' },
    { id: 'vega', who: 'agent', when: [at(27)],
      en: 'The Amity? One moment. Ah, yes. I remember the invoice.',
      cs: 'Amity? Okamžik. Ach ano. Na tu fakturu si vzpomínám.' },
    { id: 'tarr', who: 'bosun', when: [at(46)],
      en: 'Keep our gunner busy, captain, would you. He\'s been polishing the same ball since breakfast, and it was round to begin with.',
      cs: 'Zaměstnejte nám dělmistra, kapitáne. Od snídaně leští pořád tutéž kouli, a ta byla kulatá už předtím.' },
    { id: 'pip', who: 'lookout', when: [at(66)],
      en: 'The courier has set everything she owns, captain. She will be hull down in half an hour. I\'d like to swear, but I\'m on watch.',
      cs: 'Kurýr nese všechno plátno, co má, kapitáne. Do půl hodiny z něj uvidíme jen stěžně. Rád bych zaklel, ale mám službu.' },
    { id: 'hargrove-2', who: 'gunner', when: [flag('e4')],
      en: 'That was his shield. I\'m not done with him, captain. But I\'ll sleep tonight, and that\'s new.',
      cs: 'To byl jeho štít. Ještě jsem s ním neskončil, kapitáne. Ale dneska v noci se vyspím, a to je novinka.' },
  ],
  mission09: [
    { id: 'pip', who: 'lookout', when: [at(38)],
      en: 'Signals, captain. The battery will have our range in four minutes. I recommend we go wide of it, or go now. Midshipman\'s opinion.',
      cs: 'Signály, kapitáne. Za čtyři minuty nás baterie dostane na dostřel. Doporučuju obloukem, nebo hned. Názor kadeta.' },
    { id: 'tarr', who: 'bosun', when: [at(58)],
      en: 'Three decks, and she groans on every one. A new ship complains and an old ship tells you stories. We\'ll be friends by Sunday.',
      cs: 'Tři paluby, a na každé vrže jinak. Nová loď si stěžuje, stará vypráví. Do neděle z nás budou kamarádi.' },
    { id: 'vega', who: 'agent', when: [at(80)], as: ['Don Cristóbal de Vega, from the walls of Cádiz', 'Don Cristóbal de Vega, z cádizských hradeb'],
      en: 'Do come in, captain. I have had a chair put out for you on the mole. It is a long time since anybody cost me sleep.',
      cs: 'Jen dál, kapitáne. Dal jsem Vám na molo postavit židli. Už je to dávno, co mě někdo stál spánek.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 5, 620)],
      en: 'Twenty-eight a side! I ran out of mothers-in-law and had to name them after the whole parish. Margaret has the middle deck, and she\'s in voice.',
      cs: 'Dvacet osm na bok! Tchyně mi došly, tak jsem je pojmenoval po celé farnosti. Markéta velí střední palubě a je při hlase.' },
    { id: 'rusk', who: 'mate', when: [hull(1, 0.6)],
      en: 'We have lost a good third of her, captain. The other two thirds still belong to Albion. I suggest we use them.',
      cs: 'Přišli jsme o dobrou třetinu lodi, kapitáne. Zbylé dvě třetiny pořád patří Albionu. Navrhuji je použít.' },
  ],
  mission10: [
    { id: 'rusk', who: 'mate', when: [at(20)],
      en: 'Two galleons, one ship of the line, two frigates. The galleons cannot turn in time. The other three can. So we begin with the other three.',
      cs: 'Dvě galeony, jedna řadová loď, dvě fregaty. Galeony se včas neotočí. Ty tři ano. Takže začneme těmi třemi.' },
    { id: 'pip', who: 'lookout', when: [at(38)],
      en: 'The galleons sit nine inches below their marks, captain. All of that is silver. I worked it out on the slate, and Mister Rusk checked it and said nothing.',
      cs: 'Galeony mají ponor o devět palců větší, než mají mít, kapitáne. To všechno je stříbro. Spočítal jsem to na tabulce a pan Rusk to zkontroloval a neřekl nic.' },
    { id: 'hargrove', who: 'gunner', when: [near(1, 8, 640)],
      en: 'Grape on the deck and nothing below the waterline. Nobody ever asked me to be careful before. Give the girls a minute, they\'re upset.',
      cs: 'Kartáče na palubu a nic pod čáru ponoru. Opatrnost po mně ještě nikdo nechtěl. Dejte holkám minutu, jsou z toho nesvé.' },
    { id: 'tarr', who: 'bosun', when: [at(64)],
      en: 'Silver\'s poor cargo. It never floats, and neither does the man who hugs it. Pockets empty before you board, lads!',
      cs: 'Stříbro je špatný náklad. Samo neplave a neplave ani ten, kdo ho objímá. Před výsadkem vyprázdnit kapsy, chlapi!' },
    { id: 'vega', who: 'agent', when: [at(96)], as: ['Don Cristóbal de Vega, by signal from Corona', 'Don Cristóbal de Vega, signálem z Corony'],
      en: 'Take the silver, captain. Last night I struck your price out of the ledger. Some things one does not pay for. One sees to them oneself.',
      cs: 'To stříbro si vezměte, kapitáne. Včera v noci jsem Vaši cenu v knize přeškrtl. Za některé věci se neplatí. Ty si člověk obstará sám.' },
  ],
  mission11: [
    { id: 'pip', who: 'lookout', when: [at(44)],
      en: 'Enemy line of four, Corona second, two miles and closing. Acting Lieutenant Pip, captain. The fleet is waiting for your word.',
      cs: 'Nepřátelská linie, čtyři lodě, Corona druhá, dvě míle a blíží se. Úřadující poručík Pip, kapitáne. Flotila čeká na vaše slovo.' },
    { id: 'tarr', who: 'bosun', when: [at(62)],
      en: 'I\'ve taken the horseshoe from under the wheel and nailed it over Hargrove\'s gun. You haven\'t needed it for a good while, captain.',
      cs: 'Tu podkovu jsem sundal zpod kormidla a přibil Hargrovovi nad dělo. Vy už ji nějakou dobu nepotřebujete, kapitáne.' },
    { id: 'vega', who: 'agent', when: [at(82)],
      en: 'Is the gunner of the Amity aboard? Do tell him I kept the white flag. It makes an excellent tablecloth.',
      cs: 'Je na palubě dělmistr z Amity? Vyřiďte mu, že jsem si tu bílou vlajku nechal. Je z ní výborný ubrus.' },
    { id: 'hargrove', who: 'gunner', when: [at(83), near(1, 7, 620)],
      en: 'I see him. Grey coat, quarterdeck, sitting down. I\'ve chalked nine names on nine balls, captain. Take me close enough to read them to him.',
      cs: 'Vidím ho. Šedý kabát, záďová paluba, sedí. Na devět koulí jsem křídou napsal devět jmen, kapitáne. Dovezte mě tak blízko, abych mu je mohl přečíst.' },
    { id: 'hargrove-2', who: 'gunner', when: [{ kind: 'shipSurrendered', shipId: 7 }],
      en: 'Cease fire! He\'s showing white, and we stop. That\'s the difference between us, and I want him to sit there and look at it.',
      cs: 'Zastavit palbu! Ukazuje bílou, tak přestaneme. V tomhle je mezi námi rozdíl a já chci, aby tam seděl a díval se na něj.' },
    { id: 'pip-2', who: 'lookout', when: [{ kind: 'shipSurrendered', shipId: 7 }, at(84)],
      en: 'Enemy flagship has struck, captain. I\'ll log the time as soon as I can see the page. It\'s the smoke.',
      cs: 'Nepřátelská vlajková loď se vzdala, kapitáne. Čas zapíšu, hned jak uvidím na papír. To dělá ten kouř.' },
    { id: 'rusk', who: 'mate', when: [{ kind: 'shipDestroyed', shipId: 7 }],
      en: 'Corona is gone, captain. I have sailed with you since the Swallow, and for once I have nothing to add.',
      cs: 'Corona je pryč, kapitáne. Pluji s vámi od dob Vlaštovky a poprvé nemám co dodat.' },
  ],
}

/** Spouštěče pro misi (id `dlg-<replika>`); nezpomalují hru, jen znějí. */
export const dialogueTriggers = (missionId: string): Trigger[] => (DIALOGUES[missionId] ?? []).map(l => ({
  id: `dlg-${l.id}`, once: true, silent: !VOICED, conditions: l.when,
  actions: [{ kind: 'comm', speaker: l.who, text: l.en, chatter: true, ...(l.as ? { as: l.as[0] } : {}) }],
}))

/** Česká znění pro překladový slovník. */
export const CS_DIALOGUES: Record<string, string> = Object.fromEntries(
  Object.values(DIALOGUES).flat().flatMap(l => [[l.en, l.cs], ...(l.as ? [l.as] : [])]))
