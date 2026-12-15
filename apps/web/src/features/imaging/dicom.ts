/**
 * DICOM in the browser (Phase 4): reads a Part 10 file and decodes its first frame, without a library.
 *
 * Header: preamble + "DICM", the file meta group (explicit VR little endian), then the data set in explicit or implicit
 * VR little endian or explicit VR big endian, skipping sequences of defined or undefined length (nested). Only the
 * fields the clinic uses are kept. The same rules as the server's reader (`Clinic.Domain.DicomHeader`).
 *
 * Pixels: native (8, 16 or 32 bits, signed or unsigned, any bits stored, MONOCHROME1/2, RGB interleaved or planar,
 * YBR_FULL and YBR_FULL_422), RLE lossless (PS3.5 Annex G) and baseline JPEG (decoded by the browser's own JPEG
 * decoder). JPEG-LS, JPEG 2000 and lossless JPEG are recognised but not decoded: the file can still be stored and
 * downloaded for the imaging software.
 *
 * Values are "modality values" (rescale slope and intercept applied). Display uses the DICOM linear window function.
 */

export class DicomError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DicomError';
  }
}

export const SYNTAX = {
  implicitLE: '1.2.840.10008.1.2',
  explicitLE: '1.2.840.10008.1.2.1',
  deflate: '1.2.840.10008.1.2.1.99',
  explicitBE: '1.2.840.10008.1.2.2',
  rle: '1.2.840.10008.1.2.5',
  jpegBaseline: '1.2.840.10008.1.2.4.50',
} as const;

const SYNTAX_NAMES: Record<string, string> = {
  [SYNTAX.implicitLE]: 'Implicit VR little endian',
  [SYNTAX.explicitLE]: 'Explicit VR little endian',
  [SYNTAX.deflate]: 'Deflated',
  [SYNTAX.explicitBE]: 'Explicit VR big endian',
  [SYNTAX.rle]: 'RLE lossless',
  [SYNTAX.jpegBaseline]: 'JPEG baseline',
  '1.2.840.10008.1.2.4.51': 'JPEG extended (12-bit)',
  '1.2.840.10008.1.2.4.57': 'JPEG lossless',
  '1.2.840.10008.1.2.4.70': 'JPEG lossless',
  '1.2.840.10008.1.2.4.80': 'JPEG-LS',
  '1.2.840.10008.1.2.4.81': 'JPEG-LS',
  '1.2.840.10008.1.2.4.90': 'JPEG 2000',
  '1.2.840.10008.1.2.4.91': 'JPEG 2000',
};
export const syntaxName = (uid: string) => SYNTAX_NAMES[uid] ?? uid;
const DECODABLE = new Set<string>([SYNTAX.implicitLE, SYNTAX.explicitLE, SYNTAX.explicitBE, SYNTAX.rle, SYNTAX.jpegBaseline]);

export interface DicomInfo {
  transferSyntax: string;
  patientName: string | null;
  patientId: string | null;
  birthDate: string | null;
  studyDate: string | null;
  modality: string | null;
  bodyPart: string | null;
  manufacturer: string | null;
  description: string | null;
  comments: string | null;
  rows: number;
  cols: number;
  bitsAllocated: number;
  bitsStored: number;
  pixelRepresentation: number;
  samples: number;
  photometric: string;
  planar: number;
  frames: number;
  /** Millimetres per pixel [row spacing, column spacing] from Pixel Spacing or Imager Pixel Spacing. */
  spacing: [number, number] | null;
  windowCenter: number | null;
  windowWidth: number | null;
  slope: number;
  intercept: number;
  /** Where the pixel data value starts and its length (−1 = encapsulated, undefined length). */
  pixelOffset: number;
  pixelLength: number;
  littleEndian: boolean;
  /** Whether this decoder can show the pixels. */
  decodable: boolean;
}

const LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);

