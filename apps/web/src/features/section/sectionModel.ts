/**
 * From the chart to a cross-section, and the patient-education content (Phase 3d).
 *
 * `stateFromChart` turns the conditions on one tooth (the same replayed chart as the 2D and 3D views) and its
 * periodontal readings into a `SectionState`. `storiesFor` builds what education mode explains: what was found (with
 * the plain-language text of each condition) and, for planned work, the steps of the procedure as a sequence of
 * section states. Wording is demonstration content that needs review by a dentist; nothing here diagnoses.
 */
import type { PerioTooth } from '../../data/endpoints';
import { comma, language } from '../../i18n/language';
import { known } from '../../i18n/text';
import { conditionDef, displaySurfaces, surfaceName, type ActiveCondition } from '../chart/chartModel';
import { SITES } from '../perio/perioModel';
import type { Axis, FillingSpec, PerioSites, Plane, SectionState } from './sectionGeometry';

export function perioSites(t: PerioTooth | null | undefined): PerioSites | null {
  if (!t) return null;
  const any = t.pd.some((v) => v != null) || t.recession.some((v) => v != null) || t.bleeding.some(Boolean);
  return any ? { pd: t.pd, rec: t.recession, bleeding: t.bleeding } : null;
}

const of = (list: readonly ActiveCondition[], code: string, planned?: boolean) =>
  list.filter((a) => a.condition === code && (planned === undefined || (a.status === 'planned') === planned));
const surfacesOf = (items: readonly ActiveCondition[]) => [...new Set(items.flatMap((a) => [...a.surfaces]))].join('');

/** What the tooth looks like now: existing and done work drawn solid, planned work see-through. */
export function stateFromChart(list: readonly ActiveCondition[], perio: PerioSites | null): SectionState {
  const absent = list.some((a) => a.condition === 'missing' || (a.condition === 'extraction' && a.status === 'completed'));
  const implant = of(list, 'implant')[0];
  const pontic = of(list, 'pontic')[0];
  const crown = of(list, 'crown', false)[0] ?? of(list, 'abutment', false)[0] ?? of(list, 'crown', true)[0] ?? of(list, 'abutment', true)[0];
  const state: SectionState = { tooth: 'natural', perio, caries: '', fillings: [], wear: '' };
  if (implant) {
    state.tooth = 'implant';
    state.implant = { stage: 'restored', planned: implant.status === 'planned' };
    if (crown) state.crown = { material: crown.material ?? null };
    return state;
  }
  if (absent || pontic) {
    state.tooth = pontic ? 'pontic' : 'absent';
    if (pontic) state.crown = { material: pontic.material ?? null, planned: pontic.status === 'planned' };
    return state;
  }
  if (list.some((a) => a.condition === 'unerupted')) {
    state.tooth = 'unerupted';
    return state;
  }
  state.caries = surfacesOf(of(list, 'caries'));
  state.wear = surfacesOf(of(list, 'wear'));
  state.fillings = of(list, 'filling').map((a): FillingSpec => ({ surfaces: a.surfaces, material: a.material ?? null, planned: a.status === 'planned' }));
  const sealant = of(list, 'sealant')[0];
  if (sealant) state.sealant = { planned: sealant.status === 'planned' };
  if (crown) state.crown = { material: crown.material ?? null, planned: crown.status === 'planned' };
  const veneer = of(list, 'veneer')[0];
  if (veneer) state.veneer = { material: veneer.material ?? null, planned: veneer.status === 'planned' };
  if (of(list, 'rct', false).length) {
    state.pulp = 'filled';
    state.access = 'filled';
  }
  state.periapical = list.some((a) => a.condition === 'periapical');
  state.fracture = list.some((a) => a.condition === 'fracture');
  return state;
}

/**
 * The plane that shows most of what is charted: surfaces M/D need the mesio-distal section, B/L/C the bucco-lingual.
 * Without a preference: lower molars mesio-distal (both roots and canals), upper molars bucco-lingual through the
 * mesiobuccal and palatal roots, everything else bucco-lingual through the middle.
 */
