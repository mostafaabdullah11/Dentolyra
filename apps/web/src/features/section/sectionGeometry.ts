/**
 * Tooth cross-sections (Phase 3d). Pure functions, no WebGL: the same layered 2D section drives the labelled diagram
 * (SVG) and the caps of the 3D cut-away, so both always agree.
 *
 * The section is computed analytically from the anatomy parameters of `odontogram/anatomy.ts` (the crown and roots
 * are lofts of superellipses), for the two planes used in dentistry: bucco-lingual (`bl`, plane x = c, slid
 * mesio-distally) and mesio-distal (`md`, plane z = c, slid bucco-lingually). Inner layers (enamel–dentin junction,
 * pulp chamber with horns, canals) come from the same functions with inset parameters.
 *
 * Section coordinates [h, y] in millimetres, tooth frame: y up = occlusal (CEJ at y = 0). bl: h = −z (buccal on the
 * left); md: h = x (mesial on the right). Upper teeth are flipped by the renderers, not here.
 *
 * Gum margin, pocket and bone crest follow the recorded periodontal readings where there are any (interpolated
 * between the six sites); the bone level is schematic (1 mm below the attachment level). Illustrative, not diagnostic.
 */
import { buildCrown, implantProfile, profile, relief, rootCentre, toothSpec, type CrownData, type RootDef, type ToothSpec } from '../odontogram/anatomy';
import { siteName } from '../perio/perioModel';

export type Pt = [number, number];
export type Poly = Pt[];
export type Axis = 'bl' | 'md';
export interface Plane {
  axis: Axis;
  /** −1…1 across the allowed range (bl: distal → mesial, md: lingual → buccal). */
  offset: number;
}

export type LayerKind =
  | 'bone'
  | 'lesion'
  | 'socket'
  | 'follicle'
  | 'gum'
  | 'pocket'
  | 'pdl'
  | 'enamel'
  | 'dentin'
  | 'pulp'
  | 'inflamedPulp'
  | 'cleanedCanal'
  | 'rootFilling'
  | 'core'
  | 'decalcified'
  | 'caries'
  | 'cavity'
  | 'filling'
  | 'sealant'
  | 'crown'
  | 'coping'
  | 'veneer'
  | 'implant'
  | 'worn'
  | 'crack';

export interface Layer {
  kind: LayerKind;
  polys: Poly[];
  material?: string | null;
  /** Planned work: drawn hatched / see-through. */
  planned?: boolean;
}

export interface Label {
  text: string;
  at: Pt;
  side: 'left' | 'right';
  kind: LayerKind;
}

export interface Measure {
  side: 'left' | 'right';
  /** Probe from the gum margin (top) to the base of the pocket, along the tooth. */
  from: Pt;
  to: Pt;
  mm: number;
  site: string;
  bleeding: boolean;
}

export interface Section {
  tooth: number;
  axis: Axis;
  offsetMm: number;
  upper: boolean;
  layers: Layer[];
  labels: Label[];
  measures: Measure[];
  bounds: { minH: number; maxH: number; minY: number; maxY: number };
  sides: { left: string; right: string };
  /** Surfaces this plane shows (others need the other orientation). */
  shows: string;
}

/** Six-site readings in the perio chart's order: DB, B, MB, DL, L, ML. */
export interface PerioSites {
  pd: (number | null)[];
  rec: (number | null)[];
  bleeding: boolean[];
}

export interface FillingSpec {
  surfaces: string;
  material?: string | null;
  planned?: boolean;
}

/** What to draw. Built from the chart by `sectionModel.ts`; procedure steps are sequences of these. */
export interface SectionState {
  tooth: 'natural' | 'absent' | 'implant' | 'pontic' | 'unerupted' | 'socket';
  /** Crown preparation: the enamel is removed and the crown reduced to a stump. */
  prepared?: boolean;
  pulp?: 'healthy' | 'inflamed' | 'cleaned' | 'filled';
  /** Access cavity into the pulp chamber (root canal treatment): open, or closed with a filling. */
  access?: 'open' | 'filled' | null;
  caries?: string;
  /** Prepared, empty cavity on these surfaces. */
  cavity?: string;
  fillings?: FillingSpec[];
  sealant?: { planned?: boolean } | null;
  crown?: { material?: string | null; planned?: boolean } | null;
  veneer?: { material?: string | null; planned?: boolean; prepared?: boolean } | null;
  implant?: { stage: 'fixture' | 'restored'; planned?: boolean } | null;
  periapical?: boolean;
  wear?: string;
  fracture?: boolean;
  perio?: PerioSites | null;
}

/* ---------------- Polygon helpers ---------------- */

export function signedArea(p: Poly) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!;
    const b = p[(i + 1) % p.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function lineCut(p: Pt, q: Pt, a: Pt, b: Pt): Pt {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-12) return p;
  const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den;
  return [p[0] + t * dx, p[1] + t * dy];
}

/** Sutherland–Hodgman: the part of `subject` (any simple polygon) inside the convex polygon `clip`. */
export function clipConvex(subject: Poly, clip: Poly): Poly {
  const sgn = signedArea(clip) >= 0 ? 1 : -1;
  let out = subject;
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const inside = (p: Pt) => sgn * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) >= 0;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      const pin = inside(p);
      if (pin) out.push(p);
      if (pin !== inside(q)) out.push(lineCut(p, q, a, b));
    }
  }
  return out.length >= 3 ? out : [];
}

export function ellipse(cx: number, cy: number, rx: number, ry: number, n = 24): Poly {
  const out: Poly = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
}

