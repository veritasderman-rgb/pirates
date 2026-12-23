/**
 * Volby po misích a jejich následky v dalších misích. Jsou to čistá data:
 * novou volbu stačí připsat sem (a texty do i18n/cs-campaign.ts), aplikuje ji
 * data/prepare.ts a obrazovky ji ukážou samy.
 *
 * Pravidla: žádná možnost není zjevně lepší — každá něco dá a něco vezme.
 * Peníze se vyplácejí jen jednou, protože se každá volba zapisuje napořád.
 * Lodě v následcích se hledají jménem (test hlídá, že v misi jsou). Hlášky
 * nejsou namluvené, proto nemají mluvčího a jméno nesou v textu.
 */
import type { ShipSpec, SimState, Subsystems } from '../sim/types'

/** Úprava jedné lodi scénáře; násobky se vztahují k hodnotám mise. */
export interface ShipPatch {
  ship: string
  dx?: number
  dy?: number
  /** pevnost trupu / síla salvy / přesnost × */
  hull?: number
  gun?: number
  acc?: number
  /** počáteční stav: podíl trupu a subsystémy 0–1 */
  hullLeft?: number
  subsystems?: Partial<Subsystems>
  doctrine?: string
  /** do daného času neudělá nic, pak se probudí s původní doktrínou */
  asleepUntil?: { t: number; text: string }
}

export interface Effect {
  mission: string
  /** odstavec pod briefingem */
  note: string
  ships?: ShipPatch[]
  /** lodě navíc (na konec pole, ať se neposunou id v triggerech) */
  add?: ShipSpec[]
  messages?: { t: number; text: string }[]
  wind?: { dDir?: number; speed?: number }
}

export interface ChoiceOption {
  id: string
  label: string
  desc: string
  /** jednorázově do pokladny */
  coins?: number
  /** zápis do deníku kapitána */
  log: string
  effects: Effect[]
}

export interface Choice {
  id: string
  /** mise, po jejímž vítězství se volba nabídne */
  after: string
  title: string
  text: string
  /** jen když tahle loď padla do rukou hráče (vzdala se, nebo byla obsazena) */
  needsTaken?: string
  options: ChoiceOption[]
}