/** Value representations of the tags kept, for implicit-VR files (where the file does not say). */
const DICTIONARY: Record<number, string> = {
  0x00100010: 'PN',
  0x00100020: 'LO',
  0x00100030: 'DA',
  0x00080060: 'CS',
  0x00080020: 'DA',
  0x00080070: 'LO',
  0x0008103e: 'LO',
  0x00081030: 'LO',
  0x00180015: 'CS',
  0x00204000: 'LT',
  0x00280002: 'US',
  0x00280004: 'CS',
  0x00280006: 'US',
  0x00280008: 'IS',
  0x00280010: 'US',
  0x00280011: 'US',
  0x00280030: 'DS',
  0x00181164: 'DS',
  0x00280100: 'US',
  0x00280101: 'US',
  0x00280103: 'US',
  0x00281050: 'DS',
  0x00281051: 'DS',
  0x00281052: 'DS',
  0x00281053: 'DS',
};

const PIXEL_DATA = 0x7fe00010;
const ITEM = 0xfffee000;
const ITEM_END = 0xfffee00d;
const SEQ_END = 0xfffee0dd;
const UNDEFINED = 0xffffffff;

class Reader {
  pos = 0;
  constructor(
    readonly view: DataView,
    public little: boolean,
  ) {}
  get left() {
    return this.view.byteLength - this.pos;
  }
  need(n: number, what = 'The DICOM file ends too early; it may be damaged.') {
    if (this.left < n) throw new DicomError(what);
  }
  u16() {
    this.need(2);
    const v = this.view.getUint16(this.pos, this.little);
    this.pos += 2;
    return v;
  }
  u32() {
    this.need(4);
    const v = this.view.getUint32(this.pos, this.little);
    this.pos += 4;
    return v;
  }
  tag() {
    const g = this.u16();
    const e = this.u16();
    return ((g << 16) | e) >>> 0;
  }
  ascii(n: number) {
    this.need(n);
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.view.getUint8(this.pos + i));
    this.pos += n;
    return s;
  }
  bytes(n: number) {
    this.need(n);
    const b = new Uint8Array(this.view.buffer, this.view.byteOffset + this.pos, n);
    this.pos += n;
    return b;
  }
}

function vrLength(r: Reader, explicitVr: boolean, tag: number): [string, number] {
  // Items and delimiters never carry a VR, even in explicit-VR data sets.
  if (!explicitVr || tag >>> 16 === 0xfffe) return [DICTIONARY[tag] ?? 'UN', r.u32()];
  const vr = r.ascii(2);
  if (!/^[A-Z]{2}$/.test(vr)) throw new DicomError('The DICOM file is damaged (unreadable value type).');
  if (LONG_VRS.has(vr)) {
    r.u16(); // reserved
    return [vr, r.u32()];
  }
  return [vr, r.u16()];
}

function skipUndefined(r: Reader, explicitVr: boolean, depth: number) {
  if (depth > 32) throw new DicomError('The DICOM file nests sequences too deeply.');
  const inside = 'The DICOM file ends inside a sequence; it may be damaged.';
  for (;;) {
    r.need(8, inside);
    const tag = r.tag();
    const len = r.u32();
    if (tag === SEQ_END) return;
    if (tag !== ITEM) throw new DicomError('The DICOM file is damaged (unexpected element inside a sequence).');
    if (len !== UNDEFINED) {
      r.need(len, inside);
      r.pos += len;
      continue;
    }
    for (;;) {
      r.need(8, inside);
      const t = r.tag();
      if (t === ITEM_END) {
        r.u32();
        break;
      }
      const [, l] = vrLength(r, explicitVr, t);
      if (l === UNDEFINED) skipUndefined(r, explicitVr, depth + 1);
      else {
        r.need(l, inside);
        r.pos += l;
      }
    }
  }
}

const text = (b: Uint8Array) => {
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return s.replace(/[\0 ]+$/, '').trim();
};

