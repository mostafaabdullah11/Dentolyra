import { kindGroup, type ImageKind, type PatientImage } from './imagingApi';

/**
 * Full-mouth series mount (Phase 4c), derived from what the record already knows: each intra-oral radiograph's kind
 * and teeth. Nothing is stored: correcting an image's teeth or kind (versioned and audited) moves it.
 *
 * Layout is the usual labial mounting, as if facing the patient: the patient's right on the viewer's left. Seven
 * upper periapical regions, the bitewings of each side, seven lower periapical regions, and a panoramic band.
 */
export type RegionRow = 'upper' | 'bitewing' | 'lower';

export interface MountRegion {
  id: string;
  row: RegionRow;
  label: string;
  /** Teeth this region shows (FDI), used to place periapicals; bitewings go by side. */
  teeth: number[];
  side?: 'right' | 'left';
}

export const MOUNT_REGIONS: MountRegion[] = [
  { id: 'ur-molar', row: 'upper', label: 'Upper right molars', teeth: [18, 17, 16] },
  { id: 'ur-premolar', row: 'upper', label: 'Upper right premolars', teeth: [15, 14] },
  { id: 'ur-canine', row: 'upper', label: 'Upper right canine', teeth: [13, 12] },
  { id: 'u-incisor', row: 'upper', label: 'Upper incisors', teeth: [11, 21] },
  { id: 'ul-canine', row: 'upper', label: 'Upper left canine', teeth: [22, 23] },
  { id: 'ul-premolar', row: 'upper', label: 'Upper left premolars', teeth: [24, 25] },
  { id: 'ul-molar', row: 'upper', label: 'Upper left molars', teeth: [26, 27, 28] },
  { id: 'bw-right', row: 'bitewing', label: 'Right bitewings', teeth: [], side: 'right' },
  { id: 'bw-left', row: 'bitewing', label: 'Left bitewings', teeth: [], side: 'left' },
  { id: 'lr-molar', row: 'lower', label: 'Lower right molars', teeth: [48, 47, 46] },
  { id: 'lr-premolar', row: 'lower', label: 'Lower right premolars', teeth: [45, 44] },
  { id: 'lr-canine', row: 'lower', label: 'Lower right canine', teeth: [43, 42] },
  { id: 'l-incisor', row: 'lower', label: 'Lower incisors', teeth: [41, 31] },
  { id: 'll-canine', row: 'lower', label: 'Lower left canine', teeth: [32, 33] },
  { id: 'll-premolar', row: 'lower', label: 'Lower left premolars', teeth: [34, 35] },
  { id: 'll-molar', row: 'lower', label: 'Lower left molars', teeth: [36, 37, 38] },
];

/** Primary teeth sit where their successors will: 55 → 15, 84 → 44 (so a child's films are mounted too). */
const permanentOf = (t: number) => (t >= 51 ? (Math.floor(t / 10) - 4) * 10 + (t % 10) : t);

const jaccard = (a: readonly number[], b: readonly number[]) => {
  const sa = new Set(a);
  const inter = b.filter((t) => sa.has(t)).length;
  return inter / (sa.size + b.length - inter);
};

/** The region an image belongs in, or null (not an intra-oral radiograph, or no teeth recorded). */
export function regionOf(image: Pick<PatientImage, 'kind' | 'teeth'>): string | null {
  const teeth = [...new Set(image.teeth.map(permanentOf))];
  if (!teeth.length) return null;
  if (image.kind === 'bitewing') {
    const right = teeth.filter((t) => [1, 4].includes(Math.floor(t / 10))).length;
    const left = teeth.length - right;
    return right >= left ? 'bw-right' : 'bw-left';
  }
  if (image.kind !== 'periapical') return null;
  let best: { id: string; score: number } | null = null;
  for (const r of MOUNT_REGIONS) {
    if (r.row === 'bitewing') continue;
    const score = jaccard(r.teeth, teeth);
    if (score > 0 && (!best || score > best.score)) best = { id: r.id, score };
  }
  return best?.id ?? null;
}

const MOUNTABLE: ImageKind[] = ['periapical', 'bitewing', 'panoramic'];
const newestFirst = (a: PatientImage, b: PatientImage) => b.takenOn.localeCompare(a.takenOn) || b.uploadedAt.localeCompare(a.uploadedAt);

