import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  autoWindow,
  checkPatient,
  decodeDicom,
  dicomDate,
  parseDicom,
  readableDicomName,
  renderWindow,
  SYNTAX,
  syntaxName,
  unpackBits,
  type DecodedImage,
} from '../features/imaging/dicom';
import { dicomFile, encapsulated, header, ITEM, ITEM_END, pixels16, pixels8, rleFrame, SEQ_END, UNDEFINED, type Header } from './dicomFixture';

const VALUES = [0, 100, 4095, 2048, 1000, 3000];

const grey = async (buffer: ArrayBuffer) => Array.from((await decodeDicom(buffer)).grey!);

/* ---------- Parsing and decoding ---------- */

describe('Phase 4a — DICOM files in the browser', () => {
  it('reads the header and the 12-bit pixels of an explicit little-endian file', async () => {
    const buffer = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, {
        extra: (x) => {
          x.str(0x00081030, 'LO', 'Periapical 46');
        },
      });
      w.str(0x00281050, 'DS', '2048');
      w.str(0x00281051, 'DS', '4096');
      pixels16(w, VALUES);
    });
    const info = parseDicom(buffer);
    expect(info).toMatchObject({
      transferSyntax: SYNTAX.explicitLE,
      patientName: 'Hassan^Maya',
      birthDate: '19970614',
      studyDate: '20261122',
      modality: 'IO',
      description: 'Periapical 46',
      rows: 2,
      cols: 3,
      bitsAllocated: 16,
      bitsStored: 12,
      photometric: 'MONOCHROME2',
      spacing: [0.04, 0.04],
      windowCenter: 2048,
      windowWidth: 4096,
      frames: 1,
      decodable: true,
    });
    expect(syntaxName(info.transferSyntax)).toBe('Explicit VR little endian');
    const img = await decodeDicom(buffer, info);
    expect([img.width, img.height, img.min, img.max]).toEqual([3, 2, 0, 4095]);
    expect(Array.from(img.grey!)).toEqual(VALUES);
    expect(img.window).toEqual({ center: 2048, width: 4096 });
    expect(img.fullWindow).toEqual({ center: 2047.5, width: 4095 });
    expect(img.invert).toBe(false);
  });

  it('decodes the same image from implicit little-endian and explicit big-endian files', async () => {
    const build = (syntax: string) =>
      dicomFile(syntax, (w) => {
        header(w);
        pixels16(w, VALUES);
      });
    const implicit = parseDicom(build(SYNTAX.implicitLE));
    expect(implicit).toMatchObject({ patientName: 'Hassan^Maya', rows: 2, cols: 3, bitsStored: 12, spacing: [0.04, 0.04], littleEndian: true });
    const big = parseDicom(build(SYNTAX.explicitBE));
    expect(big).toMatchObject({ rows: 2, cols: 3, bitsStored: 12, littleEndian: false });
    expect(await grey(build(SYNTAX.implicitLE))).toEqual(VALUES);
    expect(await grey(build(SYNTAX.explicitBE))).toEqual(VALUES);
  });

  it('keeps only the stored bits, sign-extends signed pixels and applies the rescale', async () => {
    const buffer = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { stored: 12, signed: 1, cols: 4, rows: 1 });
      w.str(0x00281052, 'DS', '-100');
      w.str(0x00281053, 'DS', '2');
      // High bits beyond the 12 stored are noise and must be ignored.
      pixels16(w, [0xf000 | 0x0fff, 0x0800, 0x07ff, 0xa000]);
    });
    // −1, −2048, 2047, 0 → × 2 − 100
    expect(await grey(buffer)).toEqual([-102, -4196, 3994, -100]);
  });

  it('shows MONOCHROME1 (low values bright) inverted by default', async () => {
    const buffer = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { photometric: 'MONOCHROME1', bits: 8, stored: 8, rows: 1, cols: 2 });
      pixels8(w, [10, 200]);
    });
    const img = await decodeDicom(buffer);
    expect(img.invert).toBe(true);
    expect(Array.from(img.grey!)).toEqual([10, 200]);
  });

  it('decodes colour: RGB interleaved and planar, YBR_FULL and YBR_FULL_422', async () => {
    const rgb = (planar: number, data: number[]) =>
      dicomFile(SYNTAX.explicitLE, (w) => {
        header(w, { samples: 3, photometric: 'RGB', planar, bits: 8, stored: 8, rows: 1, cols: 2 });
        pixels8(w, data);
      });
    const expected = [255, 0, 0, 255, 0, 255, 0, 255];
    expect(Array.from((await decodeDicom(rgb(0, [255, 0, 0, 0, 255, 0]))).rgba!)).toEqual(expected);
    expect(Array.from((await decodeDicom(rgb(1, [255, 0, 0, 255, 0, 0]))).rgba!)).toEqual(expected);

    const ybr = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { samples: 3, photometric: 'YBR_FULL', planar: 0, bits: 8, stored: 8, rows: 1, cols: 2 });
      pixels8(w, [128, 128, 128, 76, 85, 255]);
    });
    const [r1, g1, b1, , r2, g2, b2] = Array.from((await decodeDicom(ybr)).rgba!);
    expect([r1, g1, b1]).toEqual([128, 128, 128]); // grey stays grey
    expect(r2).toBeGreaterThan(250); // Y 76, Cb 85, Cr 255 is red
    expect(g2).toBeLessThan(3);
    expect(b2).toBeLessThan(3);

    const ybr422 = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { samples: 3, photometric: 'YBR_FULL_422', planar: 0, bits: 8, stored: 8, rows: 1, cols: 2 });
      pixels8(w, [50, 200, 128, 128]); // Y1 Y2 Cb Cr
    });
    expect(Array.from((await decodeDicom(ybr422)).rgba!)).toEqual([50, 50, 50, 255, 200, 200, 200, 255]);
  });

  it('decodes RLE lossless, 8-bit and 16-bit (most significant byte segment first)', async () => {
    // PackBits: a run of four 10s, then the literal 20 30.
    const rle8 = dicomFile(SYNTAX.rle, (w) => {
      header(w, { bits: 8, stored: 8 });
      encapsulated(w, [rleFrame([[257 - 4, 10, 1, 20, 30]])]);
    });
    expect(parseDicom(rle8)).toMatchObject({ pixelLength: -1, decodable: true });
    expect(await grey(rle8)).toEqual([10, 10, 10, 10, 20, 30]);

    const rle16 = dicomFile(SYNTAX.rle, (w) => {
      header(w, { rows: 1, cols: 3 });
      encapsulated(w, [
        rleFrame([
          [2, 0x01, 0x03, 0x0f],
          [2, 0x02, 0x04, 0xff],
        ]),
      ]);
    });
    expect(await grey(rle16)).toEqual([0x0102, 0x0304, 0x0fff]);
  });

  it('skips nested sequences of undefined length (explicit and implicit) and still reads what follows', async () => {
    const withSequences = (syntax: string) =>
      dicomFile(syntax, (w) => {
        header(w, {
          extra: (x) => {
            x.head(0x00081140, 'SQ', UNDEFINED);
            x.tag(ITEM).u32(UNDEFINED);
            x.str(0x00081150, 'UI', '1.2.840.10008.5.1.4.1.1.1.3');
            x.head(0x00081199, 'SQ', UNDEFINED);
            const inner = x.sub().str(0x00081155, 'UI', '1.2.3.4');
            x.tag(ITEM).u32(inner.bytes.length);
            x.bytes.push(...inner.bytes);
            x.tag(SEQ_END).u32(0);
            x.tag(ITEM_END).u32(0);
            x.tag(SEQ_END).u32(0);
          },
        });
        pixels16(w, VALUES);
      });
    for (const syntax of [SYNTAX.explicitLE, SYNTAX.implicitLE]) {
      const buffer = withSequences(syntax);
      expect(parseDicom(buffer).patientName).toBe('Hassan^Maya');
      expect(await grey(buffer)).toEqual(VALUES);
    }
  });

  it('takes the pixel spacing from Imager Pixel Spacing when Pixel Spacing is absent, and ignores impossible values', () => {
    const spacing = (h: Header) => parseDicom(dicomFile(SYNTAX.explicitLE, (w) => (header(w, h), pixels16(w, VALUES)))).spacing;
    expect(spacing({ spacing: null, imagerSpacing: '0.1\\0.12' })).toEqual([0.1, 0.12]);
    expect(spacing({ spacing: '0.05' })).toEqual([0.05, 0.05]);
    expect(spacing({ spacing: '0\\0' })).toBeNull();
    expect(spacing({ spacing: '25\\25' })).toBeNull();
    expect(spacing({ spacing: null })).toBeNull();
  });

  it('explains damaged and unsupported files in words a clinician can act on', async () => {
    expect(() => parseDicom(new Uint8Array(300).buffer)).toThrow(/not a DICOM file/);
    expect(() => parseDicom(dicomFile('', (w) => pixels16(w, VALUES)))).toThrow(/transfer syntax missing/);
    expect(() => parseDicom(dicomFile(SYNTAX.deflate, (w) => pixels16(w, VALUES)))).toThrow(/deflate-compressed/);
    expect(() => parseDicom(dicomFile(SYNTAX.explicitLE, (w) => header(w)))).toThrow(/no image data/);
    expect(() => parseDicom(dicomFile(SYNTAX.explicitLE, (w) => (header(w, { rows: 0 }), pixels16(w, VALUES))))).toThrow(/does not give the image size/);
    expect(() =>
      parseDicom(
        dicomFile(SYNTAX.explicitLE, (w) => {
          w.tag(0x00100010);
          w.bytes.push(1, 2, 4, 0);
        }),
      ),
    ).toThrow(/unreadable value type/);
    const deep = dicomFile(SYNTAX.explicitLE, (w) => {
      for (let i = 0; i < 36; i++) {
        w.head(0x00081140, 'SQ', UNDEFINED);
        w.tag(ITEM).u32(UNDEFINED);
      }
    });
    expect(() => parseDicom(deep)).toThrow(/nests sequences too deeply/);

    // The pixel data is shorter than the image, or the file stops inside it.
    const short = dicomFile(SYNTAX.explicitLE, (w) => (header(w), pixels16(w, VALUES.slice(0, 4))));
    await expect(decodeDicom(short)).rejects.toThrow(/less image data than its size says/);
    const cut = dicomFile(SYNTAX.explicitLE, (w) => (header(w), pixels16(w, VALUES.slice(0, 4), 12)));
    await expect(decodeDicom(cut)).rejects.toThrow(/ends inside the image data/);

    // Compression the browser viewer does not decode: recognised, named, and refused with advice.
    const j2k = dicomFile('1.2.840.10008.1.2.4.90', (w) => (header(w), encapsulated(w, [[0xff, 0x4f, 0xff, 0x51]])));
    const info = parseDicom(j2k);
    expect([info.decodable, syntaxName(info.transferSyntax)]).toEqual([false, 'JPEG 2000']);
    await expect(decodeDicom(j2k, info)).rejects.toThrow(/uses JPEG 2000 \(MONOCHROME2\), which the browser viewer cannot show\. Download it/);

    // RLE data that does not match the header.
    const wrongSegments = dicomFile(SYNTAX.rle, (w) => (header(w), encapsulated(w, [rleFrame([[5, 1, 2, 3, 4, 5, 6]])])));
    await expect(decodeDicom(wrongSegments)).rejects.toThrow(/does not match the image description/);
    expect(() => unpackBits(new Uint8Array([3, 1, 2]), new Uint8Array(4))).toThrow(/damaged/);
    expect(() => unpackBits(new Uint8Array([1, 1, 2]), new Uint8Array(4))).toThrow(/shorter than the image/);
  });
});

