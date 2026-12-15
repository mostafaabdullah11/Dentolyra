import type { DecodedImage } from './dicom';
import { cssTransform, type Pt, type Size, type ViewGeometry } from './viewTransform';

/**
 * Lining up two films of the same teeth (Phase 4c). A similarity transform maps a point of the later film (in its
 * own pixels) onto the earlier film: p = s · R(angle) · q + t. Everything on the comparison screen is drawn in the
 * earlier film's frame, so once the later film goes through this transform the same anatomy lands in the same place.
 */
export interface Alignment {
  /** Scale (later-film pixels → earlier-film pixels). */
  s: number;
  /** Rotation in radians, clockwise on screen (y points down). */
  angle: number;
  tx: number;
  ty: number;
  /** How it was obtained, for the screen and the record of what the dentist is looking at. */
  source: 'landmarks' | 'spacing' | 'size';
}

/** Two landmarks closer than this (pixels) give an unstable angle. */
export const MIN_LANDMARK_GAP = 20;
/** Films of the same teeth at plausible magnifications never differ in scale by more than this factor. */
export const MAX_SCALE_RATIO = 1.6;

export function applyAlignment(a: Alignment, q: Pt): Pt {
  const c = Math.cos(a.angle);
  const s = Math.sin(a.angle);
  return [a.s * (c * q[0] - s * q[1]) + a.tx, a.s * (s * q[0] + c * q[1]) + a.ty];
}

/** Earlier-film point → later-film point. */
export function invertAlignment(a: Alignment, p: Pt): Pt {
  const c = Math.cos(a.angle);
  const s = Math.sin(a.angle);
  const x = (p[0] - a.tx) / a.s;
  const y = (p[1] - a.ty) / a.s;
  return [c * x + s * y, -s * x + c * y];
}

/**
 * Before any landmarks: the same physical size when both films carry a pixel spacing, otherwise the same height,
 * centre on centre. Honest about being a starting point only.
 */
export function defaultAlignment(before: Size, after: Size, spacingBefore: number | null, spacingAfter: number | null, degrees = 0): Alignment {
  const bySpacing = spacingBefore && spacingAfter && spacingBefore > 0 && spacingAfter > 0;
  // A photo turned by its EXIF orientation: compare the heights as they will stand once turned.
  const sideways = Math.abs(degrees) % 180 === 90;
  const s = bySpacing ? spacingAfter / spacingBefore : before.height / Math.max(1, sideways ? after.width : after.height);
  const angle = (degrees * Math.PI) / 180;
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  const ax = after.width / 2;
  const ay = after.height / 2;
  // Centre on centre: t = c_before − s · R · c_after.
  return { s, angle, tx: before.width / 2 - s * (c * ax - sn * ay), ty: before.height / 2 - s * (sn * ax + c * ay), source: bySpacing ? 'spacing' : 'size' };
}

/** Alignment in the address bar ("s,angle,tx,ty"), so a comparison can be reopened or shared within the clinic. */
export const alignmentParam = (a: Alignment) => [a.s.toFixed(5), a.angle.toFixed(5), a.tx.toFixed(2), a.ty.toFixed(2)].join(',');
export function parseAlignmentParam(value: string | null): Alignment | null {
  if (!value) return null;
  const n = value.split(',').map(Number);
  if (n.length !== 4 || n.some((x) => !Number.isFinite(x))) return null;
  const [s, angle, tx, ty] = n as [number, number, number, number];
  if (s < 1 / MAX_SCALE_RATIO || s > MAX_SCALE_RATIO || Math.abs(angle) > Math.PI) return null;
  return { s, angle, tx, ty, source: 'landmarks' };
}

/**
 * The transform that takes two landmarks of the later film (q1, q2) exactly onto the same landmarks of the earlier
 * film (p1, p2). Refuses points too close together and scale changes no real pair of films would show.
 */
export function alignFromLandmarks(p1: Pt, p2: Pt, q1: Pt, q2: Pt): { alignment: Alignment } | { error: string } {
  const vp: Pt = [p2[0] - p1[0], p2[1] - p1[1]];
  const vq: Pt = [q2[0] - q1[0], q2[1] - q1[1]];
  const lp = Math.hypot(vp[0], vp[1]);
  const lq = Math.hypot(vq[0], vq[1]);
  if (lp < MIN_LANDMARK_GAP || lq < MIN_LANDMARK_GAP) return { error: 'The two landmarks are too close together. Choose points further apart, for example a cusp tip and a root apex.' };
  const s = lp / lq;
  if (s > MAX_SCALE_RATIO || s < 1 / MAX_SCALE_RATIO)
    return { error: `The films would differ in size by ${s >= 1 ? s.toFixed(2) : (1 / s).toFixed(2)} times, which is not plausible for the same teeth. Check that the landmarks were clicked in the same order on both films.` };
  const angle = Math.atan2(vp[1], vp[0]) - Math.atan2(vq[1], vq[0]);
  const norm = Math.atan2(Math.sin(angle), Math.cos(angle));
  const c = Math.cos(norm);
  const sn = Math.sin(norm);
  return { alignment: { s, angle: norm, tx: p1[0] - s * (c * q1[0] - sn * q1[1]), ty: p1[1] - s * (sn * q1[0] + c * q1[1]), source: 'landmarks' } };
}