export const rect = (h0: number, h1: number, y0: number, y1: number): Poly => [
  [Math.min(h0, h1), Math.min(y0, y1)],
  [Math.max(h0, h1), Math.min(y0, y1)],
  [Math.max(h0, h1), Math.max(y0, y1)],
  [Math.min(h0, h1), Math.max(y0, y1)],
];

/** Moves every vertex along its averaged outward normal (positive d grows the polygon). Fine for smooth outlines. */
export function offsetPoly(p: Poly, d: number): Poly {
  const s = signedArea(p) >= 0 ? 1 : -1;
  return p.map((pt, i) => {
    const prev = p[(i - 1 + p.length) % p.length]!;
    const next = p[(i + 1) % p.length]!;
    let nx = 0;
    let ny = 0;
    for (const [a, b] of [
      [prev, pt],
      [pt, next],
    ] as const) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy);
      if (l < 1e-9) continue;
      nx += dy / l;
      ny += -dx / l;
    }
    const l = Math.hypot(nx, ny) || 1;
    return [pt[0] + (s * d * nx) / l, pt[1] + (s * d * ny) / l];
  });
}

/** Horizontal extent of a set of polygons at height y. */
export function spanAt(polys: readonly Poly[], y: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of polys) {
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!;
      const b = p[(i + 1) % p.length]!;
      if (a[1] === b[1] || (a[1] - y) * (b[1] - y) > 0) continue;
      const h = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Highest point of a set of polygons above h. */
export function topAt(polys: readonly Poly[], h: number): number | null {
  let top = -Infinity;
  for (const p of polys) {
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!;
      const b = p[(i + 1) % p.length]!;
      if (a[0] === b[0] || (a[0] - h) * (b[0] - h) > 0) continue;
      top = Math.max(top, a[1] + ((h - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
    }
  }
  return top > -Infinity ? top : null;
}

const transform = (p: Poly, f: (q: Pt) => Pt): Poly => p.map(f);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/* ---------------- Analytic sections of the anatomy ---------------- */

/** Where a superellipse ring (centre cx, cz; half-axes ax, bz; exponent n) meets the plane: [left h, right h] or null. */
export function ringCut(axis: Axis, c: number, cx: number, cz: number, ax: number, bz: number, n: number): [number, number] | null {
  if (ax <= 0 || bz <= 0) return null;
  if (axis === 'bl') {
    const u = Math.abs(c - cx) / ax;
    if (u >= 1) return null;
    const e = bz * (1 - u ** n) ** (1 / n);
    return [-(cz + e), -(cz - e)];
  }
  const u = Math.abs(c - cz) / bz;
  if (u >= 1) return null;
  const e = ax * (1 - u ** n) ** (1 / n);
  return [cx - e, cx + e];
}

/** Tooth-frame (x, z) of a section point. */
const frameOf = (axis: Axis, c: number, h: number): [number, number] => (axis === 'bl' ? [c, -h] : [h, c]);

/** Plane position in mm (75 % of the cervical half-size at most, so the plane always crosses the tooth). */
export function planeMm(crown: CrownData, plane: Plane) {
  const half = plane.axis === 'bl' ? crown.cervical.a : crown.cervical.b;
  return clamp(plane.offset, -1, 1) * half * 0.75;
}

interface Inset {
  wall: number;
  top: number;
  reliefScale: number;
}
const OUTER: Inset = { wall: 0, top: 0, reliefScale: 1 };
const SAMPLES = 28;

function crownPoly(spec: ToothSpec, crown: CrownData, axis: Axis, c: number, inset: Inset = OUTER): Poly {
  const { shape } = spec;
  const W = spec.width / 2;
  const D = spec.depth / 2;
  const sH = crown.sideHeight;
  const left: Pt[] = [];
  const right: Pt[] = [];
  const wallAt = (u: number, A: number, B: number) => Math.min(inset.wall * smooth(u / 0.35), 0.42 * Math.min(A, B));
  const collar = ringCut(axis, c, 0, 0, crown.cervical.a * 0.92, crown.cervical.b * 0.92, shape.n);
  if (collar && inset.wall === 0) {
    left.push([collar[0], -0.6]);
    right.push([collar[1], -0.6]);
  }
  let rimA = 0;
  let rimB = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const A0 = W * profile(u, shape.cw0, shape.uc, shape.rimW);
    const B0 = D * profile(u, shape.cd0, shape.ud, shape.rimD);
    const w = wallAt(u, A0, B0);
    const A = A0 - w;
    const B = B0 - w;
    if (i === SAMPLES) {
      rimA = A;
      rimB = B;
    }
    const cut = ringCut(axis, c, 0, 0, A, B, shape.n);
    if (!cut) continue;
    for (let k = 0; k < 2; k++) {
      const h = cut[k]!;
      const [x, z] = frameOf(axis, c, h);
      const y = u * (sH - inset.top) + u ** 4 * inset.reliefScale * relief(spec, x / A, z / B);
      (k === 0 ? left : right).push([h, y]);
    }
  }
  if (inset.wall > 0 && left.length) {
    // The enamel–dentin junction starts a little above the CEJ and closes at the collar line.
    left.unshift([left[0]![0], -0.6]);
    right.unshift([right[0]![0], -0.6]);
  }
  const top: Pt[] = [];
  const rim = ringCut(axis, c, 0, 0, rimA, rimB, shape.n);
  if (rim) {
    for (let i = 1; i < SAMPLES; i++) {
      const h = rim[0] + (rim[1] - rim[0]) * (i / SAMPLES);
      const [x, z] = frameOf(axis, c, h);
      top.push([h, sH - inset.top + inset.reliefScale * relief(spec, x / rimA, z / rimB)]);
    }
  }
  if (left.length < 2 || right.length < 2) return [];
  return [...left, ...top, ...right.reverse()];
}

interface Cut {
  poly: Poly;
  /** Centre line and half-width of the section at each sample (for the canal). */
  mid: { h: number; y: number; half: number; t: number }[];
  /** True if this cut is of a root (not the trunk). */
  root: boolean;
  apex: Pt | null;
}

interface LoftSample {
  cx: number;
  cy: number;
  cz: number;
  ax: number;
  bz: number;
  t: number;
}

function cutLoft(axis: Axis, c: number, n: number, samples: LoftSample[], root: boolean): Cut[] {
  const cuts: Cut[] = [];
  let run: { l: number; r: number; s: LoftSample }[] = [];
  const flush = (reachedEnd: boolean) => {
    if (run.length >= 2) {
      const left: Pt[] = run.map((q) => [q.l, q.s.cy]);
      const right: Pt[] = run.map((q): Pt => [q.r, q.s.cy]).reverse();
      const last = run[run.length - 1]!;
      cuts.push({
        poly: [...left, ...right],
        mid: run.map((q) => ({ h: (q.l + q.r) / 2, y: q.s.cy, half: (q.r - q.l) / 2, t: q.s.t })),
        root,
        apex: reachedEnd || last.s.t >= 0.95 ? [(last.l + last.r) / 2, last.s.cy] : null,
      });
    }
    run = [];
  };
  samples.forEach((s, i) => {
    const cut = ringCut(axis, c, s.cx, s.cz, s.ax, s.bz, n);
    if (cut) run.push({ l: cut[0], r: cut[1], s });
    else flush(false);
    if (i === samples.length - 1) flush(!!cut);
  });
  return cuts;
}

function rootCuts(spec: ToothSpec, crown: CrownData, axis: Axis, c: number): Cut[] {
  const { a, b } = crown.cervical;
  const n = Math.min(spec.shape.n, 2.4);
  const out: Cut[] = [];
  const steps = 26;
  if (spec.roots.length > 1) {
    const depth = spec.trunk * spec.rootLength;
    const samples: LoftSample[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const f = 0.92 - 0.07 * t;
      samples.push({ cx: 0, cy: 0.4 + (-depth - 0.4) * t, cz: 0, ax: a * f, bz: b * f, t });
    }
    for (let k = 1; k <= 4; k++) {
      const s = 1 - k / 4.2;
      samples.push({ cx: 0, cy: -depth - 0.6 * (k / 4), cz: 0, ax: a * 0.85 * s, bz: b * 0.85 * s, t: 1 });
    }
    out.push(...cutLoft(axis, c, n, samples, false));
  }
  for (const root of spec.roots) out.push(...cutLoft(axis, c, n, rootSamples(spec, crown, root, steps), true));
  return out;
}

function rootSamples(spec: ToothSpec, crown: CrownData, root: RootDef, steps: number): LoftSample[] {
  const { a, b } = crown.cervical;
  const samples: LoftSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const [cx, cy, cz] = rootCentre(spec, crown, root, t);
    const taper = 1 - 0.72 * t ** 2.1;
    samples.push({ cx, cy, cz, ax: root.rx * a * taper, bz: root.rz * b * taper, t });
  }
  const [ex, ey, ez] = rootCentre(spec, crown, root, 1);
  const last = samples[samples.length - 1]!;
  for (let k = 1; k <= 3; k++) {
    const s = 1 - k / 3.3;
    samples.push({ cx: ex, cy: ey - 0.35 * (k / 3), cz: ez, ax: last.ax * s, bz: last.bz * s, t: 1 });
  }
  return samples;
}

/* ---------------- Periodontal readings around the tooth ---------------- */

/** Angle of each perio site around the tooth (degrees; x mesial, z buccal), in the chart's order DB, B, MB, DL, L, ML. */
const SITE_ANGLE = [150, 90, 30, 210, 270, 330];
const BY_ANGLE = [2, 1, 0, 3, 4, 5]; // MB 30, B 90, DB 150, DL 210, L 270, ML 330
/** Healthy defaults where nothing was recorded: margin 1 mm above the CEJ, 2 mm sulcus. */
export const DEFAULT_MARGIN = 1;
export const DEFAULT_PD = 2;

function interp(values: number[], deg: number) {
  const d = ((deg % 360) + 360) % 360;
  for (let i = 0; i < 6; i++) {
    const s0 = BY_ANGLE[i]!;
    const s1 = BY_ANGLE[(i + 1) % 6]!;
    const a0 = SITE_ANGLE[s0]!;
    let a1 = SITE_ANGLE[s1]!;
    let dd = d;
    if (a1 < a0) {
      a1 += 360;
      if (dd < a0) dd += 360;
    }
    if (dd >= a0 && dd <= a1) {
      const t = (dd - a0) / (a1 - a0);
      return values[s0]! + (values[s1]! - values[s0]!) * t;
    }
  }
  return values[BY_ANGLE[0]!]!;
}

export function nearestSite(deg: number) {
  let best = 0;
  let bestD = Infinity;
  SITE_ANGLE.forEach((a, i) => {
    const d = Math.abs(((deg - a + 540) % 360) - 180);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export interface GumLevels {
  margin: number;
  pocketBase: number;
  crest: number;
}

/**
 * Gum margin, pocket base and (schematic) bone crest at an angle around the tooth, from the six readings.
 * `smooth` interpolates between sites (3D gum surface); otherwise the nearest site's reading is used, so a drawn
 * pocket always equals the reading labelled next to it (2D section and 3D caps).
 */
export function levelsAt(perio: PerioSites | null | undefined, deg: number, smooth = false): GumLevels {
  const margins = SITE_ANGLE.map((_, i) => (perio?.rec[i] != null ? -perio.rec[i]! : DEFAULT_MARGIN));
  const pds = SITE_ANGLE.map((_, i) => perio?.pd[i] ?? DEFAULT_PD);
  const site = nearestSite(deg);
  const margin = smooth ? interp(margins, deg) : margins[site]!;
  const pocketBase = margin - (smooth ? interp(pds, deg) : pds[site]!);
  return { margin, pocketBase, crest: Math.min(pocketBase - 1, -1) };
}

const angleOf = (axis: Axis, c: number, h: number) => {
  const [x, z] = frameOf(axis, c, h);
  return (Math.atan2(z, x) * 180) / Math.PI;
};

/* ---------------- The section ---------------- */

const BLOCK_N = 5;
/** Half-size of the bone block around the tooth (interdental half-septum, buccal and lingual plates). */
export function boneBlock(spec: ToothSpec) {
  return { bx: spec.width / 2 + 0.9, bz: spec.depth / 2 + 1.4, n: BLOCK_N };
}
export const GUM_THICKNESS = 1;
export const POCKET_GAP = 0.32;
/** Schematic periapical lesion: an ellipsoid (radii in mm) centred just beyond each root tip. */
const LESION_R = 1.9;
const LESION_RY = 1.5;

export function sideNames(tooth: number, axis: Axis) {
  const upper = [1, 2, 5, 6].includes(Math.floor(tooth / 10));
  const anterior = tooth % 10 <= 3;
  if (axis === 'md') return { left: 'Distal', right: 'Mesial' };
  return { left: anterior ? 'Labial' : 'Buccal', right: upper ? 'Palatal' : 'Lingual' };
}

const MATERIAL_NAMES: Record<string, string> = {};
const lower = (s: string) => MATERIAL_NAMES[s] ?? s.toLowerCase();

export function computeSection(toothNo: number, plane: Plane, state: SectionState): Section {
  const spec = toothSpec(toothNo);
  const crown = buildCrown(spec);
  const axis = plane.axis;
  const c = planeMm(crown, plane);
  const sH = crown.sideHeight;

  // Natural tooth geometry (also sizes the ridge when the tooth is absent).
  let outer = crownPoly(spec, crown, axis, c);
  const enamel = spec.primary ? 0.6 : spec.kind === 'incisor' || spec.kind === 'canine' ? 0.9 : 1.15;
  const topInset = spec.primary ? 0.9 : spec.kind === 'incisor' ? 1.0 : spec.kind === 'canine' ? 1.3 : 1.7;
  let dej = crownPoly(spec, crown, axis, c, { wall: enamel, top: topInset, reliefScale: 0.7 });
  let roots = rootCuts(spec, crown, axis, c);

  // Pulp chamber: the dentin core scaled towards the centre, its roof (with horns) at about half the crown height.
  const multi = spec.roots.length > 1;
  const rootStart = multi ? -spec.trunk * spec.rootLength + 0.8 : 0.4;
  const floor = multi ? rootStart - 0.2 : -0.8;
  const dejTop = Math.max(...dej.map((p) => p[1]));
  const roof = (spec.primary ? 0.66 : spec.kind === 'incisor' || spec.kind === 'canine' ? 0.62 : 0.52) * sH;
  const kx = spec.primary ? 0.5 : spec.kind === 'incisor' || spec.kind === 'canine' ? 0.34 : 0.42;
  const centreH = (() => {
    const s = spanAt([outer], 0);
    return s ? (s[0] + s[1]) / 2 : 0;
  })();
  let chamber = transform(dej, ([h, y]) => [centreH + (h - centreH) * kx, floor + ((y + 0.6) * (roof - floor)) / (dejTop + 0.6)]);
  let canals: Poly[] = roots
    .filter((r) => r.root)
    .map((r) => {
      const pts = r.mid.filter((m) => m.t <= 0.96);
      if (pts.length < 2) return [];
      const w = (m: (typeof pts)[number]) => Math.max(0.12, m.half * (spec.primary ? 0.32 : 0.26) * (1 - 0.45 * m.t));
      const first = pts[0]!;
      const left: Pt[] = [[first.h - w(first), first.y + 0.6], ...pts.map((m): Pt => [m.h - w(m), m.y])];
      const right: Pt[] = [...pts.map((m): Pt => [m.h + w(m), m.y]), [first.h + w(first), first.y + 0.6] as Pt].reverse();
      return [...left, ...right];
    })
    .filter((p) => p.length);

  // An unerupted tooth sits inside the bone, below the ridge.
  if (state.tooth === 'unerupted') {
    const dy = -(spec.crownHeight + 3);
    const move = (p: Poly) => transform(p, ([h, y]) => [h, y + dy]);
    outer = move(outer);
    dej = move(dej);
    chamber = move(chamber);
    canals = canals.map(move);
    roots = roots.map((r) => ({ ...r, poly: move(r.poly), apex: r.apex ? [r.apex[0], r.apex[1] + dy] : null }));
  }

  const natural = state.tooth === 'natural' || state.tooth === 'unerupted';
  const toothPolys = [outer, ...roots.map((r) => r.poly)];
  // The block reaches below the deepest apex of the whole tooth (a plane through a furcation cuts only the trunk).
  const fullApex = Math.min(...spec.roots.map((r) => rootCentre(spec, crown, r, 1)[1] - 0.35)) + (state.tooth === 'unerupted' ? -(spec.crownHeight + 3) : 0);
  const yApex = Math.min(fullApex, ...toothPolys.flat().map((p) => p[1]));
  const yBottom = (state.tooth === 'implant' ? Math.min(yApex, -13) : yApex) - 3;
  const block = boneBlock(spec);
  const face = ringCut(axis, c, 0, 0, block.bx, block.bz, BLOCK_N) ?? [-block.bz, block.bz];
  const ridge = state.tooth === 'absent' || state.tooth === 'pontic' || state.tooth === 'unerupted';

  // Gum levels on both sides of the section (angles from the cervical outline).
  const cerv = spanAt([outer], 0.01) ?? [-crown.cervical.b, crown.cervical.b];
  const sideLevel = (k: 0 | 1): GumLevels & { site: number } => {
    const deg = angleOf(axis, c, cerv[k]);
    const lv = levelsAt(state.perio, deg);
    const site = nearestSite(deg);
    if (state.tooth === 'implant') return { ...lv, crest: Math.min(lv.crest, -2.2), site };
    if (ridge) return { margin: -1.6, pocketBase: -1.6, crest: -3.4, site };
    return { ...lv, site };
  };
  const L = sideLevel(0);
  const R = sideLevel(1);

  // Width of what the gum and bone hug: the tooth, the implant or (for a ridge) nothing.
  const implantPolys: Poly[] = [];
  const platform = -2.2;
  if (state.tooth === 'implant') {
    const prof = implantProfile(11, Math.min(2.0, crown.cervical.a * 0.55));
    const cutR = (r: number) => (r > Math.abs(c) * 0.4 ? Math.sqrt(Math.max(0, r * r - (c * 0.4) ** 2)) : 0);
    const left: Pt[] = prof.map(([r, y]): Pt => [-cutR(r), platform + y]);
    const right: Pt[] = prof.map(([r, y]): Pt => [cutR(r), platform + y]).reverse();
    implantPolys.push([...left, ...right]);
  }
  const hugPolys = state.tooth === 'implant' ? [...implantPolys, outer] : toothPolys;
  const hug = (y: number, k: 0 | 1, fallback: number) => {
    for (let d = 0; d <= 12; d += 0.25) {
      const s = spanAt(hugPolys, y + d);
      if (s) return s[k];
    }
    return fallback;
  };

  /** Bone crest on one side, from the tooth (ligament space left free) over a short slope to the block face. */
  const crestPoints = (k: 0 | 1): Pt[] => {
    const lv = k === 0 ? L : R;
    const dir = k === 0 ? -1 : 1;
    const th = hug(lv.crest, k, face[k] * 0.6) + dir * 0.2;
    return [
      [th, lv.crest],
      [(th + face[k]) / 2, lv.crest - 0.25],
      [face[k], lv.crest - 0.8],
    ];
  };

  const layers: Layer[] = [];
  const labels: Label[] = [];
  const measures: Measure[] = [];
  const add = (kind: LayerKind, polys: Poly[], extra: Partial<Layer> = {}) => {
    const ok = polys.filter((p) => p.length >= 3);
    if (ok.length) layers.push({ kind, polys: ok, ...extra });
  };

  /* Bone: block faces, crest sloping to the tooth on each side; the tooth and ligament are drawn over it. */
  {
    const top = ridge ? Math.max(L.crest, R.crest) : 0;
    const bone: Poly = [[face[0], yBottom]];
    if (ridge) {
      bone.push([face[0], top - 0.9], [face[0] * 0.55, top - 0.1], [0, top], [face[1] * 0.55, top - 0.1], [face[1], top - 0.9]);
    } else {
      bone.push(...crestPoints(0).slice().reverse(), ...crestPoints(1));
    }
    bone.push([face[1], yBottom]);
    add('bone', [bone]);
    const mid = (yBottom + Math.min(L.crest, R.crest)) / 2;
    labels.push({ text: 'Bone', at: [face[1] - 0.6, mid - 1.5], side: 'right', kind: 'bone' });
  }

  if (state.periapical && natural) {
    // An ellipsoid around each root tip, cut by the plane: visible whenever the plane passes through it,
    // even if this plane misses the apex itself (an off-centre section through a tapering root).
    const dy = state.tooth === 'unerupted' ? -(spec.crownHeight + 3) : 0;
    const lesions = spec.roots
      .map((r) => {
        const [ex, ey, ez] = rootCentre(spec, crown, r, 1);
        const d = axis === 'bl' ? ex - c : ez - c;
        const k = 1 - (d / LESION_R) ** 2;
        if (k < 0.08) return null;
        const s = Math.sqrt(k);
        return ellipse(axis === 'bl' ? -ez : ex, ey - 0.6 + dy, LESION_R * s, LESION_RY * s, 20);
      })
      .filter((p): p is Poly => !!p);
    add('lesion', lesions);
    const first = lesions[0];
    if (first) {
      const h = Math.max(...first.map((p) => p[0]));
      const y = (Math.max(...first.map((p) => p[1])) + Math.min(...first.map((p) => p[1]))) / 2;
      labels.push({ text: 'Inflamed area at the root tip', at: [h - 0.5, y], side: 'right', kind: 'lesion' });
    }
  }
  if (state.tooth === 'socket') {
    add('socket', roots.map((r) => offsetPoly(r.poly, 0.15)).map((p) => clipConvex(p, rect(-50, 50, -60, Math.max(L.crest, R.crest) + 0.3))));
    labels.push({ text: 'Socket healing (blood clot)', at: [0, (yApex + L.crest) / 2], side: 'right', kind: 'socket' });
  }
  if (state.tooth === 'unerupted') {
    add('follicle', [offsetPoly(outer, 0.7)]);
  }

  /* Gum on each side: margin, pocket (the gap along the tooth), attachment, over the crest, down the bone face. */
  const gumPolys: Poly[] = [];
  const pocketPolys: Poly[] = [];
  for (const k of [0, 1] as const) {
    const lv = k === 0 ? L : R;
    const dir = k === 0 ? -1 : 1;
    const f = face[k];
    const g = f + dir * GUM_THICKNESS;
    const yLow = Math.max(lv.crest - 5, yBottom + 0.5);
    if (ridge) {
      const crestTop = Math.max(L.crest, R.crest);
      gumPolys.push([
        [f, yLow],
        [g, yLow + 0.4],
        [g, lv.margin - 1.6],
        [g - dir * 0.6, lv.margin - 0.35],
        [0, lv.margin],
        [0, crestTop + 0.05],
        [f * 0.55, crestTop - 0.05],
        [f, crestTop - 0.9],
      ]);
      continue;
    }
    const at = (y: number) => hug(y, k, f * 0.6);
    const poly: Poly = [[f, yLow], [g, yLow + 0.4], [g, lv.margin - 1.6]];
    const tipH = at(lv.margin) + dir * (POCKET_GAP + 0.3);
    poly.push([g - dir * 0.35, lv.margin - 0.55], [tipH, lv.margin]);
    const pocketWall: Pt[] = [];
    const along: Pt[] = [];
    const steps = 8;
    for (let i = 0; i <= steps; i++) {
      const y = lv.margin - ((lv.margin - lv.pocketBase) * i) / steps;
      const gap = POCKET_GAP * (1 - 0.6 * (i / steps) ** 2);
      pocketWall.push([at(y) + dir * gap, y]);
      along.push([at(y), y]);
    }
    poly.push(...pocketWall);
    for (let i = 1; i <= 4; i++) {
      const y = lv.pocketBase - ((lv.pocketBase - lv.crest) * i) / 4;
      poly.push([at(y), y]);
    }
    poly.push(...crestPoints(k));
    gumPolys.push(poly);
    pocketPolys.push([...along, ...pocketWall.slice().reverse()]);
    const site = lv.site;
    const pd = state.perio?.pd[site];
    if (pd != null && natural && state.tooth !== 'unerupted') {
      measures.push({
        side: k === 0 ? 'left' : 'right',
        from: [at(lv.margin) + dir * POCKET_GAP * 0.45, lv.margin + 0.9],
        to: [at(lv.pocketBase) + dir * 0.05, lv.pocketBase],
        mm: pd,
        site: siteName(toothNo, site),
        bleeding: !!state.perio?.bleeding[site],
      });
    }
  }
  add('gum', gumPolys);
  if (state.tooth !== 'socket') add('pocket', pocketPolys);
  labels.push({ text: 'Gum (gingiva)', at: [face[1] + GUM_THICKNESS * 0.5, R.margin - 2.2], side: 'right', kind: 'gum' });

  /* The tooth. */
  const tooth = natural && state.tooth !== 'socket';
  if (tooth) {
    const belowCrest = rect(-50, 50, -60, Math.max(L.crest, R.crest) + (state.tooth === 'unerupted' ? 20 : 0));
    add('pdl', roots.map((r) => clipConvex(offsetPoly(r.poly, 0.24), belowCrest)));
    const rootL = roots.find((r) => r.root) ?? roots[0];
    if (rootL) {
      const y = rootL.mid[Math.floor(rootL.mid.length * 0.55)]?.y ?? -6;
      const s = spanAt([rootL.poly], y);
      if (s) labels.push({ text: 'Ligament holding the root', at: [s[0] - 0.12, y], side: 'left', kind: 'pdl' });
    }

    // Crown restoration: shell (and metal coping), then the prepared stump.
    const prepared = state.prepared || !!(state.crown && !state.crown.planned);
    const stumpScale = (p: Poly) => transform(p, ([h, y]): Pt => [h * 0.8, y > 0 ? y * 0.8 : y]);
    if (state.crown) {
      const shell = clipConvex(offsetPoly(outer, 0.25), rect(-50, 50, -0.1, 60));
      if (!state.crown.planned || !state.prepared) add('crown', [shell], { material: state.crown.material ?? null, planned: !!state.crown.planned });
      if (!state.crown.planned && state.crown.material === 'Metal-ceramic') add('coping', [offsetPoly(stumpScale(outer), 0.32)]);
      labels.push({
        text: `${state.crown.planned ? 'Planned crown' : 'Crown'}${state.crown.material ? ` (${lower(state.crown.material)})` : ''}`,
        at: [(spanAt([outer], sH * 0.95)?.[1] ?? 2) + 0.1, sH * 0.95],
        side: 'right',
        kind: 'crown',
      });
    }
    // Enamel ring (outer crown) and dentin (crown core and roots).
    if (prepared) {
      add('dentin', [stumpScale(outer), ...roots.map((r) => r.poly)]);
    } else {
      add('enamel', [outer]);
      add('dentin', [dej, ...roots.map((r) => r.poly)]);
      const y = sH * 0.72;
      const o = spanAt([outer], y);
      const d = spanAt([dej], y);
      if (o && d) labels.push({ text: 'Enamel', at: [(o[0] + d[0]) / 2, y], side: 'left', kind: 'enamel' });
    }
    {
      const y = sH * 0.3;
      const d = spanAt([prepared ? stumpScale(outer) : dej], y);
      const p = spanAt([chamber], y);
      if (d) labels.push({ text: 'Dentin', at: [p ? (d[0] + p[0]) / 2 : d[0] + 0.8, y], side: 'left', kind: 'dentin' });
    }

    // Pulp, by condition.
    const pulpState = state.pulp ?? 'healthy';
    if (pulpState === 'filled') {
      add('core', [chamber]);
      add('rootFilling', canals);
    } else {
      add(pulpState === 'inflamed' ? 'inflamedPulp' : pulpState === 'cleaned' ? 'cleanedCanal' : 'pulp', [chamber, ...canals]);
    }
    {
      const cy = (Math.max(...chamber.map((p) => p[1])) + floor) / 2;
      const s = spanAt([chamber], cy);
      const text = pulpState === 'filled' ? 'Core filling' : pulpState === 'inflamed' ? 'Inflamed pulp (nerve)' : pulpState === 'cleaned' ? 'Cleaned pulp space' : 'Pulp (nerve and blood vessels)';
      if (s) labels.push({ text, at: [s[1] - 0.1, cy], side: 'right', kind: pulpState === 'filled' ? 'core' : 'pulp' });
      const canal = canals[0];
      if (canal) {
        const ys = canal.map((p) => p[1]);
        const y = (Math.max(...ys) * 0.35 + Math.min(...ys) * 0.65);
        const cs = spanAt([canal], y);
        if (cs) labels.push({ text: pulpState === 'filled' ? 'Root filling' : 'Root canal', at: [cs[1], y], side: 'right', kind: pulpState === 'filled' ? 'rootFilling' : 'pulp' });
      }
    }

    conditionLayers(state, { outer: prepared ? stumpScale(outer) : outer, dej, chamber, sH, axis, add, labels, enamelOn: !prepared });
  }

  /* Implant, pontic. */
  if (state.tooth === 'implant' && state.implant) {
    add('implant', implantPolys, { planned: !!state.implant.planned });
    labels.push({ text: state.implant.planned ? 'Planned implant' : 'Implant (replaces the root)', at: [spanAt(implantPolys, platform - 5)?.[1] ?? 1.5, platform - 5], side: 'right', kind: 'implant' });
    if (state.implant.stage === 'restored') {
      add('crown', [clipConvex(outer, rect(-50, 50, -0.2, 60))], { material: state.crown?.material ?? 'Zirconia', planned: !!state.implant.planned });
      labels.push({ text: 'Crown on the implant', at: [(spanAt([outer], sH * 0.8)?.[1] ?? 2) + 0.1, sH * 0.8], side: 'right', kind: 'crown' });
    }
  }
  if (state.tooth === 'pontic') {
    const body = clipConvex(transform(outer, ([h, y]): Pt => [h, y < 0 ? Math.max(y, -1.7) : y]), rect(-50, 50, -1.8, 60));
    add('crown', [body], { material: state.crown?.material ?? 'Zirconia', planned: !!state.crown?.planned });
    labels.push({ text: 'Bridge tooth (pontic) resting on the gum', at: [(spanAt([outer], sH * 0.7)?.[1] ?? 2) + 0.1, sH * 0.7], side: 'right', kind: 'crown' });
  }
  if (state.tooth === 'absent' || state.tooth === 'pontic') {
    labels.push({ text: 'Healed ridge', at: [face[0] * 0.5, L.crest - 0.6], side: 'left', kind: 'bone' });
  }

  const all = layers.flatMap((l) => l.polys.flat());
  const hs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  for (const m of measures) ys.push(m.from[1]);
  const shows = axis === 'bl' ? (natural ? 'BLOC' : '') : natural ? 'MDO' : '';
  return {
    tooth: toothNo,
    axis,
    offsetMm: c,
    upper: spec.upper,
    layers,
    labels,
    measures,
    bounds: { minH: Math.min(...hs), maxH: Math.max(...hs), minY: Math.min(...ys), maxY: Math.max(...ys) },
    sides: sideNames(toothNo, axis),
    shows,
  };
}

interface CondCtx {
  outer: Poly;
  dej: Poly;
  chamber: Poly;
  sH: number;
  axis: Axis;
  enamelOn: boolean;
  add: (kind: LayerKind, polys: Poly[], extra?: Partial<Layer>) => void;
  labels: Label[];
}

/** Where a surface lies in this section: side (left/right), top, or not visible. */
function surfacePlace(axis: Axis, letter: string): 'left' | 'right' | 'top' | 'cervical' | null {
  if (letter === 'O' || letter === 'I') return 'top';
  if (axis === 'bl') return letter === 'B' ? 'left' : letter === 'L' ? 'right' : letter === 'C' ? 'cervical' : null;
  return letter === 'D' ? 'left' : letter === 'M' ? 'right' : null;
}

function conditionLayers(state: SectionState, ctx: CondCtx) {
  const { outer, dej, chamber, sH, axis, add, labels } = ctx;
  const span = (y: number) => spanAt([outer], y) ?? [-3, 3];
  const width = (() => {
    const s = span(sH * 0.8);
    return s[1] - s[0];
  })();
  const centre = (() => {
    const s = span(sH * 0.8);
    return (s[0] + s[1]) / 2;
  })();
  const topY = (h: number) => topAt([outer], h) ?? sH;
  const big = 60;

  /** A region for a surface: which part of the crown a filling or a cavity on that surface occupies. */
  const region = (letter: string, depth: number): Poly | null => {
    const place = surfacePlace(axis, letter);
    if (!place) return null;
    if (place === 'top') {
      const half = width * (axis === 'md' ? 0.22 : 0.2);
      return rect(centre - half, centre + half, topY(centre) - depth, big);
    }
    if (place === 'cervical') {
      const s = span(1.2);
      return rect(s[0] - big, s[0] + depth * 0.75, 0.25, 2.3);
    }
    const s = span(sH * 0.55);
    const inward = width * 0.3;
    return place === 'left' ? rect(s[0] - big, s[0] + inward, sH * 0.3, big) : rect(s[1] - inward, s[1] + big, sH * 0.3, big);
  };

  // Wear: the worn part is shown as missing, with the original outline dashed.
  for (const letter of state.wear ?? '') {
    const place = surfacePlace(axis, letter);
    if (!place) continue;
    const r = place === 'top' ? rect(-big, big, Math.max(...outer.map((p) => p[1])) - 1.0, big) : place === 'left' ? rect(-big, span(sH * 0.6)[0] + 0.5, 0.4, big) : rect(span(sH * 0.6)[1] - 0.5, big, 0.4, big);
    add('worn', [clipConvex(outer, r)]);
    labels.push({ text: 'Worn surface', at: [place === 'right' ? span(sH)[1] : centre, Math.max(...outer.map((p) => p[1])) - 0.4], side: place === 'left' ? 'left' : 'right', kind: 'worn' });
  }

  // Caries: a softened zone (lighter halo) with a dark core reaching into the dentin.
  const decay: Poly[] = [];
  const halo: Poly[] = [];
  for (const letter of state.caries ?? '') {
    const place = surfacePlace(axis, letter);
    if (!place) continue;
    let e: Poly;
    if (place === 'top') e = ellipse(centre, topY(centre) - 0.9, width * 0.2, 2.3);
    else if (place === 'cervical') e = ellipse(span(1.1)[0] + 0.5, 1.1, 1.3, 1.0);
    else {
      const y = axis === 'md' ? sH * 0.72 : sH * 0.55;
      const s = span(y);
      e = ellipse(place === 'left' ? s[0] + 0.7 : s[1] - 0.7, y, 1.9, 1.35);
    }
    decay.push(clipConvex(outer, e));
    halo.push(clipConvex(outer, offsetPoly(e, 0.45)));
  }
  if (decay.length) {
    add('decalcified', halo);
    add('caries', decay);
    const d = decay.find((p) => p.length);
    if (d) {
      const top = d.reduce((a, b) => (b[1] > a[1] ? b : a));
      labels.push({ text: 'Decay (caries)', at: top, side: top[0] < centre ? 'left' : 'right', kind: 'caries' });
    }
  }

  // Access cavity of a root canal treatment: from the occlusal surface into the chamber.
  if (state.access) {
    const roofY = Math.max(...chamber.map((p) => p[1]));
    const r = rect(centre - width * 0.16, centre + width * 0.16, roofY - 1.2, big);
    add(state.access === 'open' ? 'cavity' : 'filling', [clipConvex(outer, r)], { material: 'Composite' });
    if (state.access === 'filled') labels.push({ text: 'Filling sealing the tooth', at: [centre + width * 0.16, topY(centre) - 0.6], side: 'right', kind: 'filling' });
  }

  // Prepared cavities (empty) and fillings.
  for (const letter of state.cavity ?? '') {
    const r = region(letter, 2.4);
    if (r) add('cavity', [clipConvex(outer, r)]);
  }
  if (state.cavity) labels.push({ text: 'Decay removed, cavity shaped', at: [centre + width * 0.22, topY(centre) - 1.0], side: 'right', kind: 'cavity' });
  for (const f of state.fillings ?? []) {
    const polys = [...f.surfaces].map((l) => region(l, 2.4)).filter((r): r is Poly => !!r).map((r) => clipConvex(outer, r));
    if (!polys.some((p) => p.length)) continue;
    add('filling', polys, { material: f.material ?? null, planned: !!f.planned });
    const p = polys.find((x) => x.length)!;
    const top = p.reduce((a, b) => (b[1] > a[1] ? b : a));
    labels.push({ text: `${f.planned ? 'Planned filling' : 'Filling'}${f.material ? ` (${lower(f.material)})` : ''}`, at: top, side: top[0] < centre ? 'left' : 'right', kind: 'filling' });
  }
  if (state.sealant) {
    const r = rect(centre - width * 0.28, centre + width * 0.28, topY(centre) - 0.45, big);
    add('sealant', [clipConvex(outer, r)], { planned: !!state.sealant.planned });
    labels.push({ text: state.sealant.planned ? 'Planned sealant' : 'Fissure sealant', at: [centre + width * 0.2, topY(centre)], side: 'right', kind: 'sealant' });
  }
  if (state.veneer && axis === 'bl') {
    const s = span(sH * 0.6);
    const shell = clipConvex(offsetPoly(outer, 0.15), rect(-big, s[0] + 0.75, 0.3, big));
    if (!state.veneer.prepared) add('veneer', [shell], { material: state.veneer.material ?? null, planned: !!state.veneer.planned });
    labels.push({ text: state.veneer.prepared ? 'Front surface reduced (about 0.5 mm)' : `${state.veneer.planned ? 'Planned veneer' : 'Veneer'}`, at: [s[0], sH * 0.6], side: 'left', kind: 'veneer' });
  }
  if (state.fracture) {
    const t = topY(centre + width * 0.15);
    const zig: Pt[] = [
      [centre + width * 0.15, t + 0.2],
      [centre + width * 0.05, t - sH * 0.25],
      [centre + width * 0.12, t - sH * 0.45],
      [centre - width * 0.02, t - sH * 0.7],
    ];
    const strip = [...zig.map(([h, y]): Pt => [h - 0.09, y]), ...zig.slice().reverse().map(([h, y]): Pt => [h + 0.09, y])];
    add('crack', [strip]);
    labels.push({ text: 'Crack', at: zig[1]!, side: 'right', kind: 'crack' });
  }
  void dej;
}
