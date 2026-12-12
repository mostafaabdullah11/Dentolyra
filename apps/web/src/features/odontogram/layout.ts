/**
 * Arch layout for the 3D model (Phase 3b): permanent, primary and mixed dentition, FDI (ISO 3950) numbering.
 * Coordinate frame (viewer facing the patient): +x = viewer's right = PATIENT'S LEFT, +y = up (maxilla),
 * -z = towards the back of the mouth. Units ≈ millimetres; the occlusal plane is y = 0.
 *
 * Teeth are placed along an elliptical arch by arc length, using each tooth's own crown width, so a child's arch is
 * shorter and a mixed dentition keeps primary molars where they are. Unerupted teeth sit inside the jaw.
 */
import { toothSpec, type ToothSpec } from './anatomy';

export type Dentition = 'permanent' | 'primary' | 'mixed';

export interface Placement {
  tooth: number;
  spec: ToothSpec;
  arch: 'upper' | 'lower';
  /** Patient side. */
  side: 'right' | 'left';
  /** Slot along the quadrant, 1 (central incisor) … 8. */
  slot: number;
  x: number;
  z: number;
  /** World height of the cemento-enamel junction. */
  cejY: number;
  /** Rotation around Y so the buccal side (+z of the tooth frame) faces outwards. */
  rotationY: number;
  /** +1 when the tooth frame's +x (mesial) points the same way after placement, -1 when mirrored. */
  mesialSign: 1 | -1;
  /** In the mouth; false = unerupted, inside the jaw. */
  erupted: boolean;
  /** Signed arch-length coordinate of the slot centre (negative = patient's right), mm. */
  s: number;
  /** Arch length the slot occupies, mm. */
  span: number;
  /** Tilt of impacted teeth (radians, towards mesial). */
  tilt: number;
}

export interface ArchCurve {
  a: number;
  b: number;
  zOffset: number;
  point(s: number): { x: number; z: number; rotationY: number };
}

export interface Arrangement {
  dentition: Dentition;
  teeth: Placement[];
  arches: { upper: ArchCurve; lower: ArchCurve };
}

/** What the chart says about each tooth (from the replayed chart state). */
export interface EruptionInfo {
  /** Missing or extracted. */
  absent?: ReadonlySet<number>;
  /** Charted as unerupted / impacted. */
  unerupted?: ReadonlySet<number>;
  /** Charted with any other condition — evidence the tooth is in the mouth. */
  present?: ReadonlySet<number>;
  /** Age at the date shown, years. */
  ageYears?: number;
}

/** Typical eruption age of permanent teeth (years), by position 1–8. Mid-points of the usual ranges. */
const ERUPTION = { upper: [7, 8, 11, 10, 11, 6, 12, 18], lower: [6, 7, 10, 10, 11, 6, 12, 18] };
const ARCH = { upper: { a: 27, b: 36, zOffset: 0 }, lower: { a: 24.5, b: 33, zOffset: -2.6 } };
const ARCH_SCALE: Record<Dentition, number> = { permanent: 1, mixed: 0.93, primary: 0.82 };
/** Arch length per millimetre of crown width (contacts sit inside the widest buccal outline). */
const SPACING = 0.86;
const OCCLUSAL_GAP = 0.25;

function makeArch(a: number, b: number, zOffset: number): ArchCurve {
  const step = 0.004;
  const thetas: number[] = [0];
  const lengths: number[] = [0];
  for (let th = step; th <= 2.6; th += step) {
    const mid = th - step / 2;
    lengths.push(lengths.at(-1)! + Math.hypot(a * Math.cos(mid), b * Math.sin(mid)) * step);
    thetas.push(th);
  }
  return {
    a,
    b,
    zOffset,
    point(s: number) {
      const target = Math.abs(s);
      let lo = 0;
      let hi = lengths.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (lengths[m]! < target) lo = m;
        else hi = m;
      }
      const f = (target - lengths[lo]!) / (lengths[hi]! - lengths[lo]! || 1);
      const th = thetas[lo]! + f * (thetas[hi]! - thetas[lo]!);
      const sign = s < 0 ? -1 : 1; // patient's right is on the viewer's left
      return {
        x: sign * a * Math.sin(th),
        z: zOffset - b * (1 - Math.cos(th)),
        rotationY: Math.atan2((sign * Math.sin(th)) / a, Math.cos(th) / b),
      };
    },
  };
}

const quadrantOf = (t: number) => Math.floor(t / 10);
const isUpperQuadrant = (q: number) => q === 1 || q === 2 || q === 5 || q === 6;
const isRightQuadrant = (q: number) => q === 1 || q === 4 || q === 5 || q === 8;

interface SlotPlan {
  /** Tooth standing in the arch at this slot (or null for a gap). */
  occupant: number | null;
  /** Teeth inside the jaw at this slot. */
  buds: number[];
}

function successorErupted(perm: number, prim: number, info: EruptionInfo): boolean {
  if (info.unerupted?.has(perm)) return false;
  if (info.present?.has(perm)) return true;
  if (info.absent?.has(perm)) return false; // congenitally missing or lost: the primary tooth may be retained
  if (info.present?.has(prim)) return false;
  const age = info.ageYears;
  const due = ERUPTION[isUpperQuadrant(quadrantOf(perm)) ? 'upper' : 'lower'][(perm % 10) - 1]!;
  if (info.absent?.has(prim)) return age == null || age >= due - 1.5; // early loss leaves a gap
  return age != null && age >= due;
}