/** "Scale 1.03 × · turned 2.2° · moved 0.9 mm" (mm with the earlier film's spacing, else pixels). */
export function describeAlignment(a: Alignment, before: Size, after: Size, mmPerPixel: number | null) {
  // The shift is where the later film's centre lands, measured from the earlier film's centre.
  const centre = applyAlignment(a, [after.width / 2, after.height / 2]);
  const shift = Math.hypot(centre[0] - before.width / 2, centre[1] - before.height / 2);
  const deg = (a.angle * 180) / Math.PI;
  const parts = [`scale ${a.s.toFixed(2)} ×`, `turned ${Math.abs(deg) < 0.05 ? '0' : deg.toFixed(1)}°`];
  parts.push(mmPerPixel ? `moved ${(shift * mmPerPixel).toFixed(1)} mm` : `moved ${Math.round(shift)} px`);
  return parts.join(' · ');
}

/**
 * The CSS transform of the later film's canvas: the view of the earlier film, then the alignment. The canvas is
 * centred in the stage like the earlier one, so its own centre has to be carried through the alignment (d).
 */
export function alignedCss(view: ViewGeometry, a: Alignment, before: Size, after: Size) {
  const c = Math.cos(a.angle);
  const s = Math.sin(a.angle);
  const ax = after.width / 2;
  const ay = after.height / 2;
  const dx = a.s * (c * ax - s * ay) + a.tx - before.width / 2;
  const dy = a.s * (s * ax + c * ay) + a.ty - before.height / 2;
  return `${cssTransform(view)} translate(${dx}px, ${dy}px) rotate(${a.angle}rad) scale(${a.s})`;
}

export interface WindowSetting {
  center: number;
  width: number;
}

/** A modality value through the DICOM linear window, as 0–1 (the renderer's arithmetic, without the floor). */
export function windowed(v: number, w: WindowSetting) {
  const width = Math.max(1, w.width);
  const lo = w.center - 0.5 - (width - 1) / 2;
  const t = (v - lo) / (width - 1 || 1);
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Bilinear sample of a greyscale image at a continuous point (pixel i covers [i, i + 1)); null outside. */
export function sampleGrey(img: DecodedImage, x: number, y: number): number | null {
  const g = img.grey;
  if (!g || x < 0 || y < 0 || x > img.width || y > img.height) return null;
  const fx = Math.min(img.width - 1, Math.max(0, x - 0.5));
  const fy = Math.min(img.height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const ux = fx - x0;
  const uy = fy - y0;
  const at = (xx: number, yy: number) => g[yy * img.width + xx]!;
  return (at(x0, y0) * (1 - ux) + at(x1, y0) * ux) * (1 - uy) + (at(x0, y1) * (1 - ux) + at(x1, y1) * ux) * uy;
}

/**
 * Exposure differs from day to day, so before subtracting, the later film's windowed values are brought to the same
 * mean and spread as the earlier film's over the area both cover (b'' = gain · b' + offset, gain = σa / σb). Matching
 * the distributions rather than fitting pixel to pixel keeps the correction independent of how well the films are
 * lined up (a regression would shrink the gain whenever they are not). Without it a slightly darker film would show
 * "change" everywhere. Returns gain 1, offset 0 when there is too little shared area.
 */
export function matchBrightness(before: DecodedImage, after: DecodedImage, a: Alignment, wb: WindowSetting, wa: WindowSetting, grid = 64) {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  for (let j = 0; j < grid; j++)
    for (let i = 0; i < grid; i++) {
      const p: Pt = [((i + 0.5) / grid) * before.width, ((j + 0.5) / grid) * before.height];
      const q = invertAlignment(a, p);
      const vb = sampleGrey(after, q[0], q[1]);
      const va = sampleGrey(before, p[0], p[1]);
      if (vb === null || va === null) continue;
      const x = windowed(vb, wa);
      const y = windowed(va, wb);
      n++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
    }
  const overlap = n / (grid * grid);
  if (n < grid) return { gain: 1, offset: 0, overlap };
  const mx = sx / n;
  const my = sy / n;
  const sdx = Math.sqrt(Math.max(0, sxx / n - mx * mx));
  const sdy = Math.sqrt(Math.max(0, syy / n - my * my));
  if (sdx < 1e-4 || sdy < 1e-4) return { gain: 1, offset: 0, overlap };
  const gain = sdy / sdx;
  const offset = my - gain * mx;
  // Outside these bounds the films are not of the same teeth or exposure is beyond correcting: do not distort.
  if (!(gain > 0.5 && gain < 2) || !Number.isFinite(offset)) return { gain: 1, offset: 0, overlap };
  return { gain, offset, overlap };
}