/** Reads the header and finds the pixel data. Throws a DicomError a clinician can act on. */
export function parseDicom(buffer: ArrayBuffer): DicomInfo {
  const view = new DataView(buffer);
  if (buffer.byteLength < 132 || String.fromCharCode(...new Uint8Array(buffer, 128, 4)) !== 'DICM')
    throw new DicomError('This is not a DICOM file (no "DICM" marker). Export it as DICOM Part 10 from the imaging software.');
  const r = new Reader(view, true);
  r.pos = 132;
  let syntax = '';
  for (;;) {
    const start = r.pos;
    if (r.left < 8) throw new DicomError('The DICOM file has no data after its header.');
    const tag = r.tag();
    if (tag >>> 16 !== 0x0002) {
      r.pos = start;
      break;
    }
    const [, len] = vrLength(r, true, tag);
    if (len === UNDEFINED || len > r.left) throw new DicomError('The DICOM file header is damaged.');
    const v = r.bytes(len);
    if (tag === 0x00020010) syntax = text(v);
  }
  if (!syntax) throw new DicomError('The DICOM file does not say how its data is encoded (transfer syntax missing).');
  if (syntax === SYNTAX.deflate) throw new DicomError('This DICOM file is deflate-compressed, which is not supported. Export it uncompressed or as JPEG from the imaging software.');
  const explicitVr = syntax !== SYNTAX.implicitLE;
  r.little = syntax !== SYNTAX.explicitBE;

  const values = new Map<number, Uint8Array>();
  let pixelOffset = -1;
  let pixelLength = 0;
  let count = 0;
  while (r.left >= 8) {
    if (++count > 100_000) throw new DicomError('The DICOM file has too many elements.');
    const tag = r.tag();
    const [, len] = vrLength(r, explicitVr, tag);
    if (tag === PIXEL_DATA) {
      pixelOffset = r.pos;
      pixelLength = len === UNDEFINED ? -1 : len;
      break;
    }
    if (len === UNDEFINED) {
      skipUndefined(r, explicitVr, 0);
      continue;
    }
    if (len > r.left) throw new DicomError('The DICOM file ends too early; it may be damaged.');
    if (DICTIONARY[tag] && len <= 1024) values.set(tag, r.bytes(len));
    else r.pos += len;
  }
  if (pixelOffset < 0) throw new DicomError('The DICOM file has no image data (it may be a report or a structured document).');

  const str = (t: number) => {
    const v = values.get(t);
    return v ? text(v) || null : null;
  };
  const us = (t: number, fallback: number) => {
    const v = values.get(t);
    return v && v.length >= 2 ? new DataView(v.buffer, v.byteOffset, 2).getUint16(0, r.little) : fallback;
  };
  const ds = (t: number, i = 0) => {
    const parts = str(t)?.split('\\');
    const n = parts && parts.length > i ? Number(parts[i]!.trim()) : NaN;
    return Number.isFinite(n) ? n : null;
  };

  const rows = us(0x00280010, 0);
  const cols = us(0x00280011, 0);
  if (rows <= 0 || cols <= 0) throw new DicomError('The DICOM file does not give the image size.');
  const bitsAllocated = us(0x00280100, 16);
  const frames = Math.max(1, Number.parseInt(str(0x00280008) ?? '1', 10) || 1);
  const spacingTag = values.has(0x00280030) ? 0x00280030 : 0x00181164;
  let sr = ds(spacingTag, 0);
  let sc = ds(spacingTag, 1) ?? sr;
  if (sr !== null && (sr <= 0 || sr > 10)) sr = null;
  if (sc !== null && (sc <= 0 || sc > 10)) sc = null;
  const samples = us(0x00280002, 1);
  const photometric = (str(0x00280004) ?? (samples === 3 ? 'RGB' : 'MONOCHROME2')).toUpperCase();
  const supportedPhotometric = ['MONOCHROME1', 'MONOCHROME2', 'RGB', 'YBR_FULL', 'YBR_FULL_422'].includes(photometric);
  return {
    transferSyntax: syntax,
    patientName: str(0x00100010),
    patientId: str(0x00100020),
    birthDate: str(0x00100030),
    studyDate: str(0x00080020),
    modality: str(0x00080060),
    bodyPart: str(0x00180015),
    manufacturer: str(0x00080070),
    description: str(0x0008103e) ?? str(0x00081030),
    comments: str(0x00204000),
    rows,
    cols,
    bitsAllocated,
    bitsStored: us(0x00280101, bitsAllocated),
    pixelRepresentation: us(0x00280103, 0),
    samples,
    photometric,
    planar: us(0x00280006, 0),
    frames,
    spacing: sr !== null && sc !== null ? [sr, sc] : null,
    windowCenter: ds(0x00281050),
    windowWidth: ds(0x00281051),
    slope: ds(0x00281053) ?? 1,
    intercept: ds(0x00281052) ?? 0,
    pixelOffset,
    pixelLength,
    littleEndian: r.little,
    decodable: DECODABLE.has(syntax) && [8, 16, 32].includes(bitsAllocated) && (samples === 1 || samples === 3) && supportedPhotometric,
  };
}