function planQuadrant(q: number, dentition: Dentition, info: EruptionInfo): SlotPlan[] {
  const plans: SlotPlan[] = [];
  if (dentition === 'permanent') {
    for (let p = 1; p <= 8; p++) plans.push({ occupant: q * 10 + p, buds: [] });
    return plans;
  }
  const pq = q + 4;
  if (dentition === 'primary') {
    for (let p = 1; p <= 5; p++) plans.push({ occupant: pq * 10 + p, buds: [] });
    return plans;
  }
  const age = info.ageYears;
  for (let p = 1; p <= 5; p++) {
    const perm = q * 10 + p;
    const prim = pq * 10 + p;
    if (successorErupted(perm, prim, info)) plans.push({ occupant: perm, buds: [] });
    else {
      const lost = info.absent?.has(prim);
      plans.push({ occupant: lost ? null : prim, buds: info.absent?.has(perm) ? [] : [perm] });
    }
  }
  // Permanent molars.
  const molar = (p: number, due: number, showBud: boolean) => {
    const t = q * 10 + p;
    if (info.present?.has(t) || info.absent?.has(t)) return plans.push({ occupant: t, buds: [] });
    if (info.unerupted?.has(t)) return plans.push({ occupant: null, buds: [t] });
    if (age == null ? p === 6 : age >= due) return plans.push({ occupant: t, buds: [] });
    if (showBud) plans.push({ occupant: null, buds: [t] });
  };
  molar(6, 5.5, true);
  molar(7, 12, true);
  if (info.present?.has(q * 10 + 8) || info.unerupted?.has(q * 10 + 8)) molar(8, 18, true);
  return plans;
}

/** Places every tooth of a dentition. Absent teeth keep their slot (shown as ghosts); unerupted teeth sit in the jaw. */
export function arrange(dentition: Dentition, info: EruptionInfo = {}): Arrangement {
  const scale = ARCH_SCALE[dentition];
  const arches = {
    upper: makeArch(ARCH.upper.a * scale, ARCH.upper.b * scale, ARCH.upper.zOffset),
    lower: makeArch(ARCH.lower.a * scale, ARCH.lower.b * scale, ARCH.lower.zOffset * scale),
  };
  const teeth: Placement[] = [];
  for (const q of [1, 2, 3, 4]) {
    const upper = isUpperQuadrant(q);
    const right = isRightQuadrant(q);
    const curve = upper ? arches.upper : arches.lower;
    let cum = 0;
    planQuadrant(q, dentition, info).forEach((plan, i) => {
      const slot = i + 1;
      const lead = plan.occupant ?? plan.buds[0]!;
      const leadSpec = toothSpec(lead);
      const span = leadSpec.width * SPACING;
      const s = (right ? -1 : 1) * (cum + span / 2);
      cum += span;
      const pt = curve.point(s);
      const place = (tooth: number, erupted: boolean, depth: number, tilt = 0) => {
        const spec = toothSpec(tooth);
        // Upper anterior teeth overlap the lower ones (overbite).
        const overbite = upper && erupted && slot <= 3 && !spec.primary ? [1.6, 1.3, 0.6][slot - 1]! : 0;
        const cej = OCCLUSAL_GAP + spec.crownHeight + depth - overbite;
        teeth.push({
          tooth,
          spec,
          arch: upper ? 'upper' : 'lower',
          side: right ? 'right' : 'left',
          slot,
          x: pt.x,
          z: pt.z,
          cejY: upper ? cej : -cej,
          rotationY: pt.rotationY,
          mesialSign: right ? 1 : -1,
          erupted,
          s,
          span,
          tilt,
        });
      };
      if (plan.occupant != null) {
        const impacted = dentition === 'permanent' && info.unerupted?.has(plan.occupant);
        place(plan.occupant, !impacted, impacted ? leadSpec.crownHeight + 1.5 : 0, impacted && slot === 8 ? -0.45 : 0);
      }
      for (const bud of plan.buds) {
        // Under a primary tooth: between its roots. In an empty slot: just below the gum.
        const host = plan.occupant != null ? toothSpec(plan.occupant) : null;
        const depth = host ? host.crownHeight + host.rootLength * 0.45 : toothSpec(bud).crownHeight * 0.9 + 2;
        place(bud, false, depth);
      }
    });
  }
  return { dentition, teeth, arches };
}

/* ---------------- Adult layout (kept for tests and simple callers) ---------------- */

export type ToothType = 'central' | 'lateral' | 'canine' | 'premolar1' | 'premolar2' | 'molar1' | 'molar2' | 'molar3';

export interface ToothPlacement {
  tooth: number;
  quadrant: 1 | 2 | 3 | 4;
  position: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  type: ToothType;
  arch: 'upper' | 'lower';
  side: 'right' | 'left';
  x: number;
  y: number;
  z: number;
  rotationY: number;
  width: number;
  roots: number;
}

const TYPES: ToothType[] = ['central', 'lateral', 'canine', 'premolar1', 'premolar2', 'molar1', 'molar2', 'molar3'];
const ADULT = arrange('permanent');

export function placeTooth(tooth: number): ToothPlacement {
  const p = ADULT.teeth.find((t) => t.tooth === tooth);
  if (!p) throw new Error(`Not an adult FDI tooth: ${tooth}`);
  const position = (tooth % 10) as ToothPlacement['position'];
  return {
    tooth,
    quadrant: quadrantOf(tooth) as ToothPlacement['quadrant'],
    position,
    type: TYPES[position - 1]!,
    arch: p.arch,
    side: p.side,
    x: p.x,
    y: p.cejY,
    z: p.z,
    rotationY: p.rotationY,
    width: p.spec.width,
    roots: p.spec.roots.length,
  };
}

export const ADULT_TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

export const LAYOUT: ToothPlacement[] = ADULT_TEETH.map(placeTooth);