export function defaultPlane(tooth: number, list: readonly ActiveCondition[]): Plane {
  let md = 0;
  let bl = 0;
  // Planned work counts too: it is what education mode explains.
  for (const a of list) {
    for (const s of a.surfaces) {
      if (s === 'M' || s === 'D') md++;
      if (s === 'B' || s === 'L' || s === 'C') bl++;
    }
  }
  const upper = [1, 2, 5, 6].includes(Math.floor(tooth / 10));
  if (md > bl) return axisPlane(tooth, 'md');
  if (bl > md) return axisPlane(tooth, 'bl');
  return axisPlane(tooth, isMolar(tooth) && !upper ? 'md' : 'bl');
}

const isMolar = (tooth: number) => (tooth >= 51 ? tooth % 10 >= 4 : tooth % 10 >= 6);

/**
 * Default position for an orientation: mesio-distal sections run through the buccal half (near the mesiobuccal and
 * distobuccal probing sites); bucco-lingual sections of molars pass through the mesial root(s), others through the middle.
 */
export function axisPlane(tooth: number, axis: Axis): Plane {
  return axis === 'md' ? { axis, offset: 0.45 } : { axis, offset: isMolar(tooth) ? 0.35 : 0 };
}

/** Plane that shows the given surfaces (for a finding chosen in education mode). */
export function planeFor(tooth: number, surfaces: string, fallback: Plane): Plane {
  const md = [...surfaces].some((s) => s === 'M' || s === 'D');
  const bl = [...surfaces].some((s) => s === 'B' || s === 'L' || s === 'C');
  if (md && !bl) return axisPlane(tooth, 'md');
  if (bl && !md) return axisPlane(tooth, 'bl');
  return fallback;
}

const PERMANENT_NAMES = ['', 'central incisor', 'lateral incisor', 'canine tooth', 'first premolar', 'second premolar', 'first molar', 'second molar', 'wisdom tooth (third molar)'];
const PRIMARY_NAMES = ['', 'central incisor', 'lateral incisor', 'canine tooth', 'first molar', 'second molar'];
const QUADRANT_NAMES: Record<number, string> = { 1: 'upper right', 2: 'upper left', 3: 'lower left', 4: 'lower right' };

/** Plain name for patients, e.g. "lower right first molar", "upper left baby canine tooth". Arabic names the tooth first, then the place. */
export function patientToothName(tooth: number) {
  const q = Math.floor(tooth / 10);
  const primary = q >= 5;
  const where = QUADRANT_NAMES[primary ? q - 4 : q] ?? '';
  const name = (primary ? PRIMARY_NAMES : PERMANENT_NAMES)[tooth % 10] ?? 'tooth';
  if (primary) return `${where} baby ${name}`;
  return language() === 'ar' ? `${name} ${where}` : `${where} ${name}`;
}

export const AXIS_TEXT: Record<Axis, { label: string; hint: string }> = {
  bl: { label: 'Cheek to tongue', hint: 'Bucco-lingual section' },
  md: { label: 'Front to back', hint: 'Mesio-distal section' },
};

/* ---------------- Education content ---------------- */

export interface Step {
  title: string;
  text: string;
  state: SectionState;
  plane?: Plane;
}

export interface Story {
  key: string;
  code: string;
  title: string;
  intro: string;
  steps: Step[];
}

export interface Finding {
  key: string;
  code: string;
  title: string;
  text: string;
  plane: Plane;
  planned: boolean;
}

export interface GumStory {
  /** Readings at the six sites, as recorded (null = not recorded). */
  deepest: { mm: number; site: string } | null;
  bleedingSites: number;
  recorded: number;
  text: string;
}

