/**
 * Generates the synthetic demo radiographs (DICOM) from the procedural anatomy of the 3D chart: the same layered
 * tooth sections that drive the cut-away view (`features/section`) are projected bucco-lingually, as an X-ray beam
 * would pass through the jaw. No real person's anatomy or image is used; every file says so in its header.
 *
 *   npm run demo-radiographs   → writes ../../src/Clinic.Infrastructure/SeedData/images/*.dcm and *.png (previews)
 *   … demo-radiographs.js films.json <folder> [part/parts]   → the films of tools/demo-month, each drawn from that
 *                                                              patient's own chart (*.dcm or *.jpg, with *-small.jpg)
 *
 * Physics (simplified, illustrative): each pixel's attenuation is the background (soft tissue everywhere, alveolar
 * bone below the crest with a trabecular texture, sinus / mandibular canal) plus, for every tooth, the integral over
 * 11 mesio-distal slices of (layer density − background density). The detector signal is 1 − exp(−k·D) with blur,
 * quantum noise and the mild edge enhancement of intra-oral sensor software, stored as 12-bit MONOCHROME2.
 *
 * The teeth match Maya Hassan's seeded chart (demo patient P-1001): 16 root-canal treated with a metal-ceramic crown,
 * 36 occlusal amalgam, 46 mesio-occlusal caries, 47 sealant. Planned work is never drawn (it has not been done).
 *
 * Three transfer syntaxes on purpose, so the seed exercises the decoders: explicit VR little endian (pa-16),
 * RLE lossless (pa-36) and implicit VR little endian with a sequence of undefined length (bw-right).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import { toothSpec } from '../src/features/odontogram/anatomy';
import { clipConvex, computeSection, rect, type Layer, type LayerKind, type SectionState } from '../src/features/section/sectionGeometry';
import { stateFromChart } from '../src/features/section/sectionModel';

const SPACING = 0.04; // mm per pixel (a typical intra-oral sensor bins to 20–40 µm)
const W = 1025; // 41 mm
const H = 775; // 31 mm

/* ---------------- Densities (relative linear attenuation per mm) ---------------- */

const MU_BONE = 0.045;
const MU_CORTEX = 0.11;
const SOFT_TISSUE_D = 0.22; // cheeks and tongue, everywhere
const JAW_THICKNESS = 9; // mm of alveolar bone the beam crosses
const PLATES_D = 0.3; // buccal and lingual cortical plates

const MATERIAL_MU: Record<string, number> = {
  Amalgam: 1.4,
  Composite: 0.14,
  'Glass ionomer': 0.16,
  Temporary: 0.12,
  Zirconia: 0.75,
  'Lithium disilicate': 0.2,
  'Metal-ceramic': 0.2, // porcelain shell; the metal coping is its own layer
  'Full metal': 1.6,
};

const LAYER_MU: Partial<Record<LayerKind, number>> = {
  lesion: 0.012,
  socket: 0.02,
  follicle: 0.02,
  pdl: 0.022,
  enamel: 0.19,
  dentin: 0.12,
  pulp: 0.035,
  inflamedPulp: 0.035,
  cleanedCanal: 0.01,
  rootFilling: 0.45,
  core: 0.22,
  decalcified: 0.09,
  caries: 0.015,
  cavity: 0,
  filling: 0.14,
  sealant: 0.12,
  crown: 0.2,
  coping: 1.3,
  veneer: 0.2,
  implant: 0.9,
  worn: 0,
  crack: 0.01,
};

/** Layers whose real extent across the tooth (bucco-lingually) is narrower than the tooth: |offset| limit. */
const SLICE_LIMIT: Partial<Record<LayerKind, number>> = {
  caries: 0.72,
  decalcified: 0.85,
  filling: 0.6,
  sealant: 0.55,
  pulp: 0.34,
  inflamedPulp: 0.34,
  core: 0.4,
  cavity: 0.55,
};

const muOf = (l: Layer) => (l.material && (l.kind === 'filling' || l.kind === 'crown' || l.kind === 'veneer') ? (MATERIAL_MU[l.material] ?? LAYER_MU[l.kind]!) : LAYER_MU[l.kind]);

/* ---------------- Deterministic randomness ---------------- */

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(1e-12, next());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  return { next, gauss };
}

/* ---------------- Raster helpers ---------------- */

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src.slice();
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[y * w + Math.min(w - 1, Math.max(0, k))]!;
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / n;
      acc += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += tmp[Math.min(h - 1, Math.max(0, k)) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / n;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}

/** Square dilation of a binary mask by r pixels (separable running maximum). */
function dilate(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    // Two passes: within r of the nearest set pixel on the left or on the right.
    let prev = -Infinity;
    for (let x = 0; x < w; x++) {
      if (src[y * w + x]) prev = x;
      if (x - prev <= r) tmp[y * w + x] = 1;
    }
    prev = Infinity;
    for (let x = w - 1; x >= 0; x--) {
      if (src[y * w + x]) prev = x;
      if (prev - x <= r) tmp[y * w + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let prev = -Infinity;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) prev = y;
      if (y - prev <= r) out[y * w + x] = 1;
    }
    prev = Infinity;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) prev = y;
      if (prev - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/** Gaussian blur approximated by three box blurs. */
function gaussian(src: Float32Array, w: number, h: number, sigma: number) {
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2));
  return boxBlur(boxBlur(boxBlur(src, w, h, r), w, h, r), w, h, r);
}

/** Even-odd scanline fill of a polygon (pixel coordinates) into a map, inside a window [x0, x0+bw) × [y0, y0+bh). */
function fillPoly(map: Float32Array, bw: number, bh: number, x0: number, y0: number, poly: [number, number][], value: number, blend = 1) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  }
  const ys = Math.max(y0, Math.ceil(minY - 0.5));
  const ye = Math.min(y0 + bh - 1, Math.floor(maxY - 0.5));
  const xs: number[] = [];
  for (let y = ys; y <= ye; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy)) xs.push(a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(x0, Math.ceil(xs[k]! - 0.5));
      const to = Math.min(x0 + bw - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = from; x <= to; x++) {
        const i = (y - y0) * bw + (x - x0);
        const old = map[i]!;
        map[i] = blend >= 1 || Number.isNaN(old) ? value : old + (value - old) * blend;
      }
    }
  }
}

