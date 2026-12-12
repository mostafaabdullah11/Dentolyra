/**
 * Procedural tooth anatomy v2 (Phase 3b). Pure functions that return plain typed arrays, so they are testable without
 * WebGL and legally clean (no third-party meshes, see PHASE3_DESIGN.md).
 *
 * Canonical tooth frame (millimetres): +x = MESIAL, +y = OCCLUSAL (cemento-enamel junction at y = 0), +z = BUCCAL/LABIAL.
 * The 3D view mirrors this frame per quadrant (and flips upper teeth), so one shape serves both sides.
 *
 * Crowns are lofted from superellipse cross-sections with a cervical constriction, a height of contour and an occlusal
 * relief (cusps, incisal edge or canine tip). Every crown triangle is labelled with its chart surface (M, O, D, B, L, C),
 * so a click resolves to tooth + surface and chart conditions are painted on the exact surface.
 * Dimensions are rounded textbook averages (Wheeler-type tables); educational, not diagnostic.
 */

export type Kind = 'incisor' | 'canine' | 'premolar' | 'molar';
export const SURFACE_LETTERS = ['M', 'O', 'D', 'B', 'L', 'C'] as const;
export type SurfaceLetter = (typeof SURFACE_LETTERS)[number];

export interface Cusp {
  /** Position on the occlusal table, -1…1 (x mesial+, z buccal+). */
  x: number;
  z: number;
  /** Height above the marginal ridge base, mm. */
  h: number;
}

export interface RootDef {
  /** Start of the root centre, relative to the cervical half-width (x) and half-depth (z). */
  x: number;
  z: number;
  /** Apex offset relative to the start (same units). */
  dx: number;
  dz: number;
  /** Cross-section radii relative to the cervical half-width / half-depth. */
  rx: number;
  rz: number;
  /** Length factor of the tooth's root length. */
  len: number;
}

export interface Shape {
  /** Superellipse exponent (2 = ellipse, larger = boxier). */
  n: number;
  /** Mesiodistal profile: width factor at the CEJ, height of the contact area (0…1), width factor at the occlusal rim. */
  cw0: number;
  uc: number;
  rimW: number;
  /** Buccolingual profile: depth factor at the CEJ, height of contour, depth factor at the rim. */
  cd0: number;
  ud: number;
  rimD: number;
}

export interface ToothSpec {
  tooth: number;
  primary: boolean;
  upper: boolean;
  /** Position in the quadrant: 1–8 permanent, 1–5 primary (A–E). */
  position: number;
  kind: Kind;
  /** Crown mesiodistal width, buccolingual depth and height (CEJ to cusp tip), root length — mm. */
  width: number;
  depth: number;
  crownHeight: number;
  rootLength: number;
  shape: Shape;
  relief: 'cusps' | 'incisal' | 'canine';
  cusps: Cusp[];
  roots: RootDef[];
  /** Root trunk (shared part of multi-rooted teeth) as a fraction of the root length. */
  trunk: number;
}

/* ---------------- Dimension tables ---------------- */

// [width, depth, crown height, root length] by position.
const PERM_UPPER = [
  [8.5, 7.0, 10.5, 13],
  [6.5, 6.0, 9.0, 13],
  [7.5, 8.0, 10.0, 17],
  [7.0, 9.0, 8.5, 14],
  [6.5, 9.0, 8.5, 14],
  [10.0, 11.0, 7.5, 12.5],
  [9.0, 11.0, 7.0, 12],
  [8.5, 10.0, 6.5, 11],
] as const;
const PERM_LOWER = [
  [5.0, 6.0, 9.0, 12.5],
  [5.5, 6.5, 9.5, 14],
  [7.0, 7.5, 11.0, 16],
  [7.0, 7.5, 8.5, 14],
  [7.0, 8.0, 8.0, 14.5],
  [11.0, 10.5, 7.5, 14],
  [10.5, 10.0, 7.0, 13],
  [10.0, 9.5, 7.0, 11],
] as const;
const PRIM_UPPER = [
  [6.5, 5.0, 6.0, 10],
  [5.2, 4.0, 5.6, 11.4],
  [7.0, 7.0, 6.5, 13.5],
  [7.3, 8.5, 5.1, 10],
  [8.2, 10.0, 5.7, 11.7],
] as const;
const PRIM_LOWER = [
  [4.0, 4.0, 5.0, 9],
  [4.5, 4.0, 5.2, 10],
  [5.0, 4.8, 6.0, 11.5],
  [7.7, 7.0, 6.0, 9.8],
  [9.9, 8.7, 5.5, 9.8],
] as const;

