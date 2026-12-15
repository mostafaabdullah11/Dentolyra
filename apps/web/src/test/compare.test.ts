import { describe, expect, it } from 'vitest';
import {
  alignFromLandmarks,
  alignedCss,
  alignmentParam,
  applyAlignment,
  defaultAlignment,
  describeAlignment,
  invertAlignment,
  matchBrightness,
  parseAlignmentParam,
  sampleGrey,
  windowed,
  type Alignment,
} from '../features/imaging/compare';
import type { DecodedImage } from '../features/imaging/dicom';
import { DIFF_DARKER, DIFF_LIGHTER, renderDifference } from '../features/imaging/renderer';
import { imageToScreen, type Pt, type ViewGeometry } from '../features/imaging/viewTransform';

const close = (a: Pt, b: Pt, digits = 6) => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};

/** A synthetic greyscale film: a smooth pattern with some structure, so brightness and alignment are measurable. */
function film(width: number, height: number, value: (x: number, y: number) => number): DecodedImage {
  const grey = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) grey[y * width + x] = value(x, y);
  let min = Infinity;
  let max = -Infinity;
  for (const v of grey) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return { width, height, grey, rgba: null, min, max, window: { center: 128, width: 256 }, fullWindow: { center: 128, width: 256 }, invert: false };
}

const pattern = (x: number, y: number) => 128 + 60 * Math.sin(x / 7) * Math.cos(y / 9);
const W = { center: 128, width: 256 };
const identity: Alignment = { s: 1, angle: 0, tx: 0, ty: 0, source: 'landmarks' };