/* ---------------- Pixel decoding ---------------- */

export interface DecodedImage {
  width: number;
  height: number;
  /** Greyscale modality values (one per pixel), or null for colour images. */
  grey: Float32Array | null;
  /** Colour pixels as RGBA, or null for greyscale. */
  rgba: Uint8ClampedArray | null;
  min: number;
  max: number;
  /** The window the file asks for, or one that frames the data (0.5–99.5 percentile). */
  window: { center: number; width: number };
  /** Full data range window. */
  fullWindow: { center: number; width: number };
  /** MONOCHROME1: low values are bright, so the default display is inverted. */
  invert: boolean;
}

/** The fragments of encapsulated pixel data (after the Basic Offset Table), in order. */
function fragments(buffer: ArrayBuffer, info: DicomInfo): Uint8Array[] {
  const r = new Reader(new DataView(buffer), info.littleEndian);
  r.pos = info.pixelOffset;
  const out: Uint8Array[] = [];
  let first = true;
  while (r.left >= 8) {
    const tag = r.tag();
    const len = r.u32();
    if (tag === SEQ_END) break;
    if (tag !== ITEM || len === UNDEFINED) throw new DicomError('The compressed image data in the DICOM file is damaged.');
    const b = r.bytes(len);
    if (first) first = false; // Basic Offset Table
    else out.push(b);
  }
  if (!out.length) throw new DicomError('The DICOM file has no compressed image data.');
  return out;
}

/** PackBits, one RLE segment, into `out` (exactly out.length bytes). */
export function unpackBits(src: Uint8Array, out: Uint8Array) {
  let i = 0;
  let o = 0;
  while (o < out.length && i < src.length) {
    const n = src[i++]!;
    if (n < 128) {
      const count = n + 1;
      if (i + count > src.length) throw new DicomError('The RLE image data is damaged.');
      out.set(src.subarray(i, i + Math.min(count, out.length - o)), o);
      i += count;
      o += count;
    } else if (n > 128) {
      const count = 257 - n;
      const v = src[i++]!;
      out.fill(v, o, Math.min(out.length, o + count));
      o += count;
    }
    // 128: no operation.
  }
  if (o < out.length) throw new DicomError('The RLE image data is shorter than the image.');
}