/* ---------- Display ---------- */

const image = (values: number[], rgba?: number[]): DecodedImage => ({
  width: values.length || (rgba?.length ?? 0) / 4,
  height: 1,
  grey: rgba ? null : Float32Array.from(values),
  rgba: rgba ? Uint8ClampedArray.from(rgba) : null,
  min: Math.min(...values),
  max: Math.max(...values),
  window: { center: 0, width: 1 },
  fullWindow: { center: 0, width: 1 },
  invert: false,
});

describe('Phase 4a — contrast (the DICOM linear window)', () => {
  it('maps below the window to black, above it to white and the centre to mid-grey; the negative reverses it', () => {
    const img = image([-1000, 50, 1000, 0, 100]);
    const out = renderWindow(img, 50, 101, false);
    const levels = [0, 4, 8, 12, 16].map((i) => out[i]);
    expect(levels[0]).toBe(0);
    expect(levels[2]).toBe(255);
    expect(levels[1]).toBeGreaterThanOrEqual(127);
    expect(levels[1]).toBeLessThanOrEqual(129);
    expect(levels[3]).toBeLessThan(levels[1]!);
    expect(levels[4]).toBeGreaterThan(levels[1]!);
    expect(out[3]).toBe(255);
    const neg = renderWindow(img, 50, 101, true);
    expect([0, 4, 8].map((i) => neg[i])).toEqual([255, 255 - levels[1]!, 0]);
  });

  it('shows a photo’s pixels unchanged with the default window (odd values are not rounded up)', () => {
    const px = Array.from({ length: 256 }, (_, v) => [v, 255 - v, (v * 7) % 256, 255]).flat();
    const out = renderWindow(image([], px), 127.5, 256, false);
    expect(Array.from(out)).toEqual(px);
    const neg = renderWindow(image([], px), 127.5, 256, true);
    expect(neg[0]).toBe(255);
    expect(neg[4]).toBe(254);
  });

  it('auto contrast frames the middle 99% of the values', () => {
    const values = Array.from({ length: 1000 }, (_, i) => i);
    values[0] = -50_000; // one outlier does not squash the window
    const img = image(values);
    const w = autoWindow(img)!;
    expect(w.center).toBeGreaterThan(450);
    expect(w.center).toBeLessThan(550);
    expect(w.width).toBeGreaterThan(900);
    expect(w.width).toBeLessThan(1100);
    expect(autoWindow(image([], [1, 2, 3, 255]))).toBeNull();
  });
});