const SHAPES: Record<Kind, Shape> = {
  incisor: { n: 2.3, cw0: 0.64, uc: 0.74, rimW: 0.95, cd0: 0.86, ud: 0.25, rimD: 0.3 },
  canine: { n: 2.2, cw0: 0.66, uc: 0.6, rimW: 0.74, cd0: 0.86, ud: 0.3, rimD: 0.4 },
  premolar: { n: 2.4, cw0: 0.7, uc: 0.7, rimW: 0.86, cd0: 0.86, ud: 0.35, rimD: 0.62 },
  molar: { n: 2.8, cw0: 0.78, uc: 0.68, rimW: 0.88, cd0: 0.9, ud: 0.35, rimD: 0.66 },
};

const scaleCusps = (c: Cusp[], f: number) => c.map((x) => ({ ...x, h: x.h * f }));
const CUSPS = {
  upperPM1: [{ x: 0, z: 0.42, h: 1.9 }, { x: 0, z: -0.45, h: 1.5 }],
  upperPM2: [{ x: 0, z: 0.42, h: 1.6 }, { x: 0, z: -0.45, h: 1.5 }],
  lowerPM1: [{ x: 0, z: 0.35, h: 2.0 }, { x: 0, z: -0.55, h: 0.6 }],
  lowerPM2: [{ x: 0, z: 0.35, h: 1.6 }, { x: 0.35, z: -0.5, h: 1.1 }, { x: -0.35, z: -0.5, h: 0.9 }],
  upperM1: [{ x: 0.45, z: 0.45, h: 1.6 }, { x: -0.45, z: 0.48, h: 1.45 }, { x: 0.38, z: -0.42, h: 1.8 }, { x: -0.5, z: -0.5, h: 1.0 }],
  upperM2: [{ x: 0.45, z: 0.45, h: 1.5 }, { x: -0.4, z: 0.45, h: 1.2 }, { x: 0.35, z: -0.42, h: 1.7 }, { x: -0.5, z: -0.5, h: 0.6 }],
  upperM3: [{ x: 0.4, z: 0.4, h: 1.4 }, { x: -0.35, z: 0.4, h: 1.0 }, { x: 0.2, z: -0.4, h: 1.5 }],
  lowerM1: [{ x: 0.55, z: 0.45, h: 1.5 }, { x: 0, z: 0.52, h: 1.4 }, { x: -0.62, z: 0.3, h: 1.1 }, { x: 0.5, z: -0.45, h: 1.75 }, { x: -0.4, z: -0.45, h: 1.6 }],
  lowerM2: [{ x: 0.45, z: 0.45, h: 1.5 }, { x: -0.45, z: 0.45, h: 1.35 }, { x: 0.45, z: -0.45, h: 1.7 }, { x: -0.45, z: -0.45, h: 1.55 }],
  upperD: [{ x: 0.3, z: 0.45, h: 1.3 }, { x: -0.4, z: 0.4, h: 1.0 }, { x: 0.2, z: -0.4, h: 1.4 }],
  lowerD: [{ x: 0.5, z: 0.4, h: 1.4 }, { x: -0.3, z: 0.45, h: 1.0 }, { x: 0.45, z: -0.45, h: 1.5 }, { x: -0.35, z: -0.45, h: 1.1 }],
} satisfies Record<string, Cusp[]>;