/** Decodes an RLE frame into native little-endian interleaved samples. */
function rleFrame(frame: Uint8Array, info: DicomInfo): { data: Uint8Array; planar: number } {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  if (frame.byteLength < 64) throw new DicomError('The RLE image data is damaged.');
  const segments = view.getUint32(0, true);
  const bytesPerSample = info.bitsAllocated / 8;
  if (segments !== bytesPerSample * info.samples || segments > 15) throw new DicomError('The RLE image data does not match the image description.');
  const offsets = Array.from({ length: segments }, (_, k) => view.getUint32(4 + k * 4, true));
  const n = info.rows * info.cols;
  const out = new Uint8Array(n * bytesPerSample * info.samples);
  const plane = new Uint8Array(n);
  for (let k = 0; k < segments; k++) {
    const end = k + 1 < segments ? offsets[k + 1]! : frame.byteLength;
    unpackBits(frame.subarray(offsets[k]!, end), plane);
    // Segment order: sample by sample, most significant byte first. Output: little endian, interleaved (planar 0).
    const sample = Math.floor(k / bytesPerSample);
    const byte = bytesPerSample - 1 - (k % bytesPerSample);
    const stride = bytesPerSample * info.samples;
    const base = sample * bytesPerSample + byte;
    for (let p = 0; p < n; p++) out[p * stride + base] = plane[p]!;
  }
  return { data: out, planar: 0 };
}

async function jpegFrame(frames: Uint8Array[], info: DicomInfo): Promise<Uint8ClampedArray> {
  if (typeof createImageBitmap !== 'function') throw new DicomError('This browser cannot decode JPEG data in DICOM files.');
  // One frame: all fragments belong to it.
  const bytes = frames.length === 1 ? frames[0]! : new Uint8Array(frames.reduce((a, f) => a + f.length, 0));
  if (frames.length > 1) {
    let o = 0;
    for (const f of frames) {
      bytes.set(f, o);
      o += f.length;
    }
  }
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
  try {
    if (bitmap.width !== info.cols || bitmap.height !== info.rows) throw new DicomError('The JPEG image size does not match the DICOM header.');
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bitmap.width, bitmap.height) : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new DicomError('This browser cannot draw the image.');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  } finally {
    bitmap.close();
  }
}

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

function ybrToRgb(y: number, cb: number, cr: number): [number, number, number] {
  return [clamp8(y + 1.402 * (cr - 128)), clamp8(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)), clamp8(y + 1.772 * (cb - 128))];
}

/** Percentile window (0.5–99.5 %) from a coarse histogram of the values. */
function percentileWindow(values: Float32Array, min: number, max: number) {
  if (max <= min) return { center: min, width: 1 };
  const bins = 4096;
  const hist = new Uint32Array(bins);
  const scale = (bins - 1) / (max - min);
  for (let i = 0; i < values.length; i++) hist[Math.round((values[i]! - min) * scale)]!++;
  const lowCount = values.length * 0.005;
  const highCount = values.length * 0.995;
  let acc = 0;
  let lo = 0;
  let hi = bins - 1;
  for (let b = 0; b < bins; b++) {
    acc += hist[b]!;
    if (acc >= lowCount) {
      lo = b;
      break;
    }
  }
  acc = 0;
  for (let b = 0; b < bins; b++) {
    acc += hist[b]!;
    if (acc >= highCount) {
      hi = b;
      break;
    }
  }
  const a = min + lo / scale;
  const z = min + hi / scale;
  return { center: (a + z) / 2, width: Math.max(1, z - a) };
}

