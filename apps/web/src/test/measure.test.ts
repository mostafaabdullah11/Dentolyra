import { describe, expect, it } from 'vitest';
import { angleOf, boneLevelOf, EMPTY_CONTENT, measure, mergeOnto, resolveScale, sameContent, toRequest, type AnnotationContent, type AnnotationItem } from '../features/imaging/annotations';
import { draftHint } from '../features/imaging/AnnotationLayer';
import { renderWindow, type DecodedImage } from '../features/imaging/dicom';
import { renderAdjusted } from '../features/imaging/renderer';
import { cssTransform, imageToScreen, insideImage, screenToImage, type Pt, type ViewGeometry } from '../features/imaging/viewTransform';

const image = { width: 400, height: 300 };
const stage = { width: 800, height: 600 };

describe('Phase 4b — view transform', () => {
  it('maps image pixels to the stage like the CSS transform, for every rotation and mirror, and back', () => {
    // At rest: the image centre sits at the stage centre, one image pixel per stage pixel.
    const rest: ViewGeometry = { zoom: 1, panX: 0, panY: 0, rotation: 0, flip: false };
    expect(imageToScreen([200, 150], rest, image, stage)).toEqual([400, 300]);
    expect(imageToScreen([0, 0], rest, image, stage)).toEqual([200, 150]);
    // Zoom 2 with pan: the top-left corner moves out twice as far, then by the pan.
    expect(imageToScreen([0, 0], { ...rest, zoom: 2, panX: 10, panY: -5 }, image, stage)).toEqual([10, -5]);
    // 90° clockwise: the right edge of the image points down; mirrored, the left edge does.
    expect(imageToScreen([400, 150], { ...rest, rotation: 90 }, image, stage)).toEqual([400, 500]);
    expect(imageToScreen([0, 150], { ...rest, rotation: 90, flip: true }, image, stage)).toEqual([400, 500]);
    expect(imageToScreen([200, 0], { ...rest, rotation: 180 }, image, stage)).toEqual([400, 450]);
    expect(imageToScreen([200, 0], { ...rest, rotation: 270 }, image, stage)).toEqual([250, 300]); // 270° clockwise: the top turns to the left

    for (const rotation of [0, 90, 180, 270] as const)
      for (const flip of [false, true]) {
        const v: ViewGeometry = { zoom: 1.7, panX: -33, panY: 21, rotation, flip };
        for (const p of [[0, 0], [400, 300], [123.4, 56.7]] as Pt[]) {
          const back = screenToImage(imageToScreen(p, v, image, stage), v, image, stage);
          expect(back[0]).toBeCloseTo(p[0], 9);
          expect(back[1]).toBeCloseTo(p[1], 9);
        }
      }
    expect(cssTransform({ zoom: 2, panX: 3, panY: 4, rotation: 90, flip: true })).toBe('translate(-50%, -50%) translate(3px, 4px) rotate(90deg) scale(-2, 2)');
    expect(insideImage([400, 300], image)).toBe(true);
    expect(insideImage([400.5, 10], image)).toBe(false);
  });
});

const grey = (w: number, h: number, values: number[]): DecodedImage => ({
  width: w,
  height: h,
  grey: Float32Array.from(values),
  rgba: null,
  min: Math.min(...values),
  max: Math.max(...values),
  window: { center: 2048, width: 4096 },
  fullWindow: { center: 2048, width: 4096 },
  invert: false,
});

describe('Phase 4b — the CPU renderer (also the arithmetic the shader mirrors)', () => {
  const plain = { center: 2048, width: 4096, invert: false, sharpen: 0, gamma: 1 };

  it('is exactly the 4a window with no sharpening and gamma 1, for greyscale and colour', () => {
    const img = grey(3, 2, [0, 100, 4095, 2048, 1000, 3000]);
    expect(renderAdjusted(img, plain)).toEqual(renderWindow(img, 2048, 4096, false));
    expect(renderAdjusted(img, { ...plain, invert: true, center: 1000, width: 900 })).toEqual(renderWindow(img, 1000, 900, true));
    const colour: DecodedImage = { width: 2, height: 1, grey: null, rgba: Uint8ClampedArray.from([10, 128, 250, 255, 0, 64, 192, 255]), min: 0, max: 255, window: { center: 127.5, width: 256 }, fullWindow: { center: 127.5, width: 256 }, invert: false };
    expect(renderAdjusted(colour, { ...plain, center: 100, width: 120 })).toEqual(renderWindow(colour, 100, 120, false));
  });

  it('lightens the mid-tones with gamma above 1 and keeps black and white', () => {
    const img = grey(3, 1, [0, 2048, 4095]);
    const at = (gamma: number) => Array.from(renderAdjusted(img, { ...plain, gamma })).filter((_, i) => i % 4 === 0);
    const [b1, m1, w1] = at(1);
    const [b2, m2, w2] = at(2);
    const [, m05] = at(0.5);
    expect([b1, w1, b2, w2]).toEqual([0, 255, 0, 255]);
    expect(m1).toBe(127);
    expect(m2).toBe(Math.floor(255 * Math.sqrt(127.5 / 255))); // 180
    expect(m05).toBeLessThan(m1!);
  });

  it('sharpens edges, leaves flat areas alone and clamps at the image border', () => {
    const flat = grey(4, 4, new Array(16).fill(1500));
    expect(renderAdjusted(flat, { ...plain, sharpen: 1 })).toEqual(renderAdjusted(flat, plain));
    // A step from dark to bright: the dark side gets darker and the bright side brighter next to the edge.
    const step = grey(4, 1, [1000, 1000, 3000, 3000]);
    const level = (sharpen: number) => Array.from(renderAdjusted(step, { ...plain, sharpen })).filter((_, i) => i % 4 === 0);
    const soft = level(0);
    const sharp = level(1);
    expect(sharp[1]!).toBeLessThan(soft[1]!);
    expect(sharp[2]!).toBeGreaterThan(soft[2]!);
    expect(sharp[0]).toBe(soft[0]); // the border pixel's blur reaches only its own value and its neighbour's equal one
  });
});