const single = (rx: number, rz: number, len = 1): RootDef[] => [{ x: 0, z: 0, dx: 0, dz: 0, rx, rz, len }];
const ROOTS = {
  upperPM1: [
    { x: 0, z: 0.45, dx: 0, dz: 0.15, rx: 0.55, rz: 0.42, len: 1 },
    { x: 0, z: -0.45, dx: 0, dz: -0.15, rx: 0.55, rz: 0.42, len: 0.97 },
  ],
  upperMolar: [
    { x: 0.45, z: 0.42, dx: 0.1, dz: 0.25, rx: 0.32, rz: 0.36, len: 0.95 },
    { x: -0.45, z: 0.42, dx: -0.15, dz: 0.2, rx: 0.28, rz: 0.32, len: 0.9 },
    { x: 0, z: -0.45, dx: 0, dz: -0.45, rx: 0.38, rz: 0.34, len: 1.05 },
  ],
  lowerMolar: [
    { x: 0.5, z: 0, dx: 0.05, dz: 0, rx: 0.3, rz: 0.8, len: 1 },
    { x: -0.5, z: 0, dx: -0.15, dz: 0, rx: 0.28, rz: 0.75, len: 0.92 },
  ],
} satisfies Record<string, RootDef[]>;
/** Primary molar roots flare widely around the developing premolar. */
const flare = (roots: RootDef[], fx: number, fz: number) => roots.map((r) => ({ ...r, dx: r.dx * fx + Math.sign(r.x) * 0.25 * (fx - 1), dz: r.dz * fz, rx: r.rx * 0.8, rz: r.rz * 0.8 }));

/** Anatomy parameters of one FDI tooth (permanent 11–48, primary 51–85). */
export function toothSpec(tooth: number): ToothSpec {
  const q = Math.floor(tooth / 10);
  const position = tooth % 10;
  const primary = q >= 5;
  const upper = q === 1 || q === 2 || q === 5 || q === 6;
  if (q < 1 || q > 8 || position < 1 || position > (primary ? 5 : 8)) throw new Error(`Not an FDI tooth: ${tooth}`);
  const table = primary ? (upper ? PRIM_UPPER : PRIM_LOWER) : upper ? PERM_UPPER : PERM_LOWER;
  const [width, depth, crownHeight, rootLength] = table[position - 1]!;
  const kind: Kind = position <= 2 ? 'incisor' : position === 3 ? 'canine' : !primary && position <= 5 ? 'premolar' : 'molar';
  let cusps: Cusp[] = [];
  let roots: RootDef[];
  let trunk = 0;
  if (kind === 'incisor') roots = upper ? single(0.85, 0.85) : single(0.6, 0.92);
  else if (kind === 'canine') roots = single(0.75, 0.95);
  else if (kind === 'premolar') {
    cusps = upper ? (position === 4 ? CUSPS.upperPM1 : CUSPS.upperPM2) : position === 4 ? CUSPS.lowerPM1 : CUSPS.lowerPM2;
    if (upper && position === 4) {
      roots = ROOTS.upperPM1;
      trunk = 0.3;
    } else roots = single(0.7, 0.9);
  } else if (primary) {
    const first = position === 4;
    cusps = upper ? (first ? CUSPS.upperD : scaleCusps(CUSPS.upperM1, 0.85)) : first ? CUSPS.lowerD : scaleCusps(CUSPS.lowerM1, 0.85);
    roots = upper ? flare(ROOTS.upperMolar, 2.2, 1.8) : flare(ROOTS.lowerMolar, 2.5, 1);
    trunk = 0.12;
  } else {
    cusps = upper ? [CUSPS.upperM1, CUSPS.upperM2, CUSPS.upperM3][position - 6]! : position === 6 ? CUSPS.lowerM1 : CUSPS.lowerM2;
    if (position === 8) roots = single(0.75, 0.8, 0.9);
    else {
      roots = upper ? ROOTS.upperMolar : ROOTS.lowerMolar;
      trunk = upper ? 0.28 : 0.25;
    }
  }
  return {
    tooth,
    primary,
    upper,
    position,
    kind,
    width,
    depth,
    crownHeight,
    rootLength,
    shape: SHAPES[kind],
    relief: kind === 'incisor' ? 'incisal' : kind === 'canine' ? 'canine' : 'cusps',
    cusps,
    roots,
    trunk,
  };
}

/* ---------------- Geometry helpers ---------------- */

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface CrownData extends MeshData {
  /** Chart surface of each triangle (index into SURFACE_LETTERS). */
  triSurface: Uint8Array;
  /** 1 for triangles on the stripe pattern used to draw planned work (the 3D twin of the 2D hatching). */
  triStripe: Uint8Array;
  /** Per-vertex height on the crown, 0 at the CEJ to 1 at the occlusal surface (enamel shading). */
  shade: Float32Array;
  /** Height of the occlusal rim base (crown height minus the relief). */
  sideHeight: number;
  /** Half-width and half-depth at the CEJ (roots start here). */
  cervical: { a: number; b: number };
}