/* ---------------- Scene ---------------- */

interface Placed {
  tooth: number;
  state: SectionState;
  /** Image x (mm) of the tooth's h = 0, and the direction of h (+1: mesial to the viewer's right). */
  x0: number;
  mirror: 1 | -1;
  /** Image y (mm) of the cemento-enamel junction. */
  cejY: number;
  upper: boolean;
  /** A tooth still growing in the bone: its crown is there, its root is not. */
  germ?: boolean;
}

const natural = (extra: Partial<SectionState> = {}): SectionState => ({ tooth: 'natural', perio: null, caries: '', fillings: [], wear: '', ...extra });

/** Mesio-distal extent of the crown (h range of enamel and crown layers at the central slice). */
function crownExtent(tooth: number, state: SectionState): [number, number] {
  const s = computeSection(tooth, { axis: 'md', offset: 0 }, state);
  let lo = Infinity;
  let hi = -Infinity;
  for (const l of s.layers) {
    if (l.kind !== 'enamel' && l.kind !== 'crown' && l.kind !== 'dentin') continue;
    for (const p of l.polys) for (const [h, y] of p) if (y > 0) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  }
  // A gap, an implant without its crown: as wide as the tooth that was there.
  return lo > hi ? crownExtent(tooth, natural()) : [lo, hi];
}

/** Places teeth left to right in contact, the row centred so that `anchor` sits at `anchorX` (mm). */
function row(teeth: { tooth: number; state: SectionState }[], side: 1 | -1 | ((tooth: number) => 1 | -1), cejY: number, anchor: number, anchorX: number): Placed[] {
  let cursor = 0;
  const placed: Placed[] = [];
  for (const t of teeth) {
    const mirror = typeof side === 'number' ? side : side(t.tooth);
    const [lo, hi] = crownExtent(t.tooth, t.state);
    const left = mirror === 1 ? lo : -hi;
    const right = mirror === 1 ? hi : -lo;
    const x0 = cursor - left - 0.08; // slight overlap at the contact
    placed.push({ ...t, x0, mirror, cejY, upper: [1, 2, 5, 6].includes(Math.floor(t.tooth / 10)) });
    cursor = x0 + right;
  }
  const a = placed.find((p) => p.tooth === anchor)!;
  const [lo, hi] = crownExtent(a.tooth, a.state);
  const centre = a.x0 + (a.mirror === 1 ? (lo + hi) / 2 : -(lo + hi) / 2);
  const shift = anchorX - centre;
  return placed.map((p) => ({ ...p, x0: p.x0 + shift }));
}

interface Extras {
  /** Upper and lower bone crest (image y, mm) as functions of x; null when that jaw is not in the image. */
  upperCrest: ((x: number) => number) | null;
  lowerCrest: ((x: number) => number) | null;
  sinusFloor?: (x: number) => number;
  canal?: (x: number) => number;
}