const MATERIAL_TEXT: Record<string, string> = {
  Composite: 'a tooth-coloured composite',
  Amalgam: 'amalgam (silver-coloured)',
  'Glass ionomer': 'glass ionomer (tooth-coloured, releases fluoride)',
  Temporary: 'a temporary material',
  Zirconia: 'zirconia (a strong ceramic)',
  'Lithium disilicate': 'lithium disilicate (a glass ceramic)',
  'Metal-ceramic': 'metal covered with porcelain',
  'Full metal': 'metal (gold-coloured alloy)',
  Ceramic: 'ceramic',
};

function surfaceWords(tooth: number, surfaces: string) {
  return [...displaySurfaces(tooth, surfaces)].map((l) => known(surfaceName(tooth, l)).toLowerCase()).join(comma());
}

function withoutCondition(base: SectionState, a: ActiveCondition): SectionState {
  const s: SectionState = { ...base, fillings: [...(base.fillings ?? [])] };
  if (a.condition === 'filling') s.fillings = s.fillings!.filter((f) => !(f.planned && f.surfaces === a.surfaces));
  if (a.condition === 'sealant') s.sealant = null;
  if (a.condition === 'crown' || a.condition === 'abutment') s.crown = null;
  if (a.condition === 'veneer') s.veneer = null;
  return s;
}

const minus = (a: string | undefined, b: string) => [...(a ?? '')].filter((c) => !b.includes(c)).join('');