const SEG = 40; // around the crown; a multiple of 8 so surface borders fall on segment edges
const SIDE = 12; // rings from the CEJ to the occlusal rim
const CAP = 6; // rings across the occlusal table

export function superellipse(theta: number, n: number): [number, number] {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [Math.sign(c) * Math.abs(c) ** (2 / n), Math.sign(s) * Math.abs(s) ** (2 / n)];
}

/** Convex rise to 1 at `peak`, then a convex fall to `end`. */
export function profile(u: number, start: number, peak: number, end: number) {
  if (u <= peak) return start + (1 - start) * Math.sin(((u / peak) * Math.PI) / 2);
  const t = (u - peak) / (1 - peak);
  return 1 - (1 - end) * (1 - Math.cos((t * Math.PI) / 2));
}

/** Occlusal relief above the rim base at normalised table coordinates (x mesial+, z buccal+). */
export function relief(spec: ToothSpec, x: number, z: number): number {
  if (spec.relief === 'incisal') {
    const distalDrop = spec.upper ? (x < 0 ? 0.9 : 0.4) : 0.3; // upper incisors: rounded distal angle
    return Math.max(0, 0.5 - distalDrop * x * x) * (1 - 0.3 * z * z);
  }
  if (spec.relief === 'canine') {
    const h = spec.primary ? 1.8 : 2.4;
    return h * Math.max(0, 1 - Math.abs(x - 0.1) / 1.1) ** 1.15 * (1 - 0.25 * z * z);
  }
  const n = spec.shape.n;
  const rho = Math.min(1, (Math.abs(x) ** n + Math.abs(z) ** n) ** (1 / n));
  let t = (spec.kind === 'premolar' ? 0.9 : 0.8) * rho ** 6; // marginal ridges
  for (const c of spec.cusps) t += c.h * Math.exp(-((x - c.x) ** 2 + (z - c.z) ** 2) / 0.16);
  t -= 0.5 * Math.exp(-(x * x + z * z) / 0.08); // central fossa
  t -= 0.35 * Math.exp(-(z * z) / 0.012) * Math.max(0, 1 - x * x); // central groove
  return Math.max(0, t);
}

export function maxRelief(spec: ToothSpec) {
  let m = 0;
  for (let i = -10; i <= 10; i++) for (let k = -10; k <= 10; k++) m = Math.max(m, relief(spec, i / 10, k / 10));
  return m;
}