export interface MountedRegion {
  region: MountRegion;
  /** The films shown (same date), newest upload first; usually one. */
  shown: PatientImage[];
  /** Every film of this region, newest first (for "earlier films" and comparison). */
  all: PatientImage[];
}

export interface Mount {
  regions: MountedRegion[];
  panoramic: { shown: PatientImage | null; all: PatientImage[] };
  /** Intra-oral radiographs that could not be placed (no teeth recorded). */
  unplaced: PatientImage[];
  /** Dates that have at least one mounted film, newest first. */
  dates: string[];
}

/**
 * Places the radiographs. `date` null shows the newest film(s) of each region (each with its own date); a date shows
 * only the films taken that day, as one series.
 */
export function buildMount(images: readonly PatientImage[], date: string | null): Mount {
  const radiographs = images.filter((i) => MOUNTABLE.includes(i.kind) && i.format !== 'pdf').sort(newestFirst);
  const byRegion = new Map<string, PatientImage[]>();
  const unplaced: PatientImage[] = [];
  const panoramics: PatientImage[] = [];
  for (const img of radiographs) {
    if (img.kind === 'panoramic') {
      panoramics.push(img);
      continue;
    }
    const id = regionOf(img);
    if (!id) unplaced.push(img);
    else byRegion.set(id, [...(byRegion.get(id) ?? []), img]);
  }
  const pick = (all: PatientImage[]) => {
    const day = date ?? all[0]?.takenOn;
    return day ? all.filter((i) => i.takenOn === day) : [];
  };
  const dates = [...new Set([...[...byRegion.values()].flat(), ...panoramics].map((i) => i.takenOn))].sort((a, b) => b.localeCompare(a));
  return {
    regions: MOUNT_REGIONS.map((region) => {
      const all = byRegion.get(region.id) ?? [];
      // Two films of one side taken the same day (molar and premolar bitewings) sit side by side, back teeth outward.
      const shown = pick(all).slice(0, region.row === 'bitewing' ? 2 : 1);
      return { region, shown, all };
    }),
    panoramic: { shown: pick(panoramics)[0] ?? null, all: panoramics },
    unplaced,
    dates,
  };
}

/** Images that show a tooth: those tagged with it, newest first, then panoramics (they show every tooth). */
export function imagesOfTooth(images: readonly PatientImage[], tooth: number) {
  const withTooth = images.filter((i) => i.teeth.includes(tooth) && i.format !== 'pdf' && kindGroup(i.kind) !== 'document').sort(newestFirst);
  const panoramic = images.filter((i) => i.kind === 'panoramic' && !i.teeth.includes(tooth)).sort(newestFirst);
  return { withTooth, panoramic };
}

/** Two images can be compared when both can be drawn in the browser and are not documents. */
export const comparable = (i: PatientImage) => i.viewable && i.format !== 'pdf' && kindGroup(i.kind) !== 'document';

/**
 * The image to compare with by default: of the same group (radiograph or photo) and sharing the most teeth, the
 * same kind first, then the nearest earlier one (or the nearest later one when this is the oldest).
 */
export function compareCandidate(image: PatientImage, images: readonly PatientImage[]): PatientImage | null {
  if (!comparable(image)) return null;
  const others = images.filter((i) => i.id !== image.id && comparable(i) && i.radiograph === image.radiograph);
  const shared = (i: PatientImage) => i.teeth.filter((t) => image.teeth.includes(t)).length;
  const pool = image.teeth.length ? others.filter((i) => shared(i) > 0) : others.filter((i) => i.kind === image.kind);
  if (!pool.length) return null;
  const rank = (i: PatientImage) => [
    i.kind === image.kind ? 0 : 1,
    -shared(i),
    i.takenOn <= image.takenOn ? 0 : 1, // earlier films first
    Math.abs(Date.parse(i.takenOn) - Date.parse(image.takenOn)),
  ];
  return [...pool].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let k = 0; k < ra.length; k++) if (ra[k] !== rb[k]) return ra[k]! - rb[k]!;
    return 0;
  })[0]!;
}

/** Orders a pair as earlier → later (by date taken, then upload time). */
export function inOrder(a: PatientImage, b: PatientImage): [PatientImage, PatientImage] {
  return newestFirst(a, b) <= 0 ? [b, a] : [a, b];
}

export const compareUrl = (patientId: string, a: PatientImage, b: PatientImage) => {
  const [before, after] = inOrder(a, b);
  return `/doctor/patients/${patientId}/images/compare?before=${before.id}&after=${after.id}`;
};