function render(teeth: Placed[], extras: Extras, seed: number, SLICES = 41): Float32Array {
  const R = rng(seed);
  const D = new Float32Array(W * H);
  /** Where the crest cortex is (added later, only between the teeth). */
  const crestLine = new Float32Array(W * H);
  /** Fraction of slices in which a tooth covers each pixel. */
  const cover = new Float32Array(W * H);

  // Trabecular texture: the zero crossings of band-passed noise form a network of thin struts around marrow spaces
  // (about 0.3–0.6 mm apart), with a slow variation of density on top.
  const white = new Float32Array(W * H);
  for (let i = 0; i < white.length; i++) white[i] = R.gauss();
  const fine = gaussian(white, W, H, 2.6);
  const coarse = gaussian(white, W, H, 8);
  const broad = gaussian(white, W, H, 28);
  const band = new Float32Array(W * H);
  let sd = 0;
  let sdb = 0;
  for (let i = 0; i < band.length; i++) {
    band[i] = fine[i]! - coarse[i]!;
    sd += band[i]! * band[i]!;
    sdb += broad[i]! * broad[i]!;
  }
  sd = Math.sqrt(sd / band.length) || 1;
  sdb = Math.sqrt(sdb / band.length) || 1;
  const tex = new Float32Array(W * H);
  for (let i = 0; i < tex.length; i++) {
    const n = band[i]! / sd;
    const strut = Math.exp(-((n / 0.45) ** 2)); // 1 on a strut, 0 in the marrow
    tex[i] = 0.55 * (strut - 0.33) + 0.12 * (broad[i]! / sdb);
  }
  const stretched = gaussian(tex, W, H, 0.8);

  const inBone = (xMm: number, yMm: number) =>
    (extras.upperCrest !== null && yMm < extras.upperCrest(xMm)) || (extras.lowerCrest !== null && yMm > extras.lowerCrest(xMm));

  // Background.
  for (let py = 0; py < H; py++) {
    const y = (py + 0.5) * SPACING;
    for (let px = 0; px < W; px++) {
      const x = (px + 0.5) * SPACING;
      let d = SOFT_TISSUE_D;
      if (inBone(x, y)) {
        const crest = extras.upperCrest && y < extras.upperCrest(x) ? extras.upperCrest(x) - y : extras.lowerCrest ? y - extras.lowerCrest(x) : 99;
        // The crest is cortical for its first 0.3 mm; plates thicken away from it.
        const ramp = Math.min(1, crest / 2.5);
        d += MU_BONE * JAW_THICKNESS * (1 + stretched[py * W + px]!) * (0.75 + 0.25 * ramp) + PLATES_D * ramp;
        if (crest < 0.3) crestLine[py * W + px] = 1;
      } else {
        // Gum over the crest and between the teeth (interdental papilla), thinning towards the contact.
        const gap = extras.upperCrest && y >= extras.upperCrest(x) && (!extras.lowerCrest || y - extras.upperCrest(x) < extras.lowerCrest(x) - y)
          ? y - extras.upperCrest(x)
          : extras.lowerCrest && y <= extras.lowerCrest(x) ? extras.lowerCrest(x) - y : 99;
        if (gap < 3.5) d += 0.2 * (1 - gap / 3.5);
      }
      if (extras.sinusFloor) {
        const f = extras.sinusFloor(x);
        if (y < f) d -= MU_BONE * JAW_THICKNESS * 0.75 * Math.min(1, (f - y) / 1.2);
        if (Math.abs(y - f) < 0.28) d += MU_CORTEX * 3.2 * (1 - Math.abs(y - f) / 0.28);
      }
      if (extras.canal) {
        const c = extras.canal(x);
        const dist = Math.abs(y - c);
        if (dist < 1.35) d -= MU_BONE * 3.2;
        if (Math.abs(dist - 1.45) < 0.22) d += MU_CORTEX * 2.2 * (1 - Math.abs(dist - 1.45) / 0.22);
      }
      D[py * W + px] = d;
    }
  }

  // Teeth: slices across the tooth, each painted in layer order (later layers cover earlier ones).
  for (const t of teeth) {
    const offsets = Array.from({ length: SLICES }, (_, i) => -0.92 + (1.84 * i) / (SLICES - 1));
    const sections = offsets.map((o) => computeSection(t.tooth, { axis: 'md', offset: o }, t.state));
    if (t.germ) {
      const grown = rect(-50, 50, -(toothSpec(t.tooth).crownHeight + 4.2), 60);
      for (const s of sections) for (const l of s.layers) if (l.kind !== 'follicle') l.polys = l.polys.map((p) => clipConvex(p, grown));
    }
    // The section plane slides over the central part of the tooth only; each slice stands for an equal share of the
    // tooth's real bucco-lingual depth, so the tooth attenuates as much as its full thickness would.
    const dz = (toothSpec(t.tooth).depth * 0.92) / SLICES;
    const toPx = ([h, yy]: [number, number]): [number, number] => {
      const xMm = t.x0 + t.mirror * h;
      const yMm = t.upper ? t.cejY + yy : t.cejY - yy;
      return [xMm / SPACING, yMm / SPACING];
    };
    // Window of the tooth in pixels.
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const s of sections)
      for (const l of s.layers)
        if (l.kind !== 'bone' && l.kind !== 'gum' && l.kind !== 'pocket')
          for (const p of l.polys)
            for (const pt of p) {
              const [x, y] = toPx(pt);
              bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
            }
    const x0 = Math.max(0, Math.floor(bx0) - 12);
    const y0 = Math.max(0, Math.floor(by0) - 12);
    const bw = Math.min(W, Math.ceil(bx1) + 12) - x0;
    const bh = Math.min(H, Math.ceil(by1) + 12) - y0;
    if (bw <= 0 || bh <= 0) continue;
    const map = new Float32Array(bw * bh);

    sections.forEach((s, si) => {
      map.fill(NaN);
      const off = Math.abs(offsets[si]!);
      for (const l of s.layers) {
        // Bone, gum and pocket come from the background; the ligament space and lamina dura are added after projection.
        if (l.planned || l.kind === 'bone' || l.kind === 'gum' || l.kind === 'pocket' || l.kind === 'pdl') continue;
        const limit = SLICE_LIMIT[l.kind];
        if (limit !== undefined && off > limit) continue;
        // Narrow inner layers fade out towards their bucco-lingual edge instead of stopping abruptly.
        const blend = limit === undefined ? 1 : Math.min(1, (limit - off) / (0.4 * limit));
        const mu = muOf(l);
        if (mu === undefined) continue;
        for (const p of l.polys) fillPoly(map, bw, bh, x0, y0, p.map(toPx), mu, blend);
      }
      for (let yy = 0; yy < bh; yy++) {
        const yMm = (y0 + yy + 0.5) * SPACING;
        for (let xx = 0; xx < bw; xx++) {
          const v = map[yy * bw + xx]!;
          if (Number.isNaN(v)) continue;
          const xMm = (x0 + xx + 0.5) * SPACING;
          const bg = inBone(xMm, yMm) ? MU_BONE : 0;
          D[(y0 + yy) * W + (x0 + xx)] += (v - bg) * dz;
          cover[(y0 + yy) * W + (x0 + xx)] += 1 / SLICES;
        }
      }
    });
  }

  for (let i = 0; i < D.length; i++) if (crestLine[i]) D[i] += MU_CORTEX * 2.2 * Math.max(0, 1 - 2.5 * cover[i]!);

  // Ligament space and lamina dura appear where the beam runs along the socket wall: just outside the projected root
  // outline, inside the bone. A dark band of 0.24 mm, then a bright cortical line of about 0.22 mm.
  const mask = new Uint8Array(W * H);
  const smooth = gaussian(cover, W, H, 0.8);
  for (let i = 0; i < mask.length; i++) mask[i] = smooth[i]! > 0.12 ? 1 : 0;
  const near = dilate(mask, W, H, 6);
  const far = dilate(mask, W, H, 12);
  for (let py = 0; py < H; py++) {
    const y = (py + 0.5) * SPACING;
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      if (mask[i] || !far[i] || !inBone((px + 0.5) * SPACING, y)) continue;
      D[i] += near[i] ? -(MU_BONE - 0.022) * 3.2 : MU_CORTEX * 1.8;
    }
  }

  // Detector: blur (focal spot and sensor), signal, quantum noise, edge enhancement.
  const blurred = gaussian(D, W, H, 1.1);
  const K = 1.05;
  const sig = new Float32Array(W * H);
  for (let i = 0; i < sig.length; i++) {
    const transmitted = Math.exp(-K * blurred[i]!);
    sig[i] = 1 - transmitted + 0.011 * Math.sqrt(transmitted) * R.gauss();
  }
  const halo = gaussian(sig, W, H, 5);
  const out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = sig[i]! + 0.35 * (sig[i]! - halo[i]!);
  return out;
}