/** Crown mesh in the canonical frame, with a surface label per triangle. */
export function buildCrown(spec: ToothSpec): CrownData {
  const { shape } = spec;
  const W = spec.width / 2;
  const D = spec.depth / 2;
  const sideHeight = spec.crownHeight - maxRelief(spec);
  const anterior = spec.kind === 'incisor' || spec.kind === 'canine';
  const rings: [number, number][] = [];
  for (let j = 0; j < SEG; j++) rings.push(superellipse((j / SEG) * Math.PI * 2, shape.n));

  const pos: number[] = [];
  const shade: number[] = [];
  const a0 = W * shape.cw0;
  const b0 = D * shape.cd0;
  // Ring 0: a short collar below the CEJ (closes the joint with the root). Rings 1…SIDE: CEJ to occlusal rim.
  for (let j = 0; j < SEG; j++) {
    const [px, pz] = rings[j]!;
    pos.push(a0 * 0.92 * px, -0.6, b0 * 0.92 * pz);
    shade.push(0);
  }
  for (let i = 0; i < SIDE; i++) {
    const u = i / (SIDE - 1);
    const a = W * profile(u, shape.cw0, shape.uc, shape.rimW);
    const b = D * profile(u, shape.cd0, shape.ud, shape.rimD);
    for (let j = 0; j < SEG; j++) {
      const [px, pz] = rings[j]!;
      pos.push(a * px, u * sideHeight + u ** 4 * relief(spec, px, pz), b * pz);
      shade.push(u);
    }
  }
  const aRim = W * shape.rimW;
  const bRim = D * shape.rimD;
  for (let k = 1; k < CAP; k++) {
    const s = 1 - k / CAP;
    for (let j = 0; j < SEG; j++) {
      const [px, pz] = rings[j]!;
      pos.push(aRim * s * px, sideHeight + relief(spec, s * px, s * pz), bRim * s * pz);
      shade.push(1);
    }
  }
  const center = pos.length / 3;
  pos.push(0, sideHeight + relief(spec, 0, 0), 0);
  shade.push(1);

  const idx: number[] = [];
  const surf: number[] = [];
  const stripe: number[] = [];
  const ringCount = 1 + SIDE + (CAP - 1);
  const letterIndex = (l: SurfaceLetter) => SURFACE_LETTERS.indexOf(l);
  const classify = (ring: number, j: number): number => {
    if (ring >= 1 + SIDE - 1) return letterIndex('O'); // occlusal table
    const u = Math.max(0, (ring - 1 + 0.5) / (SIDE - 1));
    if (u > (anterior ? 0.86 : 0.93)) return letterIndex('O');
    const [px, pz] = superellipse(((j + 0.5) / SEG) * Math.PI * 2, shape.n);
    if (Math.abs(px) > Math.abs(pz)) return letterIndex(px > 0 ? 'M' : 'D');
    if (pz > 0 && u < 0.3) return letterIndex('C'); // buccal cervical third (class V)
    return letterIndex(pz > 0 ? 'B' : 'L');
  };
  for (let r = 0; r < ringCount - 1; r++) {
    for (let j = 0; j < SEG; j++) {
      const j2 = (j + 1) % SEG;
      const a = r * SEG + j;
      const b = r * SEG + j2;
      const c = (r + 1) * SEG + j2;
      const d = (r + 1) * SEG + j;
      idx.push(a, c, b, a, d, c); // outward-facing (rings rise along +y)
      const s = classify(r, j);
      const st = (r + j) % 3 === 0 ? 1 : 0;
      surf.push(s, s);
      stripe.push(st, st);
    }
  }
  const last = (ringCount - 1) * SEG;
  for (let j = 0; j < SEG; j++) {
    idx.push(last + j, center, last + ((j + 1) % SEG));
    surf.push(letterIndex('O'));
    stripe.push(j % 3 === 0 ? 1 : 0);
  }
  return {
    positions: new Float32Array(pos),
    indices: new Uint32Array(idx),
    triSurface: new Uint8Array(surf),
    triStripe: new Uint8Array(stripe),
    shade: new Float32Array(shade),
    sideHeight,
    cervical: { a: a0, b: b0 },
  };
}

/** Centre line of one root, t = 0 (start) … 1 (apex). */
export function rootCentre(spec: ToothSpec, crown: CrownData, root: RootDef, t: number): [number, number, number] {
  const { a, b } = crown.cervical;
  const L = spec.rootLength * root.len;
  const y0 = root === spec.roots[0] && spec.roots.length === 1 ? 0.4 : -spec.trunk * spec.rootLength + 0.8;
  const sx = root.x * a;
  const sz = root.z * b;
  const ex = sx + root.dx * a;
  const ez = sz + root.dz * b;
  const bow = -0.08 * L * t * t; // apical third curves distally
  return [sx + (ex - sx) * t + bow, y0 + (-L - y0) * t, sz + (ez - sz) * t];
}

function loft(out: { pos: number[]; idx: number[] }, ring: (t: number, theta: number) => [number, number, number], steps: number, seg: number, apex?: [number, number, number], bottomCap?: [number, number, number]) {
  const base = out.pos.length / 3;
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j < seg; j++) out.pos.push(...ring(i / steps, (j / seg) * Math.PI * 2));
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg;
      const a = base + i * seg + j;
      const b = base + i * seg + j2;
      const c = base + (i + 1) * seg + j2;
      const d = base + (i + 1) * seg + j;
      // Rings run downwards (towards the apex): this winding faces outwards.
      out.idx.push(a, b, c, a, c, d);
    }
  }
  const end = apex ?? bottomCap;
  if (end) {
    const tip = out.pos.length / 3;
    out.pos.push(...end);
    const lastRing = base + steps * seg;
    for (let j = 0; j < seg; j++) out.idx.push(lastRing + j, lastRing + ((j + 1) % seg), tip);
  }
}

