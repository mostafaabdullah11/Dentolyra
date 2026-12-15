import type { Pt } from './viewTransform';

/**
 * Measurements and notes over an image (Phase 4b). Points are in pixels of the stored image (before any display
 * rotation). Millimetres are shown only when the image is calibrated: by a line the dentist drew over an object of
 * known size, or else by the pixel spacing in the DICOM file. Uncalibrated lengths stay in pixels and say so.
 */

export type AnnotationType = 'length' | 'angle' | 'boneLevel' | 'arrow' | 'note';

export interface AnnotationItem {
  id: string;
  type: AnnotationType;
  points: Pt[];
  text?: string | null;
  tooth?: number | null;
}

export interface Calibration {
  line: [Pt, Pt];
  knownMm: number;
  /** Worked out by the server from the line and the known length. */
  mmPerPixel?: number;
}

export interface AnnotationContent {
  calibration: Calibration | null;
  items: AnnotationItem[];
}

export const EMPTY_CONTENT: AnnotationContent = { calibration: null, items: [] };

export const POINTS: Record<AnnotationType | 'calibrate', number> = { length: 2, angle: 3, boneLevel: 3, arrow: 2, note: 1, calibrate: 2 };

export const TOOL_INFO: Record<AnnotationType | 'calibrate', { label: string; steps: string[] }> = {
  length: { label: 'Length', steps: ['Click the start', 'Click the end'] },
  angle: { label: 'Angle', steps: ['Click the end of the first arm', 'Click the vertex', 'Click the end of the second arm'] },
  boneLevel: { label: 'Bone level', steps: ['Click the cemento-enamel junction', 'Click the bone crest', 'Click the root apex'] },
  arrow: { label: 'Arrow note', steps: ['Click where the note starts', 'Click what it points at'] },
  note: { label: 'Note', steps: ['Click where the note goes'] },
  calibrate: { label: 'Calibrate', steps: ['Click one end of an object of known size', 'Click its other end'] },
};

/** Millimetres per pixel along x (columns) and y (rows), and where it came from. */
export interface Scale {
  mmX: number;
  mmY: number;
  source: 'line' | 'file';
  label: string;
}

/**
 * The scale to measure with. A drawn calibration wins over the file's pixel spacing, because detector spacing does not
 * include the magnification of the projection.
 */
export function resolveScale(content: AnnotationContent, fileSpacing: [number, number] | null): Scale | null {
  const c = content.calibration;
  if (c) {
    const px = dist(c.line[0], c.line[1]);
    const mm = c.mmPerPixel ?? (px > 0 ? c.knownMm / px : 0);
    if (mm > 0) return { mmX: mm, mmY: mm, source: 'line', label: `Calibrated on a known length of ${fmt(c.knownMm)} mm` };
  }
  if (fileSpacing && fileSpacing[0] > 0 && fileSpacing[1] > 0)
    return { mmX: fileSpacing[1], mmY: fileSpacing[0], source: 'file', label: 'Pixel spacing from the file (at the detector, without magnification)' };
  return null;
}

export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Physical vector (mm when scaled, px otherwise). */
const vec = (a: Pt, b: Pt, s: Scale | null): Pt => [(b[0] - a[0]) * (s?.mmX ?? 1), (b[1] - a[1]) * (s?.mmY ?? 1)];
const len = (v: Pt) => Math.hypot(v[0], v[1]);

const fmt = (n: number, digits = 1) => n.toFixed(digits).replace(/\.0+$/, '');

export interface Measured {
  /** Short value for the label on the image, e.g. "9.8 mm". */
  value: string;
  /** Longer explanation for the list, e.g. "32% of the root length · middle third". */
  detail?: string;
  /** True when a length is in pixels because the image is not calibrated. */
  uncalibrated?: boolean;
  numbers: Record<string, number>;
}

export function lengthOf(a: Pt, b: Pt, s: Scale | null) {
  return len(vec(a, b, s));
}

