/**
 * Český překlad voleb mezi misemi (data/choices.ts) a obrazovek po bitvě:
 * rozbor, kořist, flotila, lodní deník. Klíč = přesné anglické znění; úplnost
 * hlídá tests/i18n.test.ts.
 */
export const CS_CAMPAIGN: Record<string, string> = {
  // ---------- rozbor, kořist, flotila ----------
  'Since you last put to sea': 'Co se mezitím změnilo',
  'What decided it': 'Co rozhodlo',
  'Broadsides fired': 'Vypálené salvy',
  'Round shot': 'Plné koule',
  'Chain shot': 'Řetězové koule',
  'Grape shot': 'Kartáče',
  '{h} of {n} hit ({p} %)': 'zásahů {h} z {n} ({p} %)',
  'Raking hits': 'Podélné zásahy',
  '{a} given, {b} taken': 'dal {a}, dostal {b}',
  'Weather gage held': 'V návětří cíle',
  '{a} of {b} ({p} %)': '{a} z {b} ({p} %)',
  'Worst single blow': 'Největší rána',
  '{h} % hull, {c} % crew': '{h} % trupu, {c} % posádky',
  'hull {p} %': 'trup {p} %',
  'You won without firing a gun.': 'Vyhrál jsi bez jediného výstřelu.',
  '{n} of your balls ran the length of an enemy ship, where each does double damage. You took {m} that way.':
    'Podélných zásahů jsi dal {n} a každý z nich ničí dvojnásob. Sám jsi jich dostal {m}.',
  '{n} of your balls ran the length of an enemy ship, where each does double damage. You took none that way.':
    'Podélných zásahů jsi dal {n} a každý z nich ničí dvojnásob. Sám jsi nedostal žádný.',
  '{h} of your balls hit home. Only {m} of theirs hit you.':
    'Nepříteli jsi dal {h} zásahů a on tobě jen {m}.',
  'Your boarding parties settled it. Ships taken: {n}.': 'Rozhodl výsadek. Obsazené lodě: {n}.',
  'The squadron did {p} % of the damage while you kept the enemy busy.':
    'Eskadra způsobila {p} % škod, zatímco nepřítel měl plné ruce práce s tebou.',
  'Your own ship did {p} % of the damage to the enemy.': 'Tvoje vlastní loď způsobila {p} % všech škod na nepříteli.',
  'You held the weather gage for {p} % of the fight, and your shot flew truer for it.':
    'Po {p} % boje jsi měl návětří, a proto ti salvy líp seděly.',
  '{p} % of your shot hit, from {d} m on average.': 'Trefilo {p} % tvých koulí, průměrně ze vzdálenosti {d} m.',
  'It was close: you finished with {p} % of the hull.': 'Bylo to těsné: skončil jsi s {p} % trupu.',
  '{h} hits out of {n} shots were enough.': 'Stačilo na to {h} zásahů z {n} ran.',
  'The rocks took {p} % of your hull. Steer round the shoals in several short legs and leave them a wider berth.':
    'O skály jsi přišel o {p} % trupu. Mělčiny objížděj na víc kratších úseků a s větším odstupem.',
  'Your ship was fit to fight, but the prey got away. Cut across her course instead of following her wake, and fire chain shot at her sails first.':
    'Tvoje loď byla v pořádku, ale kořist ti ujela. Nadjeď jí do cesty, místo abys plul za ní, a nejdřív jí řetězovými koulemi potrhej plachty.',
  'Your ship was fit to fight, but the convoy was gone. Stay between the merchantmen and the pirates and take the nearest attacker first.':
    'Tvoje loď byla v pořádku, ale konvoj ne. Drž se mezi kupci a piráty a nejdřív se pusť do nejbližšího útočníka.',
  'The enemy took your ship by boarding. Keep away from ships full of men, or thin their crews with grape shot before they close.':
    'Nepřítel tvou loď obsadil. Od lodí s početnou posádkou se drž dál, nebo jim ji prořeď kartáči, než se přiblíží.',
  '{m} of the {n} balls that hit you ran the length of the ship. Within gun range, never point your bow or stern at an enemy for long.':
    'Dostal jsi {n} zásahů, z toho podélných {m}. Na dostřel nepříteli dlouho neukazuj příď ani záď.',
  'The worst blow came from {s}: {p} % of the hull at once. Stay off her beam and come at her from ahead or astern.':
    'Nejhorší ránu ti dala loď {s}: {p} % trupu naráz. Neplav jí po boku a jdi na ni zepředu nebo zezadu.',
  'The worst blow took {p} % of the hull, from several ships at once. Fight at the edge of their line, not in the middle.':
    'Nejhorší rána stála {p} % trupu a pálilo při ní víc lodí naráz. Bojuj na kraji jejich sestavy, ne uprostřed.',
  'Your broadsides never fired. Bring the enemy onto your beam and give the order, or let AUTO fire for you.':
    'Boční děla ani jednou nevystřelila. Dostaň nepřítele na bok a dej povel k palbě, nebo nech střílet AUTO.',
  'The enemy was to windward of you for {p} % of the fight. Get upwind of them first and your shot will fly truer.':
    'Po {p} % boje měl návětří nepřítel. Dostaň se nejdřív na jeho návětrnou stranu a salvy ti budou líp sedět.',
  'Only {p} % of your shot hit, from {d} m on average. Hold your fire until you are closer.':
    'Trefilo jen {p} % tvých koulí, průměrně ze vzdálenosti {d} m. S palbou počkej, až budeš blíž.',
  'You fired {n} broadsides in {t} min of fighting. Keep the enemy on your beam, or let AUTO fire for you.':
    'Za {t} min boje jsi vypálil jen {n} salv. Drž nepřítele po boku, nebo nech pálit AUTO.',
  'You hit with {h} of {n} shots and the enemy outlasted you. Pick one ship, slow her with chain shot and finish her before you turn to the next.':
    'Trefil jsi {h} z {n} ran a nepřítel vydržel déle. Vyber si jednu loď, zpomal ji řetězovými koulemi a dodělej ji, než se pustíš do další.',
  'Captured ships': 'Obsazené lodě',
  'Too lightly armed for your fleet.': 'Do flotily má málo děl.',
  'Take into the fleet': 'Vzít do flotily',
  'Take her and sell {s} (+{c} 🪙)': 'Vzít místo lodi {s} (+{c} 🪙)',
  'Sell (+{c} 🪙)': 'Prodat (+{c} 🪙)',
  'sold for {c} 🪙': 'prodaná za {c} 🪙',
  'joined your fleet': 'zařazená do flotily',
  'A ship in your fleet can sail with you to squadron battles. She fights below her full strength, and repairs cost money. Ships you leave undecided are sold.':
    'Loď z flotily s tebou může do bitev, kde pluje celá eskadra. Bojuje jen zčásti své síly a opravy něco stojí. O čem nerozhodneš, to se prodá.',
  '✔ Sails with you': '✔ Pluje s tebou',
  'Take her along': 'Vzít s sebou',
  'Repair ({c} 🪙)': 'Opravit ({c} 🪙)',
  'Captured ships ({n} of {m})': 'Zajaté lodě ({n} z {m})',
  'None yet. Board an enemy ship and win the battle, and you can keep her.':
    'Zatím žádná. Obsaď nepřátelskou loď, vyhraj bitvu a můžeš si ji nechat.',
  'One of them can sail with you to squadron battles. If she sinks, she is gone.':
    'Jedna z nich s tebou může do bitev, kde pluje celá eskadra. Když se potopí, je pryč.',
  'Captain\'s log': 'Lodní deník',
  'After: {a}. Felt in: {b}.': 'Po misi {a}. Projeví se: {b}.',
  'Your decisions between missions will be written here.': 'Sem se zapíše, jak ses mezi misemi rozhodl.',
  'Ship from your fleet': 'Loď z tvé flotily',
  'Too badly damaged to sail. Repair her in port.': 'Je moc poškozená, nevypluje. Oprav ji v přístavu.',
  'You are replaying the battle in which you took her.': 'Opakuješ bitvu, ve které jsi ji zajal.',
  'She sails with you under a prize crew. Tap to leave her in port.':
    'Pluje s tebou s kořistní posádkou. Klepnutím ji necháš v přístavu.',
  'Stays in port. Tap to take her along.': 'Zůstává v přístavu. Klepnutím ji vezmeš s sebou.',
  'A prize from your own fleet, sailed by a prize crew.': 'Kořist z tvé flotily s kořistní posádkou.',
  '{s} came home with you.': '{s} se vrátila s tebou.',
  '{s} is lost.': '{s} je ztracená.',

  // ---------- volby ----------
  'The captain of the Santa Rosa': 'Kapitán ze Santa Rosy',
  'Íñigo Salazar, captain of the Santa Rosa, sits in your cabin with his hat on his knees. He knows the approaches to Punta Negra. Rusk wants him questioned tonight. Salazar asks to be put ashore on his word of honour.':
    'Íñigo Salazar, kapitán Santa Rosy, sedí ve tvé kajutě s kloboukem na kolenou. Zná přístupy k Punta Negře. Rusk ho chce vyslechnout ještě dnes v noci. Salazar žádá, abys ho vysadil na břeh na čestné slovo.',
  'Question him': 'Vyslechnout ho',
  'He knows the track the couriers take. The port will hear that he talked and stand to its guns.':
    'Ví, kudy kurýři jezdí. V přístavu se dozvědí, že mluvil, a postaví se k dělům.',
  'You questioned Salazar, captain of the Santa Rosa.': 'Vyslechl jsi Salazara, kapitána Santa Rosy.',
  'Salazar talked. The couriers\' track is marked on your chart, so the Céfiro has less of a lead. Punta Negra knows it too, and the battery is standing to.':
    'Salazar promluvil. Trasu kurýrů máš zakreslenou v mapě, takže Céfiro má menší náskok. V Punta Negře to vědí taky a baterie stojí v pohotovosti.',
  'Rusk: "Just where Salazar said she would be. The battery is awake as well, captain. I would stay out of its reach."':
    'Rusk: „Přesně tam, kde Salazar říkal. Baterie je ale taky vzhůru, kapitáne. Držel bych se jí z dostřelu."',
  'Put him ashore on his word': 'Vysadit ho na čestné slovo',
  'He will owe you a debt and pay it once. He will also report what he saw.':
    'Bude ti dlužit a jednou to splatí. Taky ale nahlásí, co viděl.',
  'You put Salazar ashore on his word of honour.': 'Vysadil jsi Salazara na břeh na čestné slovo.',
  'Salazar is back in Punta Negra, and its battery is slow to load for the captain who let him go. He did his duty as well: the Céfiro was warned and left early.':
    'Salazar je zpátky v Punta Negře a tamní baterie s nabíjením nespěchá, když jde o kapitána, který ho pustil. Povinnost ale splnil taky: Céfiro dostal varování a vyplul dřív.',
  'The Punta Negra battery runs out its guns. Salazar has paid his debt.':
    'Baterie v Punta Negře vysunuje děla. Salazar svůj dluh splatil.',
  'Pip: "No smoke over the fortress, captain. They can see us and they are not loading."':
    'Pip: „Nad pevností ani obláček kouře, kapitáne. Vidí nás a nenabíjejí."',
  'The mail from the Céfiro': 'Pošta z Céfira',
  'Among the Céfiro\'s mail is an order for Silas Rourke in de Vega\'s cipher. Tarr can lift a seal without cracking the wax. Thorne wants every sheet on his desk by Friday, unopened.':
    'V poště z Céfira je i rozkaz pro Silase Rourka, psaný de Vegovou šifrou. Tarr umí sejmout pečeť, aniž by vosk praskl. Thorne chce mít do pátku na stole každý list, a neotevřený.',
  'Rewrite the order and send it on': 'Rozkaz přepsat a poslat dál',
  'Rourke\'s battery will be told to save powder. If he does not trust the wax, he will double the watch.':
    'Rourkova baterie dostane příkaz šetřit prachem. Pokud se mu vosk nebude zdát, zdvojí hlídky.',
  'You sent Rourke a forged order from de Vega.': 'Poslal jsi Rourkovi padělaný rozkaz od de Vegy.',
  'Your letter reached Bone Island and the battery is saving powder, as ordered. Rourke did not like the look of the wax. He has put his best gunners aboard the Black Surf.':
    'Dopis na Kostivý ostrov dorazil a baterie šetří prachem, jak má nařízeno. Rourkovi se ale vosk nelíbil. Nejlepší dělostřelce si vzal na Černý příboj.',
  'Hargrove: "Half charges from that battery, by the sound of it. Somebody over there can read."':
    'Hargrove: „Ta baterie pálí poloviční náplně, podle zvuku. Někdo tam umí číst."',
  'Send them to Thorne sealed': 'Poslat všechno Thornovi zapečetěné',
  'The Admiralty pays for whole seals. Rourke will miss his letter and draw his own conclusions.':
    'Za neporušené pečeti admiralita platí. Rourkovi bude dopis chybět a něco si z toho vyvodí.',
  'You sent the Céfiro\'s mail to Thorne unopened.': 'Poslal jsi poštu z Céfira Thornovi neotevřenou.',
  'Thorne was pleased with the seals and sent the Goshawk a draft of his own gunners. Rourke is still waiting for his letter, and his sloops have been careened and re-armed in the meantime.':
    'Thorna pečeti potěšily a poslal na Ostříže několik vlastních dělostřelců. Rourke na dopis pořád čeká a šalupy si mezitím nechal vyspravit a přezbrojit.',
  'Rusk: "The Goshawk has Thorne\'s own gunners aboard, captain. He does say thank you, in his way."':
    'Rusk: „Na Ostříži jsou Thornovi vlastní dělostřelci, kapitáne. On děkovat umí, jen po svém."',
  'Silas Rourke in irons': 'Silas Rourke v železech',
  'Rourke stands on your deck in irons and asks for nothing. Thorne wants him alive, and a rope is ready at Port Kestrel. Rusk mentions that the Shoal Brotherhood pays its debts, and that Herrera has to pass through its waters.':
    'Rourke stojí na tvé palubě v železech a o nic neprosí. Thorne ho chce živého a v Poštolčím přístavu už visí provaz. Rusk poznamenal, že Bratrstvo Mělčiny své dluhy platí a že Herrera musí plout jeho vodami.',
  'Give him a boat and let him go': 'Dát mu člun a pustit ho',
  'The Brotherhood will owe you one. The Admiralty will not forget it, and it issues the powder.':
    'Bratrstvo ti bude dlužit. Admiralita si to bude pamatovat, a prach přiděluje ona.',
  'You let Silas Rourke go.': 'Pustil jsi Silase Rourka.',
  'Rourke kept his word. Two nights ago somebody cut the Rayo\'s cables and half her shrouds while she lay at anchor. Nobody in the Shoals knows anything.':
    'Rourke dodržel slovo. Předevčírem v noci někdo přeřezal Rayu na kotvě lana a k tomu půlku úponů. V Mělčině nikdo nic neví.',
  'Pip: "The frigate\'s rigging is knotted together like a fishing net! Rourke\'s lads have been aboard her."':
    'Pip: „Ta fregata má ráhnoví svázané jako rybářskou síť! Byli u ní Rourkovi chlapi!"',
  'Thorne has not mentioned Rourke. The powder he sent for the Goshawk is the oldest in the magazine.':
    'Thorne se o Rourkovi nezmínil. Prach, který poslal na Ostříže, je nejstarší z celého skladu.',
  'A brig with black sails has been seen off the roadstead. She flies no flag and keeps her distance.':
    'U rejdy někdo zahlédl brigu s černými plachtami. Vlajku nemá a drží se stranou.',
  'Rusk: "Black sails to the south, captain. Rourke has come to see how it ends. He is not shooting at us, so I will call that a friend."':
    'Rusk: „Na jihu černé plachty, kapitáne. Rourke se přijel podívat, jak to dopadne. Na nás nestřílí, tak ho počítám mezi přátele."',
  'Hand him to the Admiralty': 'Předat ho admiralitě',
  'There is a bounty, and Thorne\'s people know how to ask questions. The Brotherhood will want its own back.':
    'Je na něj vypsaná odměna a Thornovi lidé se umějí ptát. Bratrstvo ti to bude chtít vrátit.',
  'You handed Silas Rourke to the Admiralty.': 'Předal jsi Silase Rourka admiralitě.',
  'Rourke told Thorne which merchant sells the Trueno her powder. The last delivery was one part coal dust, and Herrera has not found out yet.':
    'Rourke prozradil Thornovi, od koho Trueno kupuje prach. V poslední dodávce je přimíchané uhlí a Herrera o tom zatím neví.',
  'Rusk: "Listen to the Trueno, captain. Half her guns cough. Thorne got his money\'s worth out of Rourke."':
    'Rusk: „Slyšíte Trueno, kapitáne? Půlka děl jen prská. Thorne z Rourka dostal, za co zaplatil."',
  'The Shoal Brotherhood has sworn to pay you back for Rourke. One of its sloops has been seen in company with the Castillan frigates.':
    'Bratrstvo Mělčiny přísahalo, že ti Rourka oplatí. Jednu z jeho šalup viděli plout s castillskými fregatami.',
  'Rourke\'s Debt': 'Rourkův dluh',
  'A sloop of the Shoal Brotherhood. Castilla is not paying her for this one.':
    'Šalupa Bratrstva Mělčiny. Za tuhle bitvu jí Castilla neplatí.',
  'Pip: "Black flag behind the frigates! She has painted Rourke\'s name across her bows."':
    'Pip: „Za fregatami je černá vlajka! Na přídi má namalované Rourkovo jméno!"',
  'Silas Rourke was hanged at Port Kestrel on Monday. He asked that you be told the Brotherhood\'s waters are closed to you.':
    'Silase Rourka oběsili v pondělí v Poštolčím přístavu. Nechal ti vzkázat, že do vod Bratrstva už nesmíš.',
  'The almirante\'s sword': 'Almirantův kord',
  'Almirante Herrera has come aboard without his sword and asked for a chair. He blames de Vega for the silver, for the dead and for the war. Now Albion has an almirante, and Thorne leaves it to you what to do with him.':
    'Almirante Herrera přišel na palubu bez kordu a požádal o židli. Za stříbro, za mrtvé i za válku viní de Vegu. Albion má teď almiranta a Thorne nechává na tobě, co s ním.',
  'Exchange him for our prisoners': 'Vyměnit ho za naše zajatce',
  'Cádiz holds forty Albion gunners. Herrera would go back to training Castillan ones.':
    'V Cádizu drží čtyřicet albionských dělostřelců. Herrera by se vrátil cvičit ty castillské.',
  'You exchanged Herrera for forty Albion gunners.': 'Vyměnil jsi Herreru za čtyřicet albionských dělostřelců.',
  'Forty gunners came home from the cells of Cádiz. The Goshawk and the Swallow signed on every man who could stand.':
    'Z cádizských cel se vrátilo čtyřicet dělostřelců. Ostříž a Vlaštovka vzaly na palubu každého, kdo se udržel na nohou.',
  'Hargrove: "Forty men who sat a year in the dark under Castillan guns. I would not care to be that frigate."':
    'Hargrove: „Čtyřicet chlapů, co rok seděli potmě pod castillskými děly. V kůži té fregaty bych být nechtěl."',
  'Herrera drills the gun crews of the Cádiz frigates himself. It shows in their shooting.':
    'Herrera sám cvičí dělostřelce na cádizských fregatách. Na střelbě je to znát.',
  'Let him write to his king': 'Nechat ho napsat králi',
  'He will accuse de Vega in his own hand. De Vega will do a good deal to stop the letter.':
    'Vlastní rukou obviní de Vegu. Ten udělá hodně pro to, aby dopis nedošel.',
  'You let Herrera write to his king against de Vega.': 'Nechal jsi Herreru napsat králi proti de Vegovi.',
  'The squadron off Gull Island has come for Herrera as well. De Vega gave his best gun crews to the Tormenta, with orders that the almirante is not to be taken alive.':
    'Eskadra u Rackova ostrova si jde i pro Herreru. De Vega dal na Tormentu své nejlepší dělostřelce a rozkaz, že almirante nesmí padnout do rukou živý.',
  'Rusk: "The Tormenta is steering for the prison house, captain. They want Herrera quiet."':
    'Rusk: „Tormenta míří k domu, kde Herreru držíme, kapitáne. Chtějí, aby mlčel."',
  'Herrera\'s letter has been read aloud in the officers\' mess at Cádiz. The commander of the battery is said to be in no hurry to die for de Vega.':
    'Herrerův dopis se v Cádizu předčítal v důstojnické jídelně. Velitel baterie prý s umíráním za de Vegu nijak nespěchá.',
  'The Cádiz battery opens fire at last. Somebody has replaced its commander.':
    'Cádizská baterie konečně zahájila palbu. Někdo vyměnil jejího velitele.',
  'Ransom him to his family': 'Nechat ho vykoupit rodinou',
  'They pay quickly and in good silver. He will be back on a quarterdeck just as quickly.':
    'Zaplatí rychle a dobrým stříbrem. Stejně rychle bude Herrera zase velet lodi.',
  'You ransomed Herrera to his family.': 'Nechal jsi Herreru vykoupit rodinou.',
  'Herrera\'s ransom has been spent and Herrera is back at sea. He flies his flag in the Guardián and had her strengthened at his own expense.':
    'Herrerovo výkupné je utracené a Herrera zpátky na moři. Vlajku má na Guardiánu, který nechal za vlastní peníze vyztužit.',
  'Herrera, from the Guardián: "Captain! I came to thank you for the loan of a chair."':
    'Herrera z Guardiánu: „Kapitáne! Přišel jsem poděkovat za půjčenou židli."',
  'Orders for Cádiz': 'Rozkaz do Cádizu',
  'Thorne\'s order is one line long: be off Cádiz by the new moon. The carpenter asks for four days to stop the Fortuna\'s leaks. De Vega will use every day you give him.':
    'Thornův rozkaz má jeden řádek: do novoluní být u Cádizu. Tesař žádá čtyři dny, aby utěsnil Fortunu. De Vega využije každý den, který mu dáš.',
  'Sail tonight': 'Vyplout dnes v noci',
  'Cádiz will not be ready. Neither will the Fortuna.': 'Cádiz nebude připravený. Fortuna taky ne.',
  'You sailed for Cádiz at once, with the Fortuna still leaking.':
    'Vyplul jsi k Cádizu hned, i když do Fortuny teklo.',
  'You are off Cádiz three days before anyone expected you. The Centinela has half her crew ashore. The Fortuna has been pumping all the way.':
    'Jsi u Cádizu o tři dny dřív, než tě kdo čekal. Centinela má půlku posádky na břehu. Na Fortuně se celou cestu pumpovalo.',
  'Pip: "There are boats pulling out to the frigate, full of men! They are still coming back from the taverns!"':
    'Pip: „K té fregatě veslují čluny plné chlapů! Teprve se vracejí z hospod!"',
  'Give the carpenter his four days': 'Dát tesaři jeho čtyři dny',
  'The squadron will be sound. The gate of Cádiz will be ready for it.':
    'Eskadra bude v pořádku. Brána Cádizu na ni bude připravená.',
  'You gave the squadron four days to refit before Cádiz.':
    'Dal jsi eskadře čtyři dny na opravy, než vyplula k Cádizu.',
  'The Fortuna is dry and the Goshawk has new planking. De Vega spent the same four days heating shot: the battery at the gate has never been better served.':
    'Do Fortuny neteče a Ostříž má nové obšití. De Vega strávil tytéž čtyři dny u pecí na žhavé koule: baterie u brány nikdy neměla lepší obsluhu.',
  'Tarr: "Not a drop in the Fortuna\'s well, captain. The carpenter sends his thanks."':
    'Tarr: „Ve Fortuně není ani kapka, kapitáne. Tesař děkuje."',
}