/** All roots of a tooth (with the root trunk of multi-rooted teeth) as one mesh. */
export function buildRoots(spec: ToothSpec, crown: CrownData): MeshData {
  const out = { pos: [] as number[], idx: [] as number[] };
  const { a, b } = crown.cervical;
  const n = Math.min(spec.shape.n, 2.4);
  if (spec.roots.length > 1) {
    const depth = spec.trunk * spec.rootLength;
    loft(
      out,
      (t, th) => {
        const [px, pz] = superellipse(th, n);
        const f = 0.92 - 0.07 * t;
        return [a * f * px, 0.4 + (-depth - 0.4) * t, b * f * pz];
      },
      3,
      24,
      undefined,
      [0, -depth - 0.6, 0],
    );
  }
  for (const root of spec.roots) {
    loft(
      out,
      (t, th) => {
        const [cx, cy, cz] = rootCentre(spec, crown, root, t);
        const taper = 1 - 0.72 * t ** 2.1; // stays wide, then rounds off near the apex
        const [px, pz] = superellipse(th, n);
        return [cx + root.rx * a * taper * px, cy, cz + root.rz * b * taper * pz];
      },
      10,
      18,
      (() => {
        const [cx, cy, cz] = rootCentre(spec, crown, root, 1);
        return [cx, cy - 0.35, cz] as [number, number, number];
      })(),
    );
  }
  return { positions: new Float32Array(out.pos), indices: new Uint32Array(out.idx) };
}

/** Root-canal filling: a thin tube from the pulp chamber along each root to near the apex. */
export function buildCanals(spec: ToothSpec, crown: CrownData, radius = 0.32): MeshData {
  const out = { pos: [] as number[], idx: [] as number[] };
  const chamber: [number, number, number] = [0, crown.sideHeight * 0.3, 0];
  for (const root of spec.roots) {
    const path: [number, number, number][] = [chamber];
    for (let i = 0; i <= 8; i++) path.push(rootCentre(spec, crown, root, (i / 8) * 0.96));
    tube(out, path, radius);
  }
  return { positions: new Float32Array(out.pos), indices: new Uint32Array(out.idx) };
}

function tube(out: { pos: number[]; idx: number[] }, path: [number, number, number][], radius: number, seg = 8) {
  const base = out.pos.length / 3;
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    const q = path[Math.min(path.length - 1, i + 1)]!;
    const o = path[Math.max(0, i - 1)]!;
    let tx = q[0] - o[0];
    let ty = q[1] - o[1];
    let tz = q[2] - o[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    // A vector perpendicular to the tangent (paths run mostly along y, so x is a safe helper axis).
    let ux = 0;
    let uy = tz;
    let uz = -ty;
    if (Math.hypot(ux, uy, uz) < 1e-3) [ux, uy, uz] = [-tz, 0, tx];
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = ty * uz - tz * uy;
    const vy = tz * ux - tx * uz;
    const vz = tx * uy - ty * ux;
    const r = i === path.length - 1 ? radius * 0.5 : radius;
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      const c = Math.cos(th) * r;
      const s = Math.sin(th) * r;
      out.pos.push(p[0] + ux * c + vx * s, p[1] + uy * c + vy * s, p[2] + uz * c + vz * s);
    }
  }
  for (let i = 0; i < path.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg;
      const a = base + i * seg + j;
      const b = base + i * seg + j2;
      const c = base + (i + 1) * seg + j2;
      const d = base + (i + 1) * seg + j;
      out.idx.push(a, b, c, a, c, d);
    }
  }
}

/** Apex points of every root (periapical lesions are drawn here). */
export function apices(spec: ToothSpec, crown: CrownData): [number, number, number][] {
  return spec.roots.map((r) => rootCentre(spec, crown, r, 1));
}

/** Lathe profile (radius, y) of a threaded implant fixture with its abutment, y = 0 at the platform. */
export function implantProfile(length = 11, radius = 2.0): [number, number][] {
  const pts: [number, number][] = [[0.01, 2.2], [1.6, 2.2], [1.9, 0.2], [radius + 0.1, 0], [radius + 0.1, -0.9]];
  const pitch = 0.9;
  for (let y = -1.1; y > -length + 1.2; y -= pitch / 2) {
    const taper = 1 - 0.25 * Math.max(0, (-y - length * 0.55) / (length * 0.45));
    const thread = Math.round(-y / (pitch / 2)) % 2 === 0 ? 0.42 : 0;
    pts.push([(radius - 0.3 + thread) * taper, y]);
  }
  pts.push([radius * 0.55, -length + 0.4], [0.01, -length]);
  return pts;
}