describe('lining up two films', () => {
  const truth: Alignment = { s: 1.03, angle: (-2.2 * Math.PI) / 180, tx: -18.4, ty: 27.9, source: 'landmarks' };

  it('recovers a known scale, rotation and shift exactly from two landmark pairs', () => {
    const q1: Pt = [210, 340];
    const q2: Pt = [780, 290];
    const result = alignFromLandmarks(applyAlignment(truth, q1), applyAlignment(truth, q2), q1, q2);
    if (!('alignment' in result)) throw new Error(result.error);
    const a = result.alignment;
    expect(a.s).toBeCloseTo(truth.s, 9);
    expect(a.angle).toBeCloseTo(truth.angle, 9);
    expect(a.tx).toBeCloseTo(truth.tx, 6);
    expect(a.ty).toBeCloseTo(truth.ty, 6);
    // And it maps any other point of the later film onto the same anatomy.
    close(applyAlignment(a, [500, 100]), applyAlignment(truth, [500, 100]));
  });

  it('inverts exactly', () => {
    const p: Pt = [321.5, 77.25];
    close(applyAlignment(truth, invertAlignment(truth, p)), p, 9);
  });

  it('normalises the angle across ±180°', () => {
    // A vector pointing left on one film and slightly below-left on the other: about 5°, not about −355°.
    const r = alignFromLandmarks([0, 0], [-100, -9], [0, 0], [-100, 0]);
    if (!('alignment' in r)) throw new Error(r.error);
    expect(Math.abs(r.alignment.angle)).toBeLessThan(0.1);
  });

  it('refuses landmarks too close together', () => {
    const r = alignFromLandmarks([10, 10], [20, 15], [10, 10], [100, 100]);
    expect('error' in r && r.error).toMatch(/too close together/);
  });

  it('refuses a scale no real pair of films would show (landmarks clicked in a different order, for example)', () => {
    const r = alignFromLandmarks([0, 0], [200, 0], [0, 0], [100, 0]);
    expect('error' in r && r.error).toMatch(/differ in size by 2\.00 times/);
  });

  it('starts from the physical size when both films have a pixel spacing, else from the height, centre on centre', () => {
    const bySpacing = defaultAlignment({ width: 1000, height: 800 }, { width: 500, height: 400 }, 0.04, 0.08);
    expect(bySpacing.source).toBe('spacing');
    expect(bySpacing.s).toBeCloseTo(2);
    close(applyAlignment(bySpacing, [250, 200]), [500, 400]);

    const bySize = defaultAlignment({ width: 1000, height: 800 }, { width: 600, height: 400 }, null, 0.08);
    expect(bySize.source).toBe('size');
    expect(bySize.s).toBeCloseTo(2);
    close(applyAlignment(bySize, [300, 200]), [500, 400]);

    // A photo turned a quarter by its EXIF orientation: compared by the height it will have once turned.
    const turned = defaultAlignment({ width: 800, height: 600 }, { width: 300, height: 400 }, null, null, 90);
    expect(turned.s).toBeCloseTo(2);
    expect(turned.angle).toBeCloseTo(Math.PI / 2);
    close(applyAlignment(turned, [150, 200]), [400, 300]);
  });

  it('describes the alignment in millimetres when the spacing is known, else in pixels', () => {
    const a: Alignment = { ...defaultAlignment({ width: 1000, height: 800 }, { width: 1000, height: 800 }, 0.04, 0.04), source: 'landmarks' };
    const moved: Alignment = { ...a, tx: a.tx + 30, ty: a.ty - 40 };
    expect(describeAlignment(moved, { width: 1000, height: 800 }, { width: 1000, height: 800 }, 0.04)).toBe('scale 1.00 × · turned 0° · moved 2.0 mm');
    expect(describeAlignment(moved, { width: 1000, height: 800 }, { width: 1000, height: 800 }, null)).toBe('scale 1.00 × · turned 0° · moved 50 px');
    const turned = alignFromLandmarks([0, 0], [100, -3.84], [0, 0], [100, 0]);
    if (!('alignment' in turned)) throw new Error(turned.error);
    expect(describeAlignment(turned.alignment, { width: 10, height: 10 }, { width: 10, height: 10 }, null)).toMatch(/turned -2\.2°/);
  });

  it('round-trips through the address bar and rejects nonsense', () => {
    const back = parseAlignmentParam(alignmentParam(truth));
    expect(back).not.toBeNull();
    expect(back!.s).toBeCloseTo(truth.s, 4);
    expect(back!.angle).toBeCloseTo(truth.angle, 4);
    expect(back!.tx).toBeCloseTo(truth.tx, 1);
    expect(parseAlignmentParam(null)).toBeNull();
    expect(parseAlignmentParam('1,0,0')).toBeNull();
    expect(parseAlignmentParam('1,0,x,0')).toBeNull();
    expect(parseAlignmentParam('3,0,0,0')).toBeNull(); // implausible scale
    expect(parseAlignmentParam('1,4,0,0')).toBeNull(); // angle beyond π
  });

  it('the later canvas CSS puts each later-film point exactly where the alignment says, under any view', () => {
    // Evaluate the CSS transform chain by hand: translate(-50%,-50%) translate(pan) rotate(θ) scale(±z, z) translate(d) rotate(α) scale(s),
    // applied to the later canvas (origin at its centre after the -50% shift, inside a stage centred like the earlier canvas).
    const before = { width: 1025, height: 775 };
    const after = { width: 990, height: 760 };
    const stage = { width: 1200, height: 800 };
    for (const view of [
      { zoom: 0.8, panX: 0, panY: 0, rotation: 0, flip: false },
      { zoom: 1.7, panX: -40, panY: 25, rotation: 90, flip: true },
    ] as ViewGeometry[]) {
      const css = alignedCss(view, truth, before, after);
      const nums = (name: string) => [...css.matchAll(new RegExp(`${name}\\(([^)]*)\\)`, 'g'))].map((m) => m[1]!.split(',').map((x) => parseFloat(x)));
      const [, pan, d] = nums('translate') as [number[], number[], number[]];
      const [rot, alpha] = nums('rotate').map((r) => r[0]!) as [number, number];
      const scales = nums('scale');
      const [vs, s] = [scales[0]!, scales[1]![0]!];
      const q: Pt = [123.4, 567.8];
      // Innermost first: the later canvas point relative to its own centre.
      let x = (q[0] - after.width / 2) * s;
      let y = (q[1] - after.height / 2) * s;
      [x, y] = [x * Math.cos(alpha) - y * Math.sin(alpha), x * Math.sin(alpha) + y * Math.cos(alpha)];
      x += d[0]!;
      y += d[1]!;
      x *= vs[0]!;
      y *= vs[1]!;
      const r = (rot * Math.PI) / 180;
      [x, y] = [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
      const screen: Pt = [stage.width / 2 + pan[0]! + x, stage.height / 2 + pan[1]! + y];
      close(screen, imageToScreen(applyAlignment(truth, q), view, before, stage), 6);
    }
  });
});

describe('sampling and brightness', () => {
  it('windows like the renderer and samples bilinearly, null outside the film', () => {
    expect(windowed(0, W)).toBe(0);
    expect(windowed(255, W)).toBe(1);
    expect(windowed(127.5, W)).toBeCloseTo(0.5, 6);
    const img = film(4, 1, (x) => x * 10);
    expect(sampleGrey(img, 1.5, 0.5)).toBeCloseTo(10);
    expect(sampleGrey(img, 2, 0.5)).toBeCloseTo(15);
    expect(sampleGrey(img, -0.1, 0.5)).toBeNull();
    expect(sampleGrey(img, 4.2, 0.5)).toBeNull();
  });

  it('matches the exposure of a darker, flatter later film to the earlier one', () => {
    const before = film(96, 96, pattern);
    const after = film(96, 96, (x, y) => 0.8 * pattern(x, y) - 10);
    const m = matchBrightness(before, after, identity, W, W);
    expect(m.overlap).toBeCloseTo(1);
    expect(m.gain).toBeCloseTo(1.25, 2);
    // gain · b + offset ≈ a, in windowed units.
    const a = windowed(pattern(40, 40), W);
    const b = windowed(0.8 * pattern(40, 40) - 10, W);
    expect(m.gain * b + m.offset).toBeCloseTo(a, 2);
  });

  it('keeps the gain when the films are not yet lined up (moment matching, not a regression)', () => {
    const before = film(96, 96, pattern);
    const after = film(96, 96, (x, y) => pattern(x, y) + 20);
    const shifted: Alignment = { ...identity, tx: 13, ty: -7 };
    const m = matchBrightness(before, after, shifted, W, W);
    expect(m.gain).toBeGreaterThan(0.9);
    expect(m.gain).toBeLessThan(1.1);
  });

  it('does not correct when the films barely overlap or exposure is beyond correcting', () => {
    const before = film(64, 64, pattern);
    const far: Alignment = { ...identity, tx: 10_000 };
    expect(matchBrightness(before, before, far, W, W)).toMatchObject({ gain: 1, offset: 0, overlap: 0 });
    const flat = film(64, 64, () => 128);
    expect(matchBrightness(before, flat, identity, W, W)).toMatchObject({ gain: 1, offset: 0 });
  });
});

describe('the difference image (Canvas 2D path)', () => {
  const px = (out: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(out.slice((y * w + x) * 4, (y * w + x) * 4 + 3));
  const tint = (rgb: number[], col: [number, number, number]) => {
    // The colour is mixed into grey, so the channel order of the mix shows which colour it is.
    const [r, g, b] = rgb as [number, number, number];
    return col === DIFF_LIGHTER ? r > g && g > b : b > g && g > r;
  };
  const params = { before: W, after: W, alignment: identity, gain: 1, offset: 0, threshold: 0.1 };

  it('shows identical films in plain grey', () => {
    const a = film(32, 32, pattern);
    const out = renderDifference(a, a, params);
    for (let i = 0; i < out.length; i += 4) {
      expect(out[i]).toBe(out[i + 1]);
      expect(out[i + 1]).toBe(out[i + 2]);
    }
  });

  it('colours a lighter patch orange and a darker patch blue, leaving the rest grey', () => {
    const before = film(48, 48, () => 100);
    const after = film(48, 48, (x, y) => (x >= 8 && x < 16 && y >= 8 && y < 16 ? 180 : x >= 30 && x < 38 && y >= 30 && y < 38 ? 30 : 100));
    const out = renderDifference(before, after, params);
    expect(tint(px(out, 48, 12, 12), DIFF_LIGHTER)).toBe(true);
    expect(tint(px(out, 48, 34, 34), DIFF_DARKER)).toBe(true);
    const grey = px(out, 48, 24, 24);
    expect(new Set(grey).size).toBe(1);
  });

  it('ignores a change smaller than the threshold and a pure exposure difference once matched', () => {
    const before = film(32, 32, pattern);
    const slightly = film(32, 32, (x, y) => pattern(x, y) + 15); // 15/255 ≈ 0.06 < 0.1
    const quiet = renderDifference(before, slightly, params);
    for (let i = 0; i < quiet.length; i += 4) expect(quiet[i]).toBe(quiet[i + 2]);

    const brighter = film(32, 32, (x, y) => pattern(x, y) + 60);
    const raw = renderDifference(before, brighter, params);
    const m = matchBrightness(before, brighter, identity, W, W);
    const matched = renderDifference(before, brighter, { ...params, gain: m.gain, offset: m.offset });
    const coloured = (o: Uint8ClampedArray) => {
      let n = 0;
      for (let i = 0; i < o.length; i += 4) if (o[i] !== o[i + 2]) n++;
      return n;
    };
    expect(coloured(raw)).toBeGreaterThan(500);
    expect(coloured(matched)).toBe(0);
  });

  it('dims the earlier film where the later film does not reach, and follows the alignment', () => {
    const before = film(40, 20, () => 200);
    const after = film(20, 20, () => 200);
    const out = renderDifference(before, after, params);
    // Covered (left half): full grey. Beyond the later film: dimmed to 45 %.
    const covered = px(out, 40, 5, 10)[0]!;
    const dimmed = px(out, 40, 35, 10)[0]!;
    expect(dimmed).toBeLessThan(covered * 0.5);
    // Moved right by 20 px, the later film now covers the right half instead.
    const moved = renderDifference(before, after, { ...params, alignment: { ...identity, tx: 20 } });
    expect(px(moved, 40, 5, 10)[0]).toBeLessThan(covered * 0.5);
    expect(px(moved, 40, 35, 10)[0]).toBe(covered);
  });
});