/** The angle at the vertex (points[1]) in degrees, 0–180, measured in physical space when the spacing differs by axis. */
export function angleOf(p: Pt[], s: Scale | null) {
  const u = vec(p[1]!, p[0]!, s);
  const v = vec(p[1]!, p[2]!, s);
  const c = (u[0] * v[0] + u[1] * v[1]) / (len(u) * len(v) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/**
 * Radiographic bone level from three points: cemento-enamel junction (CEJ), bone crest and apex. The loss is the
 * crest's distance from the CEJ along the root axis (CEJ → apex), as a share of the root length. A ratio needs no
 * calibration, so it stays valid on magnified images.
 */
export function boneLevelOf(p: Pt[], s: Scale | null) {
  const axis = vec(p[0]!, p[2]!, s);
  const root = len(axis);
  const crest = vec(p[0]!, p[1]!, s);
  const along = root > 0 ? (crest[0] * axis[0] + crest[1] * axis[1]) / root : 0;
  const loss = Math.max(0, Math.min(root, along));
  const percent = root > 0 ? (loss / root) * 100 : 0;
  const third = percent < 100 / 3 ? 'coronal third' : percent < 200 / 3 ? 'middle third' : 'apical third';
  return { percent, third, loss, root };
}

export function measure(item: AnnotationItem, s: Scale | null): Measured {
  switch (item.type) {
    case 'length': {
      const l = lengthOf(item.points[0]!, item.points[1]!, s);
      return s ? { value: `${fmt(l)} mm`, numbers: { mm: l } } : { value: `${Math.round(l)} px`, detail: 'Not calibrated: pixels, not millimetres', uncalibrated: true, numbers: { px: l } };
    }
    case 'angle': {
      const a = angleOf(item.points, s);
      return { value: `${fmt(a)}°`, numbers: { degrees: a } };
    }
    case 'boneLevel': {
      const b = boneLevelOf(item.points, s);
      const mm = s ? ` · ${fmt(b.loss)} of ${fmt(b.root)} mm` : '';
      return { value: `${Math.round(b.percent)}%`, detail: `Bone loss ${Math.round(b.percent)}% of the root length, ${b.third}${mm}`, numbers: { percent: b.percent } };
    }
    default:
      return { value: item.text ?? '', numbers: {} };
  }
}

export function itemTitle(item: AnnotationItem) {
  const base = TOOL_INFO[item.type].label;
  return item.tooth ? `${base} · tooth ${item.tooth}` : base;
}

let counter = 0;
export const newId = () => `m${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Canonical form for comparing a working copy with what was saved (ids and order included). */
export function sameContent(a: AnnotationContent, b: AnnotationContent) {
  const norm = (c: AnnotationContent) =>
    JSON.stringify({
      calibration: c.calibration ? { line: c.calibration.line.map(round), knownMm: c.calibration.knownMm } : null,
      items: c.items.map((i) => ({ id: i.id, type: i.type, points: i.points.map(round), text: i.text?.trim() || null, tooth: i.tooth ?? null })),
    });
  return norm(a) === norm(b);
}

const round = (p: Pt): Pt => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];

/** Content as the server expects it (points rounded, empty text dropped). */
export function toRequest(c: AnnotationContent) {
  return {
    calibration: c.calibration ? { line: c.calibration.line.map(round), knownMm: c.calibration.knownMm } : null,
    items: c.items.map((i) => ({ id: i.id, type: i.type, points: i.points.map(round), text: i.text?.trim() || null, tooth: i.tooth ?? null })),
  };
}

/**
 * After someone else saved: their newest version plus the items this user added since their own starting point.
 * Edits to items that already existed are not carried over (the caller says so).
 */
export function mergeOnto(latest: AnnotationContent, base: AnnotationContent, mine: AnnotationContent): AnnotationContent {
  const known = new Set([...base.items, ...latest.items].map((i) => i.id));
  const added = mine.items.filter((i) => !known.has(i.id));
  const calibrationChanged = JSON.stringify(mine.calibration) !== JSON.stringify(base.calibration);
  return { calibration: calibrationChanged ? mine.calibration : latest.calibration, items: [...latest.items, ...added] };
}