export const CHOICES: Choice[] = [
  {
    id: 'salazar', after: 'mission03',
    title: 'The captain of the Santa Rosa',
    text: 'Íñigo Salazar, captain of the Santa Rosa, sits in your cabin with his hat on '
      + 'his knees. He knows the approaches to Punta Negra. Rusk wants him questioned '
      + 'tonight. Salazar asks to be put ashore on his word of honour.',
    options: [
      {
        id: 'question', label: 'Question him',
        desc: 'He knows the track the couriers take. The port will hear that he talked and stand to its guns.',
        log: 'You questioned Salazar, captain of the Santa Rosa.',
        effects: [{
          mission: 'mission04',
          note: 'Salazar talked. The couriers\' track is marked on your chart, so the Céfiro '
            + 'has less of a lead. Punta Negra knows it too, and the battery is standing to.',
          ships: [{ ship: 'Céfiro', dx: -300 }, { ship: 'Punta Negra Fortress', gun: 1.3 }],
          messages: [{ t: 32, text: 'Rusk: "Just where Salazar said she would be. The battery is awake as well, captain. I would stay out of its reach."' }],
        }],
      },
      {
        id: 'parole', label: 'Put him ashore on his word',
        desc: 'He will owe you a debt and pay it once. He will also report what he saw.',
        log: 'You put Salazar ashore on his word of honour.',
        effects: [{
          mission: 'mission04',
          note: 'Salazar is back in Punta Negra, and its battery is slow to load for the '
            + 'captain who let him go. He did his duty as well: the Céfiro was warned and '
            + 'left early.',
          ships: [
            { ship: 'Céfiro', dx: 100 },
            { ship: 'Punta Negra Fortress', asleepUntil: { t: 330, text: 'The Punta Negra battery runs out its guns. Salazar has paid his debt.' } },
          ],
          messages: [{ t: 32, text: 'Pip: "No smoke over the fortress, captain. They can see us and they are not loading."' }],
        }],
      },
    ],
  },
  {
    id: 'dispatches', after: 'mission04',
    title: 'The mail from the Céfiro',
    text: 'Among the Céfiro\'s mail is an order for Silas Rourke in de Vega\'s cipher. '
      + 'Tarr can lift a seal without cracking the wax. Thorne wants every sheet on his '
      + 'desk by Friday, unopened.',
    options: [
      {
        id: 'forge', label: 'Rewrite the order and send it on',
        desc: 'Rourke\'s battery will be told to save powder. If he does not trust the wax, he will double the watch.',
        log: 'You sent Rourke a forged order from de Vega.',
        effects: [{
          mission: 'mission05',
          note: 'Your letter reached Bone Island and the battery is saving powder, as '
            + 'ordered. Rourke did not like the look of the wax. He has put his best gunners '
            + 'aboard the Black Surf.',
          ships: [{ ship: 'Bone Island Battery', gun: 0.5 }, { ship: 'Black Surf', gun: 1.12 }],
          messages: [{ t: 36, text: 'Hargrove: "Half charges from that battery, by the sound of it. Somebody over there can read."' }],
        }],
      },
      {
        id: 'deliver', label: 'Send them to Thorne sealed', coins: 80,
        desc: 'The Admiralty pays for whole seals. Rourke will miss his letter and draw his own conclusions.',
        log: 'You sent the Céfiro\'s mail to Thorne unopened.',
        effects: [{
          mission: 'mission05',
          note: 'Thorne was pleased with the seals and sent the Goshawk a draft of his own '
            + 'gunners. Rourke is still waiting for his letter, and his sloops have been '
            + 'careened and re-armed in the meantime.',
          ships: [
            { ship: 'HMS Goshawk', gun: 1.15, acc: 1.1 },
            { ship: 'Vulture', hull: 1.25 }, { ship: 'Sea Serpent', hull: 1.25 },
          ],
          messages: [{ t: 36, text: 'Rusk: "The Goshawk has Thorne\'s own gunners aboard, captain. He does say thank you, in his way."' }],
        }],
      },
    ],
  },
  {
    id: 'rourke', after: 'mission05', needsTaken: 'Black Surf',
    title: 'Silas Rourke in irons',
    text: 'Rourke stands on your deck in irons and asks for nothing. Thorne wants him '
      + 'alive, and a rope is ready at Port Kestrel. Rusk mentions that the Shoal '
      + 'Brotherhood pays its debts, and that Herrera has to pass through its waters.',
    options: [
      {
        id: 'release', label: 'Give him a boat and let him go',
        desc: 'The Brotherhood will owe you one. The Admiralty will not forget it, and it issues the powder.',
        log: 'You let Silas Rourke go.',
        effects: [
          {
            mission: 'mission06',
            note: 'Rourke kept his word. Two nights ago somebody cut the Rayo\'s cables and '
              + 'half her shrouds while she lay at anchor. Nobody in the Shoals knows anything.',
            ships: [{ ship: 'Rayo', subsystems: { rigging: 0.6 } }],
            messages: [{ t: 40, text: 'Pip: "The frigate\'s rigging is knotted together like a fishing net! Rourke\'s lads have been aboard her."' }],
          },
          {
            mission: 'mission07',
            note: 'Thorne has not mentioned Rourke. The powder he sent for the Goshawk is the '
              + 'oldest in the magazine.',
            ships: [{ ship: 'HMS Goshawk', gun: 0.85 }],
          },
          {
            mission: 'mission11',
            note: 'A brig with black sails has been seen off the roadstead. She flies no flag '
              + 'and keeps her distance.',
            messages: [{ t: 60, text: 'Rusk: "Black sails to the south, captain. Rourke has come to see how it ends. He is not shooting at us, so I will call that a friend."' }],
          },
        ],
      },
      {
        id: 'admiralty', label: 'Hand him to the Admiralty', coins: 150,
        desc: 'There is a bounty, and Thorne\'s people know how to ask questions. The Brotherhood will want its own back.',
        log: 'You handed Silas Rourke to the Admiralty.',
        effects: [
          {
            mission: 'mission06',
            note: 'Rourke told Thorne which merchant sells the Trueno her powder. The last '
              + 'delivery was one part coal dust, and Herrera has not found out yet.',
            ships: [{ ship: 'Trueno', gun: 0.85 }],
            messages: [{ t: 40, text: 'Rusk: "Listen to the Trueno, captain. Half her guns cough. Thorne got his money\'s worth out of Rourke."' }],
          },
          {
            mission: 'mission07',
            note: 'The Shoal Brotherhood has sworn to pay you back for Rourke. One of its '
              + 'sloops has been seen in company with the Castillan frigates.',
            add: [{
              classId: 'sloop-pirate', side: 'enemy', name: 'Rourke\'s Debt',
              pos: { x: 4700, y: -300 }, vel: { x: -3, y: 0 }, heading: Math.PI, doctrine: 'attack',
              fireControl: { mode: 'auto', shot: 'round', engaged: false },
              desc: 'A sloop of the Shoal Brotherhood. Castilla is not paying her for this one.',
            }],
            messages: [{ t: 40, text: 'Pip: "Black flag behind the frigates! She has painted Rourke\'s name across her bows."' }],
          },
          {
            mission: 'mission11',
            note: 'Silas Rourke was hanged at Port Kestrel on Monday. He asked that you be told '
              + 'the Brotherhood\'s waters are closed to you.',
          },
        ],
      },
    ],
  },
  {
    id: 'herrera', after: 'mission06',
    title: 'The almirante\'s sword',
    text: 'Almirante Herrera has come aboard without his sword and asked for a chair. He '
      + 'blames de Vega for the silver, for the dead and for the war. Now Albion has an '
      + 'almirante, and Thorne leaves it to you what to do with him.',
    options: [
      {
        id: 'exchange', label: 'Exchange him for our prisoners',
        desc: 'Cádiz holds forty Albion gunners. Herrera would go back to training Castillan ones.',
        log: 'You exchanged Herrera for forty Albion gunners.',
        effects: [
          {
            mission: 'mission07',
            note: 'Forty gunners came home from the cells of Cádiz. The Goshawk and the '
              + 'Swallow signed on every man who could stand.',
            ships: [{ ship: 'HMS Goshawk', gun: 1.2 }, { ship: 'HMS Swallow', gun: 1.2 }],
            messages: [{ t: 26, text: 'Hargrove: "Forty men who sat a year in the dark under Castillan guns. I would not care to be that frigate."' }],
          },
          {
            mission: 'mission09',
            note: 'Herrera drills the gun crews of the Cádiz frigates himself. It shows in '
              + 'their shooting.',
            ships: [{ ship: 'Centinela', acc: 1.15 }, { ship: 'Guardián', acc: 1.15 }],
          },
        ],
      },
      {
        id: 'letter', label: 'Let him write to his king',
        desc: 'He will accuse de Vega in his own hand. De Vega will do a good deal to stop the letter.',
        log: 'You let Herrera write to his king against de Vega.',
        effects: [
          {
            mission: 'mission07',
            note: 'The squadron off Gull Island has come for Herrera as well. De Vega gave his '
              + 'best gun crews to the Tormenta, with orders that the almirante is not to be '
              + 'taken alive.',
            ships: [{ ship: 'Tormenta', gun: 1.12 }],
            messages: [{ t: 26, text: 'Rusk: "The Tormenta is steering for the prison house, captain. They want Herrera quiet."' }],
          },
          {
            mission: 'mission09',
            note: 'Herrera\'s letter has been read aloud in the officers\' mess at Cádiz. The '
              + 'commander of the battery is said to be in no hurry to die for de Vega.',
            ships: [{ ship: 'Cádiz Battery', asleepUntil: { t: 420, text: 'The Cádiz battery opens fire at last. Somebody has replaced its commander.' } }],
          },
        ],
      },
      {
        id: 'ransom', label: 'Ransom him to his family', coins: 200,
        desc: 'They pay quickly and in good silver. He will be back on a quarterdeck just as quickly.',
        log: 'You ransomed Herrera to his family.',
        effects: [{
          mission: 'mission09',
          note: 'Herrera\'s ransom has been spent and Herrera is back at sea. He flies his '
            + 'flag in the Guardián and had her strengthened at his own expense.',
          ships: [{ ship: 'Guardián', hull: 1.1, gun: 1.05 }],
          messages: [{ t: 40, text: 'Herrera, from the Guardián: "Captain! I came to thank you for the loan of a chair."' }],
        }],
      },
    ],
  },
  {
    id: 'cadiz', after: 'mission08',
    title: 'Orders for Cádiz',
    text: 'Thorne\'s order is one line long: be off Cádiz by the new moon. The carpenter '
      + 'asks for four days to stop the Fortuna\'s leaks. De Vega will use every day you '
      + 'give him.',
    options: [
      {
        id: 'sail', label: 'Sail tonight',
        desc: 'Cádiz will not be ready. Neither will the Fortuna.',
        log: 'You sailed for Cádiz at once, with the Fortuna still leaking.',
        effects: [{
          mission: 'mission09',
          note: 'You are off Cádiz three days before anyone expected you. The Centinela has '
            + 'half her crew ashore. The Fortuna has been pumping all the way.',
          ships: [
            { ship: 'Centinela', subsystems: { crew: 0.6, rigging: 0.8 } },
            { ship: 'HMS Fortuna', hullLeft: 0.7 },
          ],
          messages: [{ t: 34, text: 'Pip: "There are boats pulling out to the frigate, full of men! They are still coming back from the taverns!"' }],
        }],
      },
      {
        id: 'refit', label: 'Give the carpenter his four days',
        desc: 'The squadron will be sound. The gate of Cádiz will be ready for it.',
        log: 'You gave the squadron four days to refit before Cádiz.',
        effects: [{
          mission: 'mission09',
          note: 'The Fortuna is dry and the Goshawk has new planking. De Vega spent the same '
            + 'four days heating shot: the battery at the gate has never been better served.',
          ships: [
            { ship: 'HMS Fortuna', hull: 1.06 }, { ship: 'HMS Goshawk', hull: 1.06 },
            { ship: 'Cádiz Battery', gun: 1.3 },
          ],
          messages: [{ t: 34, text: 'Tarr: "Not a drop in the Fortuna\'s well, captain. The carpenter sends his thanks."' }],
        }],
      },
    ],
  },
]

export const choiceById = (id: string): Choice | undefined => CHOICES.find(c => c.id === id)

/** Volba, kterou otevřela tahle vyhraná bitva (nebo null). */
export function choiceAfter(
  missionId: string, ships: readonly Pick<SimState['ships'][number], 'id' | 'surrendered' | 'boarded' | 'destroyed'>[],
  specs: readonly { name: string }[], decided: Readonly<Record<string, string>>,
): Choice | null {
  const c = CHOICES.find(x => x.after === missionId && !decided[x.id])
  if (!c) return null
  if (!c.needsTaken) return c
  // jména ve stavu jsou přeložená → loď se hledá podle pořadí ve scénáři
  const id = specs.findIndex(s => s.name === c.needsTaken) + 1
  const ship = ships.find(s => s.id === id)
  return ship && (ship.surrendered || ship.boarded) && !ship.destroyed ? c : null
}