function story(tooth: number, a: ActiveCondition, list: readonly ActiveCondition[], perio: PerioSites | null, plane: Plane): Story | null {
  const current = stateFromChart(list, perio);
  const base = withoutCondition(current, a);
  const key = `${a.condition}-${a.surfaces}-${a.since}`;
  const def = conditionDef(a.condition);
  const material = a.material ? MATERIAL_TEXT[a.material] ?? a.material.toLowerCase() : null;
  const crownPlanned = of(list, 'crown', true)[0] ?? of(list, 'abutment', true)[0];
  const p = planeFor(tooth, a.surfaces, plane);
  const step = (title: string, text: string, state: SectionState, pl: Plane = p): Step => ({ title, text, state, plane: pl });
  if (conditionDef(a.condition)?.scope === 'surface' && !a.surfaces) {
    // Planned in a treatment plan without surfaces yet: explain it, but draw nothing that was not charted.
    return { key, code: a.condition, title: def?.label ?? a.label, intro: def?.plain ?? '', steps: [step('Planned', `${def?.plain ?? ''} The surfaces will be charted at the visit.`, base)] };
  }
  switch (a.condition) {
    case 'filling': {
      const decay = [...a.surfaces].some((l) => (base.caries ?? '').includes(l));
      const prepared: SectionState = { ...base, caries: minus(base.caries, a.surfaces), cavity: a.surfaces };
      const filled: SectionState = { ...prepared, cavity: '', fillings: [...(base.fillings ?? []), { surfaces: a.surfaces, material: a.material ?? null }] };
      return {
        key,
        code: a.condition,
        title: `Filling on the ${surfaceWords(tooth, a.surfaces)} surface${a.surfaces.length > 1 ? 's' : ''}`,
        intro: def?.plain ?? '',
        steps: [
          step('Today', decay ? 'The decayed part is soft. Left alone, decay usually grows deeper towards the pulp.' : 'This part of the tooth needs to be repaired.', base),
          step('Removing the decay', 'After numbing the tooth, the dentist removes the decay and shapes the cavity so the filling stays in place.', prepared),
          step('Placing the filling', `The cavity is filled${material ? ` with ${material}` : ''}, shaped and polished, and your bite is checked.`, filled),
        ],
      };
    }
    case 'sealant':
      return {
        key,
        code: a.condition,
        title: 'Fissure sealant',
        intro: def?.plain ?? '',
        steps: [
          step('Today', 'The deep grooves on the chewing surface trap food and plaque, where decay often starts.', base),
          step('Sealing the grooves', 'The grooves are cleaned and a thin liquid coating is painted on and hardened with a light. Usually no drilling or numbing is needed.', { ...base, sealant: {} }),
        ],
      };
    case 'crown':
    case 'abutment': {
      const prep: SectionState = { ...base, prepared: true, caries: '', fillings: [], crown: { planned: true } };
      return {
        key,
        code: a.condition,
        title: a.condition === 'abutment' ? 'Crown holding a bridge' : 'Crown',
        intro: def?.plain ?? '',
        steps: [
          step('Today', 'The tooth is weakened or heavily restored. A crown covers and protects all of it.', base),
          step('Shaping the tooth', 'After numbing, a thin layer is removed all around so the crown can fit over the tooth.', prep),
          step('Temporary crown', 'A scan or impression is taken. A temporary crown protects the tooth while the crown is made.', { ...prep, crown: { material: 'Temporary' } }),
          step(
            'Fitting the crown',
            `The crown${material ? `, made of ${material},` : ''} is fitted and cemented, and the bite is checked.${a.condition === 'abutment' ? ' It also holds one end of the bridge that replaces the missing tooth next to it.' : ''}`,
            { ...prep, crown: { material: a.material ?? 'Zirconia' } },
          ),
        ],
      };
    }
    case 'veneer':
      return {
        key,
        code: a.condition,
        title: 'Veneer',
        intro: def?.plain ?? '',
        steps: [
          step('Today', 'The front surface of the tooth is changed in shape or colour.', base, { axis: 'bl', offset: 0 }),
          step('Preparing the front', 'A thin layer, often about half a millimetre, is polished from the front surface.', { ...base, veneer: { prepared: true } }, { axis: 'bl', offset: 0 }),
          step('Bonding the veneer', `The veneer${material ? ` (${material})` : ''} is bonded to the front of the tooth.`, { ...base, veneer: { material: a.material ?? null } }, { axis: 'bl', offset: 0 }),
        ],
      };
    case 'rct': {
      const restored: SectionState = { ...base, pulp: 'filled', access: 'filled', caries: '' };
      if (crownPlanned) restored.crown = { material: crownPlanned.material ?? 'Zirconia' };
      return {
        key,
        code: a.condition,
        title: 'Root canal treatment',
        intro: def?.plain ?? '',
        steps: [
          step('Why', 'Root canal treatment is done when the pulp (the nerve and blood vessels inside the tooth) is inflamed or infected.', { ...base, pulp: 'inflamed' }),
          step('Cleaning the canals', 'After numbing, a small opening is made in the top of the tooth, and the canals are cleaned and shaped with fine instruments.', { ...base, pulp: 'cleaned', access: 'open', caries: '' }),
          step('Sealing the canals', 'The cleaned canals are filled and sealed so bacteria cannot get back in.', { ...base, pulp: 'filled', access: 'open', caries: '' }),
          step(
            'Restoring the tooth',
            crownPlanned ? 'The opening is sealed and a crown is placed to protect the tooth.' : 'The opening is sealed with a filling. Back teeth often need a crown afterwards to protect them.',
            restored,
          ),
        ],
      };
    }
    case 'extraction':
      return {
        key,
        code: a.condition,
        title: 'Removing the tooth',
        intro: def?.plain ?? '',
        steps: [
          step('Today', 'Your dentist has planned to remove this tooth.', base),
          step('After removal', 'After numbing, the tooth is gently loosened and removed. A blood clot forms in the socket: this is the start of healing.', { ...base, tooth: 'socket', perio: null }),
          step('Healed', 'Over the following weeks the gum closes and new bone fills the socket, leaving a healed ridge. Ask your dentist about the options for replacing the tooth.', { ...base, tooth: 'absent', perio: null }),
        ],
      };
    case 'implant':
      return {
        key,
        code: a.condition,
        title: 'Implant',
        intro: def?.plain ?? '',
        steps: [
          step('Today', 'There is a gap where the tooth was.', { ...base, tooth: 'absent', perio: null, implant: null }),
          step('Placing the implant', 'Under local anaesthetic, a small titanium screw is placed in the jawbone.', { ...base, tooth: 'implant', perio: null, implant: { stage: 'fixture' } }),
          step('Healing', 'Over a few months the bone grows tightly against the implant and holds it firmly.', { ...base, tooth: 'implant', perio: null, implant: { stage: 'fixture' } }),
          step('Crown on the implant', 'A crown is fixed on the implant. It is cleaned like a natural tooth.', { ...base, tooth: 'implant', perio: null, implant: { stage: 'restored' }, crown: { material: a.material ?? 'Zirconia' } }),
        ],
      };
    case 'pontic':
      return {
        key,
        code: a.condition,
        title: 'Bridge',
        intro: def?.plain ?? '',
        steps: [
          step('Today', 'There is a gap where the tooth was.', { ...base, tooth: 'absent', perio: null, crown: null }),
          step('The bridge', 'A false tooth (pontic) is joined to crowns on the neighbouring teeth. It rests gently on the gum and is cleaned underneath with special floss.', { ...base, tooth: 'pontic', perio: null, crown: { material: a.material ?? 'Zirconia' } }),
        ],
      };
    default:
      return null;
  }
}