/** Decodes the first frame. */
export async function decodeDicom(buffer: ArrayBuffer, info: DicomInfo = parseDicom(buffer)): Promise<DecodedImage> {
  if (!info.decodable)
    throw new DicomError(`This DICOM file uses ${syntaxName(info.transferSyntax)} (${info.photometric}), which the browser viewer cannot show. Download it to open it in the imaging software.`);
  const { rows, cols, samples } = info;
  const n = rows * cols;
  const bytesPerSample = info.bitsAllocated / 8;
  let raw: Uint8Array;
  let little = info.littleEndian;
  let planar = info.planar;

  if (info.transferSyntax === SYNTAX.jpegBaseline) {
    const rgba = await jpegFrame(fragments(buffer, info), info);
    if (samples === 1) {
      const grey = new Float32Array(n);
      for (let i = 0; i < n; i++) grey[i] = rgba[i * 4]! * info.slope + info.intercept;
      return greyResult(grey, info);
    }
    return colourResult(rgba, cols, rows);
  }
  if (info.transferSyntax === SYNTAX.rle) {
    const frame = rleFrame(fragments(buffer, info)[0]!, info);
    raw = frame.data;
    little = true;
    planar = frame.planar;
  } else {
    const frameBytes = n * samples * bytesPerSample;
    if (info.pixelLength >= 0 && info.pixelLength < frameBytes && !(info.photometric === 'YBR_FULL_422' && info.pixelLength >= (frameBytes * 2) / 3))
      throw new DicomError('The DICOM file has less image data than its size says; it may be damaged.');
    const len = info.photometric === 'YBR_FULL_422' ? Math.ceil((frameBytes * 2) / 3) : frameBytes;
    if (info.pixelOffset + len > buffer.byteLength) throw new DicomError('The DICOM file ends inside the image data; it may be damaged.');
    raw = new Uint8Array(buffer, info.pixelOffset, len);
  }

  if (samples === 3) {
    const rgba = new Uint8ClampedArray(n * 4);
    const at = (i: number) => (bytesPerSample === 1 ? raw[i]! : new DataView(raw.buffer, raw.byteOffset).getUint16(i * 2, little) >> Math.max(0, info.bitsStored - 8));
    if (info.photometric === 'YBR_FULL_422') {
      // Two pixels share one Cb and Cr: Y1 Y2 Cb Cr.
      for (let p = 0, s = 0; p < n; p += 2, s += 4) {
        const cb = at(s + 2);
        const cr = at(s + 3);
        for (let k = 0; k < 2 && p + k < n; k++) {
          const [rr, gg, bb] = ybrToRgb(at(s + k), cb, cr);
          rgba.set([rr, gg, bb, 255], (p + k) * 4);
        }
      }
    } else {
      for (let p = 0; p < n; p++) {
        const [a, b, c] = planar === 1 ? [at(p), at(n + p), at(2 * n + p)] : [at(p * 3), at(p * 3 + 1), at(p * 3 + 2)];
        const [rr, gg, bb] = info.photometric === 'YBR_FULL' ? ybrToRgb(a, b, c) : [a, b, c];
        rgba[p * 4] = rr;
        rgba[p * 4 + 1] = gg;
        rgba[p * 4 + 2] = bb;
        rgba[p * 4 + 3] = 255;
      }
    }
    return colourResult(rgba, cols, rows);
  }

  // Greyscale: mask to the stored bits, sign-extend when signed, then rescale.
  const grey = new Float32Array(n);
  const bits = info.bitsStored;
  const signed = info.pixelRepresentation === 1;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const mask = bits >= 32 ? 0xffffffff : 2 ** bits - 1;
  const signBit = 2 ** (bits - 1);
  for (let i = 0; i < n; i++) {
    let v = bytesPerSample === 1 ? raw[i]! : bytesPerSample === 2 ? view.getUint16(i * 2, little) : view.getUint32(i * 4, little);
    if (bits < info.bitsAllocated) v = v & mask;
    if (signed && v >= signBit) v -= 2 * signBit;
    grey[i] = v * info.slope + info.intercept;
  }
  return greyResult(grey, info);
}