/* ---------- The patient written in the file ---------- */

describe('Phase 4a — the patient named in a DICOM file', () => {
  it('reads DICOM names and dates', () => {
    expect(readableDicomName('Hassan^Maya')).toBe('Maya Hassan');
    expect(readableDicomName('Hassan^Maya^Ali^Dr')).toBe('Maya Ali Hassan');
    expect(readableDicomName('Hassan')).toBe('Hassan');
    expect(readableDicomName('Hassan^Maya=ハッサン^マヤ')).toBe('Maya Hassan');
    expect(readableDicomName(null)).toBe('');
    expect(dicomDate('19970614')).toBe('1997-06-14');
    expect(dicomDate('1997')).toBeNull();
    expect(dicomDate(null)).toBeNull();
  });

  it('matches like the server: every name part, any order, accents and case ignored, birth date when both have one', () => {
    const check = (patientName: string | null, birthDate: string | null, record = 'Maya Hassan', recordBirth: string | null = '1997-06-14') => checkPatient({ patientName, birthDate }, record, recordBirth);
    expect(check('Hassan^Maya', '19970614')).toBe('match');
    expect(check('HASSAN^MAYA', null)).toBe('match');
    expect(check('Hássan^Máya', '19970614')).toBe('match');
    expect(check('Hassan^Maya=ハッサン^マヤ', '19970614')).toBe('match');
    expect(check('Hassan^Maya^Ali', '19970614', 'Maya Ali Hassan')).toBe('match');
    expect(check('Hassan^Maya', '19970614', 'Maya Hassan', null)).toBe('match');
    expect(check('Hassan^Maya^Ali', '19970614')).toBe('mismatch'); // a part the record does not have
    expect(check('Maya', '19970614')).toBe('mismatch'); // one part is not enough for a two-part record
    expect(check('Hassan^Maya', '19970615')).toBe('mismatch'); // different birth date
    expect(check('Ibrahim^Omar', '19970614')).toBe('mismatch');
    expect(check(null, '19970614')).toBe('absent');
    expect(check('^', null)).toBe('absent');
    expect(check('', null)).toBe('absent');
  });
});