/** Everything education mode explains for one tooth. */
export function storiesFor(tooth: number, list: readonly ActiveCondition[], perio: PerioSites | null) {
  const plane = defaultPlane(tooth, list);
  const found: Finding[] = list
    .filter((a) => a.status !== 'planned')
    .map((a) => {
      const def = conditionDef(a.condition);
      const where = a.surfaces ? ` (${surfaceWords(tooth, a.surfaces)})` : '';
      return {
        key: `${a.condition}-${a.surfaces}-${a.since}`,
        code: a.condition,
        title: `${def?.label ?? a.label}${where}`,
        text: def?.plain ?? '',
        plane: planeFor(tooth, a.surfaces, plane),
        planned: false,
      };
    });
  // A plan item without surfaces duplicates a charted planned entry of the same condition: keep the charted one.
  const planned = list
    .filter((a) => a.status === 'planned')
    .filter((a) => a.surfaces || !list.some((b) => b !== a && b.status === 'planned' && b.condition === a.condition && b.surfaces))
    .map((a) => story(tooth, a, list, perio, plane))
    .filter((s): s is Story => !!s);
  return { plane, found, planned, gums: gumStory(tooth, perio) };
}

export function gumStory(tooth: number, perio: PerioSites | null): GumStory | null {
  if (!perio) return null;
  const recorded = perio.pd.filter((v) => v != null).length;
  if (!recorded) return null;
  let deepest: GumStory['deepest'] = null;
  perio.pd.forEach((v, i) => {
    if (v != null && (!deepest || v > deepest.mm)) deepest = { mm: v, site: siteWord(tooth, i) };
  });
  const bleedingSites = perio.bleeding.filter(Boolean).length;
  const d = deepest as GumStory['deepest'];
  const facts = [
    d ? `Deepest reading here: ${d.mm} mm (${d.site}).` : null,
    bleedingSites ? `Bleeding when measured at ${bleedingSites} of 6 sites.` : 'No bleeding when measured.',
  ].filter(Boolean);
  return {
    deepest: d,
    bleedingSites,
    recorded,
    text: `Healthy gums fit snugly around the tooth: the space between gum and tooth is usually 1 to 3 mm deep and does not bleed when it is measured. ${facts.join(' ')}`,
  };
}

function siteWord(tooth: number, i: number) {
  const upper = [1, 2, 5, 6].includes(Math.floor(tooth / 10));
  const inner = upper ? 'palatal' : 'lingual';
  return ({ DB: 'distobuccal', B: 'buccal', MB: 'mesiobuccal', DL: `disto${inner}`, L: inner, ML: `mesio${inner}` } as const)[SITES[i]!];
}