function greyResult(grey: Float32Array, info: DicomInfo): DecodedImage {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < grey.length; i++) {
    const v = grey[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const fullWindow = { center: (min + max) / 2, width: Math.max(1, max - min) };
  const fromFile = info.windowCenter !== null && info.windowWidth !== null && info.windowWidth > 0 ? { center: info.windowCenter, width: info.windowWidth } : null;
  return {
    width: info.cols,
    height: info.rows,
    grey,
    rgba: null,
    min,
    max,
    window: fromFile ?? percentileWindow(grey, min, max),
    fullWindow,
    invert: info.photometric === 'MONOCHROME1',
  };
}

function colourResult(rgba: Uint8ClampedArray, width: number, height: number): DecodedImage {
  return { width, height, grey: null, rgba, min: 0, max: 255, window: { center: 127.5, width: 256 }, fullWindow: { center: 127.5, width: 256 }, invert: false };
}

/** Auto contrast: the 0.5–99.5 percentile window of a greyscale image (null for colour). */
export function autoWindow(img: DecodedImage) {
  return img.grey ? percentileWindow(img.grey, img.min, img.max) : null;
}

/**
 * Renders with the DICOM linear window (PS3.3 C.11.2.1.2) into RGBA. Colour images get the same window applied to
 * each channel (brightness and contrast). `invert` shows the negative. Output levels are floored (a typed-array store
 * would round half to even, which shifts odd values of the identity window by one), so the default window of a photo
 * shows its pixels unchanged.
 */
export function renderWindow(img: DecodedImage, center: number, width: number, invert: boolean, out: Uint8ClampedArray = new Uint8ClampedArray(img.width * img.height * 4)) {
  const w = Math.max(1, width);
  const lo = center - 0.5 - (w - 1) / 2;
  const k = 255 / (w - 1 || 1);
  const n = img.width * img.height;
  if (img.grey) {
    const g = img.grey;
    for (let i = 0; i < n; i++) {
      let v = (g[i]! - lo) * k;
      v = v < 0 ? 0 : v > 255 ? 255 : v | 0;
      if (invert) v = 255 - v;
      const o = i * 4;
      out[o] = out[o + 1] = out[o + 2] = v;
      out[o + 3] = 255;
    }
  } else if (img.rgba) {
    const s = img.rgba;
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      const m = Math.max(0, Math.min(255, Math.floor((v - lo) * k)));
      lut[v] = invert ? 255 - m : m;
    }
    for (let i = 0; i < n * 4; i += 4) {
      out[i] = lut[s[i]!]!;
      out[i + 1] = lut[s[i + 1]!]!;
      out[i + 2] = lut[s[i + 2]!]!;
      out[i + 3] = 255;
    }
  }
  return out;
}

/* ---------------- Patient identity ---------------- */

function nameParts(name: string) {
  const plain = name.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
  return new Set(plain.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

/** The name as written in a DICOM header, readable ("Hassan^Maya" → "Maya Hassan"). */
export function readableDicomName(pn: string | null) {
  const parts = (pn ?? '').split('=')[0]!.split('^');
  const family = parts[0]?.trim() ?? '';
  const given = parts
    .slice(1, 3)
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
  return [given, family].filter(Boolean).join(' ');
}

/** A DICOM date (yyyymmdd) as yyyy-mm-dd, or null. */
export function dicomDate(da: string | null) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(da ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * The same check as the server: "match" when every name part in the file is one of the record's name parts (at least
 * two parts, or the record has one) and the birth date, if both have one, is the same; "absent" when the file has no
 * name; otherwise "mismatch". The server repeats it on upload.
 */
export function checkPatient(info: Pick<DicomInfo, 'patientName' | 'birthDate'>, recordName: string, recordBirth: string | null): 'match' | 'absent' | 'mismatch' {
  const file = nameParts((info.patientName ?? '').split('=')[0]!.replace(/\^/g, ' '));
  if (file.size === 0) return 'absent';
  const record = nameParts(recordName);
  const nameOk = [...file].every((p) => record.has(p)) && (file.size >= 2 || record.size === 1);
  const fileBirth = dicomDate(info.birthDate);
  const birthOk = !recordBirth || !fileBirth || fileBirth === recordBirth;
  return nameOk && birthOk ? 'match' : 'mismatch';
}