const item = (type: AnnotationItem['type'], points: Pt[], extra: Partial<AnnotationItem> = {}): AnnotationItem => ({ id: type, type, points, ...extra });

describe('Phase 4b — measurements', () => {
  it('measures in millimetres only when calibrated, preferring a drawn calibration over the file spacing', () => {
    const length = item('length', [[0, 0], [30, 40]]);
    expect(measure(length, null)).toMatchObject({ value: '50 px', uncalibrated: true });
    const file = resolveScale(EMPTY_CONTENT, [0.1, 0.05]);
    expect(file).toMatchObject({ source: 'file', mmX: 0.05, mmY: 0.1 });
    // Row spacing applies to y, column spacing to x.
    expect(measure(length, file).value).toBe(`${Math.hypot(1.5, 4).toFixed(1)} mm`);
    const drawn: AnnotationContent = { calibration: { line: [[0, 0], [100, 0]], knownMm: 10 }, items: [] };
    const line = resolveScale(drawn, [0.1, 0.05]);
    expect(line).toMatchObject({ source: 'line', mmX: 0.1, mmY: 0.1, label: 'Calibrated on a known length of 10 mm' });
    expect(measure(length, line).value).toBe('5 mm');
    // The server's figure wins when present.
    expect(resolveScale({ calibration: { line: [[0, 0], [100, 0]], knownMm: 10, mmPerPixel: 0.2 }, items: [] }, null)!.mmX).toBe(0.2);
  });

  it('measures angles at the vertex', () => {
    expect(angleOf([[10, 0], [0, 0], [0, 10]], null)).toBeCloseTo(90, 9);
    expect(measure(item('angle', [[10, 0], [0, 0], [10, 10]]), null).value).toBe('45°');
    expect(angleOf([[10, 0], [0, 0], [-10, 0]], null)).toBeCloseTo(180, 9);
  });

  it('gives bone level as a share of the root along its axis, with the third it reaches', () => {
    // CEJ at 0, apex 100 px below; crest 30 px down and 8 px to the side: only the part along the root counts.
    const b = boneLevelOf([[0, 0], [8, 30], [0, 100]], null);
    expect(b.percent).toBeCloseTo(30, 9);
    expect(b.third).toBe('coronal third');
    expect(boneLevelOf([[0, 0], [0, 50], [0, 100]], null).third).toBe('middle third');
    expect(boneLevelOf([[0, 0], [0, 80], [0, 100]], null).third).toBe('apical third');
    // A crest above the junction is no loss; one past the apex is all of it.
    expect(boneLevelOf([[0, 0], [0, -5], [0, 100]], null).percent).toBe(0);
    expect(boneLevelOf([[0, 0], [0, 130], [0, 100]], null).percent).toBe(100);
    // The ratio is the same calibrated or not; millimetres appear only when calibrated.
    const bone = item('boneLevel', [[0, 0], [0, 25], [0, 100]]);
    expect(measure(bone, null)).toMatchObject({ value: '25%', detail: 'Bone loss 25% of the root length, coronal third' });
    expect(measure(bone, resolveScale({ calibration: { line: [[0, 0], [100, 0]], knownMm: 13 }, items: [] }, null)).detail).toBe('Bone loss 25% of the root length, coronal third · 3.3 of 13 mm');
  });

  it('compares, sends and merges sets', () => {
    const a: AnnotationContent = { calibration: null, items: [item('length', [[1.234, 2], [3, 4]]), item('note', [[5, 5]], { id: 'n', text: ' Margin ' })] };
    expect(sameContent(a, { ...a, items: [item('length', [[1.2340001, 2], [3, 4]]), item('note', [[5, 5]], { id: 'n', text: 'Margin' })] })).toBe(true);
    expect(sameContent(a, { ...a, items: a.items.slice(1) })).toBe(false);
    expect(toRequest(a).items[0]).toEqual({ id: 'length', type: 'length', points: [[1.23, 2], [3, 4]], text: null, tooth: null });
    expect(toRequest(a).items[1]!.text).toBe('Margin');

    // Someone saved version 2 meanwhile: theirs stays, my new item goes on top, my edit of an old one does not.
    const base: AnnotationContent = { calibration: null, items: [item('length', [[0, 0], [9, 9]], { id: 'old' })] };
    const theirs: AnnotationContent = { calibration: null, items: [...base.items, item('angle', [[1, 0], [0, 0], [0, 1]], { id: 'theirs' })] };
    const mine: AnnotationContent = { calibration: { line: [[0, 0], [50, 0]], knownMm: 5 }, items: [item('length', [[0, 0], [20, 20]], { id: 'old' }), item('note', [[3, 3]], { id: 'mine', text: 'x' })] };
    const merged = mergeOnto(theirs, base, mine);
    expect(merged.items.map((i) => i.id)).toEqual(['old', 'theirs', 'mine']);
    expect(merged.items[0]!.points[1]).toEqual([9, 9]);
    expect(merged.calibration?.knownMm).toBe(5);
  });

  it('tells the user what to click next', () => {
    expect(draftHint(null, 'boneLevel')).toBe('Bone level: click the cemento-enamel junction (1 of 3)');
    expect(draftHint({ tool: 'boneLevel', points: [[0, 0]] }, 'boneLevel')).toBe('Bone level: click the bone crest (2 of 3)');
    expect(draftHint(null, 'note')).toBe('Note: click where the note goes');
  });
});
