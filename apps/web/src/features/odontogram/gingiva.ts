/**
 * Gums and alveolar ridge for the 3D model (Phase 3b): a closed profile swept along each arch. The gingival margin
 * follows each tooth's cemento-enamel junction with papillae rising between standing teeth; where a tooth is missing
 * (or replaced by a bridge pontic) the ridge is a healed, flatter crest. Pure arrays, testable without WebGL.
 */
import type { Arrangement, Placement } from './layout';

export interface GumData {
  positions: Float32Array;
  indices: Uint32Array;
  colors: Float32Array;
}

interface Slot {
  s: number;
  span: number;
  cejY: number;
  /** Half buccolingual depth at the CEJ. */
  half: number;
  standing: boolean;
  anterior: boolean;
}

const MARGIN = [0.945, 0.718, 0.725]; // attached gingiva (light pink)
const MID = [0.902, 0.588, 0.616];
const MUCOSA = [0.839, 0.514, 0.549]; // alveolar mucosa (deeper red)

/** Slots of one arch, ordered from the patient's right to left. `edentulous` = teeth whose slot shows a healed ridge. */
function slotsOf(arr: Arrangement, arch: 'upper' | 'lower', edentulous: ReadonlySet<number>): Slot[] {
  const bySlot = new Map<number, Placement[]>();
  for (const t of arr.teeth) {
    if (t.arch !== arch) continue;
    const key = Math.round(t.s * 100);
    bySlot.set(key, [...(bySlot.get(key) ?? []), t]);
  }
  const dir = arch === 'upper' ? 1 : -1;
  return [...bySlot.values()]
    .map((group) => {
      const standing = group.find((t) => t.erupted);
      const lead = standing ?? group[0]!;
      return {
        s: lead.s,
        span: lead.span,
        cejY: standing ? standing.cejY : dir * (0.25 + lead.spec.crownHeight),
        half: (lead.spec.depth / 2) * lead.spec.shape.cd0,
        standing: !!standing && !edentulous.has(standing.tooth),
        anterior: lead.slot <= 3,
      };
    })
    .sort((a, b) => a.s - b.s);
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function buildGingiva(arr: Arrangement, arch: 'upper' | 'lower', edentulous: ReadonlySet<number>): GumData {
  const slots = slotsOf(arr, arch, edentulous);
  const curve = arr.arches[arch];
  const dir = arch === 'upper' ? -1 : 1; // world y direction of "towards the occlusal plane"
  const depthScale = arr.dentition === 'permanent' ? 1 : arr.dentition === 'mixed' ? 0.9 : 0.75;
  const first = slots[0]!;
  const last = slots.at(-1)!;
  const sStart = first.s - first.span / 2 - 4;
  const sEnd = last.s + last.span / 2 + 4;
  const step = 0.6;
  const stations = Math.ceil((sEnd - sStart) / step) + 1;

  const at = (s: number) => {
    // Interpolated CEJ height and half-depth between slot centres.
    let i = slots.findIndex((sl) => sl.s > s);
    if (i === -1) i = slots.length;
    const a = slots[Math.max(0, i - 1)]!;
    const b = slots[Math.min(slots.length - 1, i)]!;
    const t = a === b ? 0 : Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s)));
    return { cej: lerp(a.cejY, b.cejY, t), half: lerp(a.half * (a.standing ? 1 : 0.75), b.half * (b.standing ? 1 : 0.75), t) };
  };

  const margin = (s: number): { m: number; standing: boolean } => {
    const i = slots.findIndex((sl) => Math.abs(s - sl.s) <= sl.span / 2 + 1e-6);
    if (i === -1) return { m: -0.6, standing: false }; // retromolar / tuberosity
    const sl = slots[i]!;
    const phi = (s - sl.s) / sl.span; // -0.5 … 0.5
    if (sl.standing) {
      const neighbour = slots[phi < 0 ? i - 1 : i + 1];
      const top = neighbour?.standing ? (sl.anterior ? 3.0 : 2.0) : 0.6;
      return { m: 0.9 + (top - 0.9) * (2 * phi) ** 2, standing: true };
    }
    // Healed ridge, rising slightly towards standing neighbours.
    const toLeft = (phi + 0.5) * sl.span;
    const toRight = (0.5 - phi) * sl.span;
    const rise = (slots[i - 1]?.standing ? Math.exp(-toLeft / 0.8) : 0) + (slots[i + 1]?.standing ? Math.exp(-toRight / 0.8) : 0);
    return { m: -0.4 + Math.min(1, rise), standing: false };
  };

  const pos: number[] = [];
  const col: number[] = [];
  const PROFILE_N = 14;
  for (let k = 0; k < stations; k++) {
    const s = Math.min(sEnd, sStart + k * step);
    const { x, z, rotationY } = curve.point(s);
    const nx = Math.sin(rotationY);
    const nz = Math.cos(rotationY);
    const { cej, half } = at(s);
    const { m, standing } = margin(s);
    const hb = half;
    const hl = half;
    const D = depthScale;
    const crest = standing ? m - 1.2 : m + 0.25;
    const profile: [number, number, number[]][] = [
      [hb + 0.15, m, MARGIN],
      [hb + 1.2, m - 1.6, MARGIN],
      [hb + 1.9, -4 * D, MID],
      [hb + 2.3, -8.5 * D, MUCOSA],
      [hb + 1.8, -13 * D, MUCOSA],
      [hb * 0.4, -16 * D, MUCOSA],
      [-hl * 0.4, -16 * D, MUCOSA],
      [-hl - 1.8, -13 * D, MUCOSA],
      [-hl - 2.3, -8.5 * D, MUCOSA],
      [-hl - 1.9, -4 * D, MID],
      [-hl - 1.2, m - 1.6, MARGIN],
      [-hl - 0.15, m, MARGIN],
      [-hl * 0.5, crest, MARGIN],
      [hb * 0.5, crest, MARGIN],
    ];
    // Round off both ends of the arch (tuberosity / retromolar pad).
    const endDist = Math.min(s - sStart, sEnd - s);
    const f = endDist >= 4 ? 1 : 0.08 + 0.92 * Math.sin(((endDist / 4) * Math.PI) / 2);
    const cn = 0;
    const ch = -8 * D;
    for (const [n, h, c] of profile) {
      const nn = cn + (n - cn) * f;
      const hh = ch + (h - ch) * f;
      pos.push(x + nx * nn, cej + dir * hh, z + nz * nn);
      col.push(...c);
    }
  }
  const idx: number[] = [];
  for (let k = 0; k < stations - 1; k++) {
    for (let j = 0; j < PROFILE_N; j++) {
      const j2 = (j + 1) % PROFILE_N;
      const a = k * PROFILE_N + j;
      const b = k * PROFILE_N + j2;
      const c = (k + 1) * PROFILE_N + j2;
      const d = (k + 1) * PROFILE_N + j;
      idx.push(a, b, c, a, c, d);
    }
  }
  // Close both ends with a fan around the ring centre.
  for (const k of [0, stations - 1]) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < PROFILE_N; j++) {
      cx += pos[(k * PROFILE_N + j) * 3]!;
      cy += pos[(k * PROFILE_N + j) * 3 + 1]!;
      cz += pos[(k * PROFILE_N + j) * 3 + 2]!;
    }
    const centre = pos.length / 3;
    pos.push(cx / PROFILE_N, cy / PROFILE_N, cz / PROFILE_N);
    col.push(...MUCOSA);
    for (let j = 0; j < PROFILE_N; j++) {
      const a = k * PROFILE_N + j;
      const b = k * PROFILE_N + ((j + 1) % PROFILE_N);
      if (k === 0) idx.push(centre, b, a);
      else idx.push(centre, a, b);
    }
  }
  const positions = new Float32Array(pos);
  const indices = new Uint32Array(idx);
  if (signedVolume(positions, indices) < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const t = indices[i + 1]!;
      indices[i + 1] = indices[i + 2]!;
      indices[i + 2] = t;
    }
  }
  return { positions, indices, colors: new Float32Array(col) };
}

/** Signed volume of a triangle mesh (positive when triangles face outwards). */
export function signedVolume(p: ArrayLike<number>, idx: ArrayLike<number>) {
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]! * 3;
    const b = idx[i + 1]! * 3;
    const c = idx[i + 2]! * 3;
    v +=
      (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) -
        p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) +
        p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) /
      6;
  }
  return v;
}