/** Maps the signal to 12 bits with a gentle curve; returns the pixels and a window that frames them. */
function toPixels(sig: Float32Array) {
  const sorted = Float32Array.from(sig).sort();
  const lo = sorted[Math.floor(sorted.length * 0.005)]!;
  const hi = sorted[Math.floor(sorted.length * 0.9995)]!;
  const px = new Uint16Array(sig.length);
  for (let i = 0; i < sig.length; i++) {
    const t = Math.max(0, Math.min(1, (sig[i]! - lo) / (hi - lo)));
    px[i] = Math.round(Math.pow(t, 1.15) * 4000 + 40);
  }
  const s2 = Uint16Array.from(px).sort();
  const wLo = s2[Math.floor(s2.length * 0.01)]!;
  const wHi = s2[Math.floor(s2.length * 0.995)]!;
  return { px, center: Math.round((wLo + wHi) / 2), width: Math.max(64, wHi - wLo) };
}

/* ---------------- DICOM writer ---------------- */

const LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);

function pad(buf: Buffer, vr: string) {
  if (buf.length % 2 === 0) return buf;
  return Buffer.concat([buf, Buffer.from([vr === 'UI' || vr === 'OB' ? 0 : 0x20])]);
}

type El = { tag: number; vr: string; value: Buffer } | { tag: number; vr: 'SQ'; items: El[][] };

const str = (tag: number, vr: string, s: string): El => ({ tag, vr, value: Buffer.from(s, 'latin1') });
const us = (tag: number, v: number): El => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v);
  return { tag, vr: 'US', value: b };
};

function encode(el: El, explicitVr: boolean): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt16LE(el.tag >>> 16, 0);
  head.writeUInt16LE(el.tag & 0xffff, 2);
  if ('items' in el) {
    // Sequence of undefined length, items of undefined length.
    const parts: Buffer[] = [];
    for (const item of el.items) {
      const ih = Buffer.alloc(8);
      ih.writeUInt16LE(0xfffe, 0); ih.writeUInt16LE(0xe000, 2); ih.writeUInt32LE(0xffffffff, 4);
      const ie = Buffer.alloc(8);
      ie.writeUInt16LE(0xfffe, 0); ie.writeUInt16LE(0xe00d, 2);
      parts.push(ih, ...item.map((e) => encode(e, explicitVr)), ie);
    }
    const se = Buffer.alloc(8);
    se.writeUInt16LE(0xfffe, 0); se.writeUInt16LE(0xe0dd, 2);
    const len = Buffer.alloc(explicitVr ? 8 : 4);
    if (explicitVr) { len.write('SQ', 0, 'latin1'); len.writeUInt32LE(0xffffffff, 4); }
    else len.writeUInt32LE(0xffffffff, 0);
    return Buffer.concat([head, len, ...parts, se]);
  }
  const value = pad(el.value, el.vr);
  let len: Buffer;
  if (!explicitVr) {
    len = Buffer.alloc(4);
    len.writeUInt32LE(value.length);
  } else if (LONG_VRS.has(el.vr)) {
    len = Buffer.alloc(8);
    len.write(el.vr, 0, 'latin1');
    len.writeUInt32LE(value.length, 4);
  } else {
    len = Buffer.alloc(4);
    len.write(el.vr, 0, 'latin1');
    len.writeUInt16LE(value.length, 2);
  }
  return Buffer.concat([head, len, value]);
}

/** PackBits, as DICOM RLE (PS3.5 Annex G) uses it, one row at a time. */
function packBits(row: Uint8Array): Buffer {
  const out: number[] = [];
  let i = 0;
  while (i < row.length) {
    let run = 1;
    while (i + run < row.length && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 3) {
      out.push((257 - run) & 0xff, row[i]!);
      i += run;
      continue;
    }
    const start = i;
    let lit = 0;
    while (i < row.length && lit < 128) {
      if (i + 2 < row.length && row[i] === row[i + 1] && row[i] === row[i + 2]) break;
      i++;
      lit++;
    }
    out.push(lit - 1);
    for (let k = start; k < start + lit; k++) out.push(row[k]!);
  }
  return Buffer.from(out);
}

function rleFrame(px: Uint16Array, w: number, h: number): Buffer {
  const segments: Buffer[] = [];
  for (const shift of [8, 0]) {
    const parts: Buffer[] = [];
    const rowBytes = new Uint8Array(w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) rowBytes[x] = (px[y * w + x]! >> shift) & 0xff;
      parts.push(packBits(rowBytes));
    }
    let seg = Buffer.concat(parts);
    if (seg.length % 2) seg = Buffer.concat([seg, Buffer.from([0])]);
    segments.push(seg);
  }
  const header = Buffer.alloc(64);
  header.writeUInt32LE(segments.length, 0);
  let offset = 64;
  segments.forEach((s, i) => {
    header.writeUInt32LE(offset, 4 + i * 4);
    offset += s.length;
  });
  return Buffer.concat([header, ...segments]);
}

const uid = (name: string) => `2.25.${BigInt('0x' + crypto.createHash('sha256').update(`dental-clinic-demo:${name}`).digest('hex').slice(0, 32)).toString()}`;

const SYNTAX = { explicit: '1.2.840.10008.1.2.1', implicit: '1.2.840.10008.1.2', rle: '1.2.840.10008.1.2.5' } as const;
const SOP_CLASS = '1.2.840.10008.5.1.4.1.1.1.3'; // Digital Intra-Oral X-Ray Image Storage – For Presentation

const MAYA = { patient: 'Hassan^Maya', code: 'P-1001', born: '19970614', day: '', spacing: SPACING };

