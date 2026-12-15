import { SYNTAX } from '../features/imaging/dicom';

/** A small DICOM (Part 10) writer for the tests: synthetic files only. */

export const LONG = new Set(['OB', 'OW', 'SQ', 'UN', 'UT']);
export const ITEM = 0xfffee000;
export const ITEM_END = 0xfffee00d;
export const SEQ_END = 0xfffee0dd;
export const UNDEFINED = 0xffffffff;

export class Writer {
  bytes: number[] = [];
  constructor(
    readonly little = true,
    readonly explicit = true,
  ) {}
  u16(v: number) {
    const a = v & 0xff;
    const b = (v >>> 8) & 0xff;
    this.bytes.push(...(this.little ? [a, b] : [b, a]));
    return this;
  }
  u32(v: number) {
    const x = [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    this.bytes.push(...(this.little ? x : x.reverse()));
    return this;
  }
  tag(t: number) {
    return this.u16(t >>> 16).u16(t & 0xffff);
  }
  head(t: number, vr: string, len: number) {
    this.tag(t);
    if (this.explicit && t >>> 16 !== 0xfffe) {
      this.bytes.push(vr.charCodeAt(0), vr.charCodeAt(1));
      if (LONG.has(vr)) this.u16(0).u32(len);
      else this.u16(len);
    } else this.u32(len);
    return this;
  }
  el(t: number, vr: string, value: ArrayLike<number>) {
    this.head(t, vr, value.length);
    for (let i = 0; i < value.length; i++) this.bytes.push(value[i]!);
    return this;
  }
  str(t: number, vr: string, s: string) {
    const v = [...s].map((c) => c.charCodeAt(0));
    if (v.length % 2) v.push(vr === 'UI' ? 0 : 0x20);
    return this.el(t, vr, v);
  }
  us(t: number, n: number) {
    return this.el(t, 'US', new Writer(this.little).u16(n).bytes);
  }
  sub() {
    return new Writer(this.little, this.explicit);
  }
}

export function dicomFile(syntax: string, body: (w: Writer) => void): ArrayBuffer {
  const meta = new Writer(true, true).str(0x00020010, 'UI', syntax);
  const ds = new Writer(syntax !== SYNTAX.explicitBE, syntax !== SYNTAX.implicitLE);
  body(ds);
  const out = new Uint8Array(132 + meta.bytes.length + ds.bytes.length);
  out.set([...'DICM'].map((c) => c.charCodeAt(0)), 128);
  out.set(meta.bytes, 132);
  out.set(ds.bytes, 132 + meta.bytes.length);
  return out.buffer;
}

export interface Header {
  rows?: number;
  cols?: number;
  bits?: number;
  stored?: number;
  signed?: number;
  photometric?: string;
  samples?: number;
  planar?: number;
  name?: string | null;
  birth?: string;
  spacing?: string | null;
  imagerSpacing?: string;
  extra?: (w: Writer) => void;
}

export function header(w: Writer, h: Header = {}) {
  w.str(0x00080020, 'DA', '20261122');
  w.str(0x00080060, 'CS', 'IO');
  h.extra?.(w);
  if (h.name !== null) w.str(0x00100010, 'PN', h.name ?? 'Hassan^Maya');
  w.str(0x00100030, 'DA', h.birth ?? '19970614');
  if (h.imagerSpacing) w.str(0x00181164, 'DS', h.imagerSpacing);
  w.us(0x00280002, h.samples ?? 1);
  w.str(0x00280004, 'CS', h.photometric ?? 'MONOCHROME2');
  if (h.planar !== undefined) w.us(0x00280006, h.planar);
  if (h.rows !== 0) w.us(0x00280010, h.rows ?? 2);
  w.us(0x00280011, h.cols ?? 3);
  if (h.spacing !== null) w.str(0x00280030, 'DS', h.spacing ?? '0.04\\0.04');
  w.us(0x00280100, h.bits ?? 16);
  w.us(0x00280101, h.stored ?? h.bits ?? 12);
  w.us(0x00280103, h.signed ?? 0);
}

export function pixels16(w: Writer, values: number[], declared = values.length * 2) {
  w.head(0x7fe00010, 'OW', declared);
  for (const v of values) w.u16(v & 0xffff);
}

export function pixels8(w: Writer, values: number[]) {
  const v = values.length % 2 ? [...values, 0] : values;
  w.el(0x7fe00010, 'OB', v);
}

export function encapsulated(w: Writer, frames: number[][]) {
  w.head(0x7fe00010, 'OB', UNDEFINED);
  w.tag(ITEM).u32(0); // empty Basic Offset Table
  for (const f of frames) {
    w.tag(ITEM).u32(f.length);
    w.bytes.push(...f);
  }
  w.tag(SEQ_END).u32(0);
}

/** An RLE frame: the 64-byte header (segment count and offsets), then the PackBits segments. */
export function rleFrame(segments: number[][]) {
  const head = new Writer(true).u32(segments.length);
  let offset = 64;
  for (let k = 0; k < 15; k++) {
    head.u32(k < segments.length ? offset : 0);
    if (k < segments.length) offset += segments[k]!.length;
  }
  const frame = [...head.bytes, ...segments.flat()];
  return frame.length % 2 ? [...frame, 0] : frame;
}