/* ---------- The seeded demonstration radiographs ---------- */

describe('Phase 4a — the seeded synthetic radiographs decode in the browser', () => {
  const read = (name: string) => {
    // Relative to the Vitest root (apps/web): jsdom rewrites import.meta.url, so it cannot locate the file.
    const b = readFileSync(`../../src/Clinic.Infrastructure/SeedData/images/${name}.dcm`);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  };

  it('decodes all three (explicit, implicit and RLE encodings) as 12-bit images with calibrated spacing', async () => {
    const syntaxes = new Set<string>();
    for (const name of ['pa-16', 'pa-36', 'bw-right']) {
      const buffer = read(name);
      const info = parseDicom(buffer);
      syntaxes.add(info.transferSyntax);
      expect(info).toMatchObject({ decodable: true, bitsStored: 12, photometric: 'MONOCHROME2', samples: 1, spacing: [0.04, 0.04] });
      expect(Math.max(info.rows, info.cols)).toBe(1025);
      const t0 = performance.now();
      const img = await decodeDicom(buffer, info);
      const ms = performance.now() - t0;
      expect(img.grey!.length).toBe(info.rows * info.cols);
      expect(img.min).toBeGreaterThanOrEqual(0);
      expect(img.max).toBeLessThanOrEqual(4095);
      expect(img.max - img.min).toBeGreaterThan(1500); // real contrast, not a flat field
      expect(img.window.width).toBeGreaterThan(0);
      expect(ms).toBeLessThan(5000);
    }
    expect(syntaxes).toEqual(new Set([SYNTAX.explicitLE, SYNTAX.implicitLE, SYNTAX.rle]));
  });
});