function dicom(name: string, description: string, syntax: keyof typeof SYNTAX, pix: { px: Uint16Array; center: number; width: number }, who = MAYA): Buffer {
  const sop = uid(`${name}:sop`);
  const meta: El[] = [
    { tag: 0x00020001, vr: 'OB', value: Buffer.from([0, 1]) },
    str(0x00020002, 'UI', SOP_CLASS),
    str(0x00020003, 'UI', sop),
    str(0x00020010, 'UI', SYNTAX[syntax]),
    str(0x00020012, 'UI', uid('implementation')),
    str(0x00020013, 'SH', 'DENTALCLINIC_DEMO'),
  ];
  const metaBody = Buffer.concat(meta.map((e) => encode(e, true)));
  const groupLength = Buffer.alloc(4);
  groupLength.writeUInt32LE(metaBody.length);
  const explicitVr = syntax !== 'implicit';
  const ds: El[] = [
    str(0x00080005, 'CS', 'ISO_IR 100'),
    str(0x00080008, 'CS', 'DERIVED\\PRIMARY'),
    str(0x00080016, 'UI', SOP_CLASS),
    str(0x00080018, 'UI', sop),
    // Dates are left empty: the record's "date taken" is the source of truth for these demo files.
    str(0x00080020, 'DA', who.day),
    str(0x00080060, 'CS', 'IO'),
    str(0x00080070, 'LO', 'Dental Clinic synthetic generator'),
    str(0x00081030, 'LO', 'Synthetic demonstration radiograph'),
    str(0x0008103e, 'LO', description),
    str(0x00100010, 'PN', who.patient),
    str(0x00100020, 'LO', who.code),
    str(0x00100030, 'DA', who.born),
    str(0x00180015, 'CS', 'JAW'),
    str(0x0020000d, 'UI', uid(`${name}:study`)),
    str(0x0020000e, 'UI', uid(`${name}:series`)),
    str(0x00204000, 'LT', 'SYNTHETIC IMAGE generated from the Dental Clinic procedural tooth model. Not a real person; not for diagnosis.'),
    us(0x00280002, 1),
    str(0x00280004, 'CS', 'MONOCHROME2'),
    us(0x00280010, H),
    us(0x00280011, W),
    str(0x00181164, 'DS', `${who.spacing}\\${who.spacing}`),
    us(0x00280100, 16),
    us(0x00280101, 12),
    us(0x00280102, 11),
    us(0x00280103, 0),
    str(0x00281050, 'DS', String(pix.center)),
    str(0x00281051, 'DS', String(pix.width)),
    str(0x00282110, 'CS', '00'),
    str(0x00280301, 'CS', 'NO'),
  ];
  if (syntax === 'implicit') {
    // A sequence of undefined length before the pixels, as many devices write; readers must skip it correctly.
    ds.push({ tag: 0x00400275, vr: 'SQ', items: [[str(0x00401001, 'SH', 'DEMO-1'), str(0x00321060, 'LO', 'Bitewing pair (synthetic)')]] });
  }
  ds.sort((a, b) => a.tag - b.tag);
  const body = Buffer.concat(ds.map((e) => encode(e, explicitVr)));
  let pixels: Buffer;
  const raw = Buffer.from(pix.px.buffer, pix.px.byteOffset, pix.px.byteLength); // little endian host
  if (syntax === 'rle') {
    const frame = rleFrame(pix.px, W, H);
    const item = (data: Buffer) => {
      const h = Buffer.alloc(8);
      h.writeUInt16LE(0xfffe, 0); h.writeUInt16LE(0xe000, 2); h.writeUInt32LE(data.length, 4);
      return Buffer.concat([h, data]);
    };
    const head = Buffer.alloc(12);
    head.writeUInt16LE(0x7fe0, 0); head.writeUInt16LE(0x0010, 2); head.write('OB', 4, 'latin1'); head.writeUInt32LE(0xffffffff, 8);
    const end = Buffer.alloc(8);
    end.writeUInt16LE(0xfffe, 0); end.writeUInt16LE(0xe0dd, 2);
    pixels = Buffer.concat([head, item(Buffer.alloc(0)), item(frame), end]);
  } else {
    pixels = encode({ tag: 0x7fe00010, vr: 'OW', value: raw }, explicitVr);
  }
  return Buffer.concat([
    Buffer.alloc(128),
    Buffer.from('DICM', 'latin1'),
    encode({ tag: 0x00020000, vr: 'UL', value: groupLength }, true),
    metaBody,
    body,
    pixels,
  ]);
}

/* ---------------- PNG preview ---------------- */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** An 8-bit greyscale preview (longest side 320 px), windowed like the viewer's default. */
function preview(pix: { px: Uint16Array; center: number; width: number }, side = 320): Buffer {
  const scale = side / Math.max(W, H);
  const tw = Math.round(W * scale);
  const th = Math.round(H * scale);
  const lo = pix.center - pix.width / 2;
  const raw = Buffer.alloc((tw + 1) * th);
  for (let y = 0; y < th; y++) {
    raw[y * (tw + 1)] = 0; // filter: none
    for (let x = 0; x < tw; x++) {
      let acc = 0;
      let n = 0;
      const sx0 = Math.floor(x / scale), sx1 = Math.min(W, Math.floor((x + 1) / scale));
      const sy0 = Math.floor(y / scale), sy1 = Math.min(H, Math.floor((y + 1) / scale));
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) { acc += pix.px[sy * W + sx]!; n++; }
      const v = (acc / Math.max(1, n) - lo) / pix.width;
      raw[y * (tw + 1) + 1 + x] = Math.round(Math.max(0, Math.min(1, v)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(tw, 0);
  ihdr.writeUInt32BE(th, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- The three demo radiographs ---------------- */

const healthy = (tooth: number) => ({ tooth, state: natural() });
const t16 = { tooth: 16, state: natural({ pulp: 'filled', access: 'filled', crown: { material: 'Metal-ceramic' } }) };
const t36 = { tooth: 36, state: natural({ fillings: [{ surfaces: 'O', material: 'Amalgam' }] }) };
const t46 = { tooth: 46, state: natural({ caries: 'MO' }) };
const t47 = { tooth: 47, state: natural({ sealant: {} }) };
const wave = (base: number, amp: number, period: number, phase = 0) => (x: number) => base + amp * Math.sin((x / period) * 2 * Math.PI + phase);

/**
 * Moves the whole picture as a differently placed sensor would (Phase 4c demo: a film taken on another day): rotation
 * in degrees and scale about the image centre, then a shift in millimetres. Bilinear, edges clamped.
 */
function reposition(sig: Float32Array, { degrees, dxMm, dyMm, scale }: { degrees: number; dxMm: number; dyMm: number; scale: number }) {
  const out = new Float32Array(W * H);
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = W / 2;
  const cy = H / 2;
  const dx = dxMm / SPACING;
  const dy = dyMm / SPACING;
  const at = (x: number, y: number) => sig[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))]!;
  for (let py = 0; py < H; py++)
    for (let px = 0; px < W; px++) {
      // Output pixel → source pixel: undo the shift, then the rotation and scale.
      const ux = (px + 0.5 - cx - dx) / scale;
      const uy = (py + 0.5 - cy - dy) / scale;
      const sx = cos * ux + sin * uy + cx - 0.5;
      const sy = -sin * ux + cos * uy + cy - 0.5;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      out[py * W + px] = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    }
  return out;
}

/* ---------------- Films for a list of patients (tools/demo-month) ---------------- */

interface FilmJob {
  name: string;
  patient: string;
  born: string;
  day: string;
  kind: 'bitewing' | 'periapical';
  tooth: number;
  dicom: boolean;
  age: number;
  text: string;
  seed: number;
  teeth: { tooth: number; entries: { condition: string; surfaces: string; status: string; material: string | null }[] }[];
  /** Attachment loss in mm at the mesial and distal side of a tooth, from the gum chart. */
  gums?: { tooth: number; mesial: number; distal: number }[];
}

/** About the age at which each permanent tooth is through (upper, lower; central incisor to wisdom tooth). */
const THROUGH = { upper: [7, 8, 11, 10, 11, 6, 12, 18], lower: [6, 7, 10, 10, 11, 6, 12, 18] };
const rightSide = (tooth: number) => [1, 4, 5, 8].includes(Math.floor(tooth / 10));
const direction = (tooth: number): 1 | -1 => (rightSide(tooth) ? 1 : -1);

interface Mouth { tooth: number; state: SectionState; germ?: boolean }

/** The teeth of a jaw at that age, from the viewer's left to right, with the gaps and what was done to each of them. */
function jaw(job: FilmJob, upper: boolean): Mouth[] {
  const chart = new Map(job.teeth.map((t) => [t.tooth, t.entries]));
  const quadrant = (q: number) =>
    Array.from({ length: 8 }, (_, i) => {
      const permanent = q * 10 + i + 1;
      const primary = (q + 4) * 10 + i + 1;
      const through = job.age >= (upper ? THROUGH.upper : THROUGH.lower)[i]!;
      if (i < 5 && !through && !chart.has(permanent)) return primary;
      // The second permanent molar is already visible in the bone before it comes through.
      return through || chart.has(permanent) || (i === 6 && job.age >= 6) ? permanent : 0;
    }).filter(Boolean);
  const teeth = upper ? [...quadrant(1).reverse(), ...quadrant(2)] : [...quadrant(4).reverse(), ...quadrant(3)];
  return teeth.map((tooth) => {
    if (tooth < 50 && tooth % 10 === 7 && job.age < (upper ? THROUGH.upper : THROUGH.lower)[6]! && !chart.has(tooth)) return { tooth, state: natural({ tooth: 'unerupted' }), germ: true };
    // Planned work has not been done: it is never on a film. Decay is gone once the root canals are filled.
    const all = (chart.get(tooth) ?? []).filter((e) => e.status !== 'planned');
    const done = all.some((e) => e.condition === 'rct') ? all.filter((e) => e.condition !== 'caries') : all;
    const state = stateFromChart(done as Parameters<typeof stateFromChart>[0], null);
    if (state.tooth === 'implant' && !state.crown) state.implant = { stage: 'fixture' };
    return { tooth, state };
  });
}

/** Bone level along the picture: healthy, or lower where the gum chart shows lost attachment, with smooth steps between the teeth. */
function crestOf(teeth: Placed[], job: FilmJob, amp: number, phase: number) {
  const gums = new Map((job.gums ?? []).map((g) => [g.tooth, g]));
  // One level per space between two teeth (the worse of both sides), and their mean behind the tooth.
  const sides = teeth.map((t) => {
    const [lo, hi] = crownExtent(t.tooth, t.state);
    const g = gums.get(t.tooth);
    const [distal, mesial] = [g?.distal ?? 0, g?.mesial ?? 0].map((x) => Math.min(5, x)) as [number, number];
    // h grows towards the mesial side of the tooth.
    return t.mirror === 1 ? { from: t.x0 + lo, to: t.x0 + hi, left: distal, right: mesial } : { from: t.x0 - hi, to: t.x0 - lo, left: mesial, right: distal };
  });
  const between = sides.slice(1).map((s, i) => Math.max(s.left, sides[i]!.right));
  const points: [number, number][] = sides.flatMap((s, i): [number, number][] => {
    const left = between[i - 1] ?? s.left;
    const right = between[i] ?? s.right;
    return [[s.from, left], [(s.from + s.to) / 2, (left + right) / 2]];
  });
  if (sides.length) points.push([sides.at(-1)!.to, sides.at(-1)!.right]);
  const { cejY, upper } = teeth[0]!;
  return (x: number) => {
    let loss = points.length ? points[0]![1] : 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const [x0, a] = points[i]!;
      const [x1, b] = points[i + 1]!;
      if (x >= x1) loss = b;
      else if (x > x0) loss = a + (b - a) * (0.5 - 0.5 * Math.cos((Math.PI * (x - x0)) / (x1 - x0)));
    }
    const level = 1.7 + loss + amp * Math.sin((x / 9.5) * 2 * Math.PI + phase);
    return upper ? cejY - level : cejY + level;
  };
}

/** The premolars growing between the roots of the baby molars. */
const successors = (teeth: Placed[], job: FilmJob): Placed[] =>
  job.age < 4
    ? []
    : teeth.filter((t) => t.tooth > 50 && t.tooth % 10 >= 4 && t.state.tooth === 'natural').map((t) => {
        const tooth = t.tooth - 40;
        const [lo, hi] = crownExtent(t.tooth, t.state);
        const [a, b] = crownExtent(tooth, natural());
        return { ...t, tooth, state: natural({ tooth: 'unerupted' as const }), germ: true, x0: t.x0 + (t.mirror * (lo + hi - a - b)) / 2, cejY: t.cejY + (t.upper ? 2 : -2) };
      });

function filmOf(job: FilmJob) {
  const R = rng(job.seed * 7 + 3);
  const vary = (spread: number) => (R.next() * 2 - 1) * spread;
  /** The teeth around one tooth, those outside the sensor left out. */
  const around = (upper: boolean, anchor: number, cejY: number, x: number) => {
    const all = jaw(job, upper);
    const at = all.findIndex((t) => t.tooth === anchor);
    if (at < 0) throw new Error(`${job.name}: ${anchor} is not in the mouth of a ${job.age}-year-old`);
    return row(all.slice(Math.max(0, at - 5), at + 6), direction, cejY, anchor, x).filter((t) => t.x0 > -6 && t.x0 < W * SPACING + 6);
  };
  const seen = (teeth: Placed[]) => teeth.filter((t) => t.state.tooth !== 'absent');
  const place = Math.floor(job.tooth / 10);
  const upper = [1, 2, 5, 6].includes(place);
  let teeth: Placed[];
  let extras: Extras;
  if (job.kind === 'bitewing') {
    // Both jaws of one side, crowns meeting in the middle.
    const opposite = place > 4 ? [8, 7, 6, 5][place - 5]! : [4, 3, 2, 1][place - 1]!;
    const n = Math.min(job.tooth % 10, 7);
    const partner = [n, n - 1, n - 2].map((k) => opposite * 10 + k).concat([n, n - 1, n - 2].map((k) => (opposite > 4 ? opposite - 4 : opposite + 4) * 10 + k)).find((t) => jaw(job, !upper).some((x) => x.tooth === t))!;
    const [top, low] = upper ? [job.tooth, partner] : [partner, job.tooth];
    // The sensor lies behind the canine: premolars towards its front edge, molars in the middle.
    const front = place > 4 ? [0, 0, 0, 0, 9, 17][job.tooth % 10] ?? 20.5 : [0, 0, 0, 0, 5.5, 12.5][job.tooth % 10] ?? 20.5;
    const x = (rightSide(job.tooth) ? W * SPACING - front : front) + vary(0.8);
    const above = around(true, top, 8.3, x);
    const below = around(false, low, 22.7, x + (rightSide(job.tooth) ? 2 : -2));
    teeth = [...above, ...below];
    extras = { upperCrest: crestOf(above, job, 0.15, vary(3)), lowerCrest: crestOf(below, job, 0.15, vary(3)) };
    teeth.push(...successors(above, job), ...successors(below, job));
  } else {
    const back = job.tooth % 10 >= (place > 4 ? 4 : 5);
    const cejY = upper ? 19.6 : back ? 9.8 : 11;
    teeth = around(upper, job.tooth, cejY, 20.5 + vary(1.5));
    const crest = crestOf(teeth, job, 0.18, vary(3));
    teeth.push(...successors(teeth, job));
    const [a, b, c] = [vary(1.2), vary(3), vary(3)];
    extras = upper
      ? { upperCrest: crest, lowerCrest: null, ...(back && job.age >= 14 ? { sinusFloor: (x: number) => 4.4 + a + 0.0035 * (x - 21) ** 2 + 0.45 * Math.sin(x / 4.1 + b) + 0.25 * Math.sin(x / 1.9 + c) } : {}) }
      : { upperCrest: null, lowerCrest: crest, ...(back && job.age >= 14 ? { canal: (x: number) => 27.4 + a * 0.5 + (x - 20) * 0.05 } : {}) };
  }
  // Never held twice in the same way: a little turned and shifted, and enlarged just enough to keep the edges covered.
  const move = { degrees: vary(1.6), dxMm: vary(0.35), dyMm: vary(0.35), scale: 1.075 };
  return { pix: toPixels(reposition(render(seen(teeth), extras, job.seed, job.tooth % 10 <= 3 ? 41 : 21), move)), spacing: Number((SPACING / move.scale).toFixed(4)) };
}

/** Greyscale JPEG of the windowed picture, at most `side` pixels wide. */
function jpeg(pix: { px: Uint16Array; center: number; width: number }, side: number, quality: number): Buffer {
  const codec = createRequire(path.join(process.cwd(), 'package.json'))('playwright-core/lib/utilsBundle').jpegjs as { encode(image: { data: Buffer; width: number; height: number }, quality: number): { data: Buffer } };
  const scale = Math.min(1, side / W);
  const width = Math.round(W * scale);
  const height = Math.round(H * scale);
  const data = Buffer.alloc(width * height * 4, 255);
  const low = pix.center - pix.width / 2;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let sy = Math.floor(y / scale); sy < Math.min(H, Math.ceil((y + 1) / scale)); sy++)
        for (let sx = Math.floor(x / scale); sx < Math.min(W, Math.ceil((x + 1) / scale)); sx++) { sum += pix.px[sy * W + sx]!; n++; }
      data.fill(Math.round(Math.max(0, Math.min(1, (sum / n - low) / pix.width)) * 255), (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  return codec.encode({ data, width, height }, quality).data;
}

function drawList(list: string, folder: string, part = '0/1') {
  const [mine, parts] = part.split('/').map(Number) as [number, number];
  fs.mkdirSync(folder, { recursive: true });
  const all = JSON.parse(fs.readFileSync(list, 'utf8')) as FilmJob[];
  let drawn = 0;
  const started = Date.now();
  all.forEach((job, i) => {
    if (i % parts !== mine) return;
    const small = path.join(folder, `${job.name}-small.jpg`);
    if (fs.existsSync(small)) return; // drawn in an earlier run
    const { pix, spacing } = filmOf(job);
    const words = job.patient.split(' ');
    const label = `${job.kind === 'bitewing' ? 'Bitewing' : 'Periapical'} ${job.tooth} (synthetic)`;
    if (job.dicom) fs.writeFileSync(path.join(folder, `${job.name}.dcm`), dicom(`month:${job.name}`, label, i % 3 === 0 ? 'rle' : 'explicit', pix, { patient: `${words.at(-1)}^${words.slice(0, -1).join(' ')}`, code: '', born: job.born, day: job.day, spacing }));
    else fs.writeFileSync(path.join(folder, `${job.name}.jpg`), jpeg(pix, W, 84));
    fs.writeFileSync(small, jpeg(pix, 480, 80)); // last: a half-written film is drawn again
    drawn++;
  });
  console.log(`part ${mine + 1} of ${parts}: ${drawn} films in ${Math.round((Date.now() - started) / 1000)} s`);
}

if (process.argv[2]?.endsWith('.json')) {
  drawList(process.argv[2], process.argv[3]!, process.argv[4]);
  process.exit(0);
}

const outDir = path.resolve(process.argv[2] ?? path.join(process.cwd(), '../../src/Clinic.Infrastructure/SeedData/images'));
fs.mkdirSync(outDir, { recursive: true });
// ONLY=name,name generates just those files (the others are deterministic and already committed).
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;

const jobs: {
  name: string;
  description: string;
  syntax: keyof typeof SYNTAX;
  teeth: Placed[];
  extras: Extras;
  seed: number;
  move?: Parameters<typeof reposition>[1];
}[] = [
  {
    // Upper right molar region: crowns at the bottom, mesial (towards 14) on the viewer's right.
    name: 'pa-16',
    description: 'Periapical 16 region (synthetic)',
    syntax: 'explicit',
    teeth: row([healthy(18), healthy(17), t16, healthy(15), healthy(14)], 1, 19.6, 16, 20.5),
    extras: { upperCrest: wave(19.6 - 1.7, 0.18, 9), lowerCrest: null, sinusFloor: (x) => 4.6 + 0.0035 * (x - 21) ** 2 + 0.45 * Math.sin(x / 4.1 + 0.6) + 0.25 * Math.sin(x / 1.9) },
    seed: 16,
  },
  {
    // Lower left molar region: crowns at the top, mesial (towards 34) on the viewer's left.
    name: 'pa-36',
    description: 'Periapical 36 region (synthetic)',
    syntax: 'rle',
    teeth: row([healthy(34), healthy(35), t36, healthy(37), healthy(38)], -1, 9.8, 36, 20.5),
    extras: { upperCrest: null, lowerCrest: wave(9.8 + 1.7, 0.18, 10), canal: (x) => 27.6 + (x - 20) * 0.05 },
    seed: 36,
  },
  {
    // Right bitewing: upper and lower crowns meeting in the middle; lower row half a cusp mesial (class I).
    name: 'bw-right',
    description: 'Bitewing right (synthetic)',
    syntax: 'implicit',
    teeth: [
      ...row([healthy(18), healthy(17), t16, healthy(15), healthy(14)], 1, 8.3, 16, 19.5),
      ...row([healthy(48), t47, t46, healthy(45), healthy(44)], 1, 22.7, 46, 21.6),
    ],
    extras: { upperCrest: wave(8.3 - 1.7, 0.15, 9), lowerCrest: wave(22.7 + 1.7, 0.15, 10, 0.7) },
    seed: 46,
  },
  {
    // The same right bitewing a year earlier, from the previous dentist (4c comparison demo): 46 still sound and 47
    // not yet sealed, as the chart says (both first recorded in November). The sensor sat a little differently:
    // rotated, shifted and slightly magnified, so the two films need aligning before they can be overlaid.
    name: 'bw-right-earlier',
    description: 'Bitewing right, earlier (synthetic)',
    syntax: 'explicit',
    teeth: [
      ...row([healthy(18), healthy(17), t16, healthy(15), healthy(14)], 1, 8.3, 16, 19.5),
      ...row([healthy(48), healthy(47), healthy(46), healthy(45), healthy(44)], 1, 22.7, 46, 21.6),
    ],
    extras: { upperCrest: wave(8.3 - 1.7, 0.15, 9), lowerCrest: wave(22.7 + 1.7, 0.15, 10, 0.7) },
    seed: 4625,
    move: { degrees: -2.2, dxMm: -0.9, dyMm: 0.5, scale: 1.03 },
  },
  {
    // Left bitewing: patient's left on the viewer's right, so mesial (towards 24 / 34) is on the viewer's left;
    // the lower row half a cusp mesial, as on the right. Occlusal amalgam on 36; 28 is missing, as charted.
    name: 'bw-left',
    description: 'Bitewing left (synthetic)',
    syntax: 'explicit',
    teeth: [
      ...row([healthy(24), healthy(25), healthy(26), healthy(27)], -1, 8.3, 26, 21.5), // 28 is charted missing
      ...row([healthy(34), healthy(35), t36, healthy(37), healthy(38)], -1, 22.7, 36, 19.4),
    ],
    extras: { upperCrest: wave(8.3 - 1.7, 0.16, 9.5, 1.1), lowerCrest: wave(22.7 + 1.7, 0.15, 10, 2.1) },
    seed: 26,
  },
];

for (const job of jobs) {
  if (only && !only.has(job.name)) continue;
  const started = Date.now();
  const rendered = render(job.teeth, job.extras, job.seed);
  const sig = job.move ? reposition(rendered, job.move) : rendered;
  const pix = toPixels(sig);
  const dcm = dicom(job.name, job.description, job.syntax, pix);
  fs.writeFileSync(path.join(outDir, `${job.name}.dcm`), dcm);
  fs.writeFileSync(path.join(outDir, `${job.name}.png`), preview(pix));
  if (process.env.DEMO_FULL) fs.writeFileSync(path.join(process.env.DEMO_FULL, `${job.name}-full.png`), preview(pix, 1025));
  console.log(`${job.name}.dcm  ${(dcm.length / 1024).toFixed(0)} KB  ${job.syntax}  window ${pix.center}/${pix.width}  ${Date.now() - started} ms`);
}
