import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

/**
 * Pure geometry for the scan viewer (Phase 3e), run inside a Web Worker so large scans never block the page:
 * parsing with the three.js loaders (MIT), the outline of a section plane, nearest-point queries on a uniform grid,
 * rigid alignment of two scans (trimmed point-to-point ICP, Horn's closed form) and the signed surface change
 * between two aligned scans (point-to-plane distance to the nearest point). Units are the file's (mm for dental scanners).
 */

export type ScanFormat = 'stl' | 'ply' | 'obj';
export type Vec3 = [number, number, number];

export interface ScanMesh {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array | null;
  /** Linear RGB per vertex, when the file has colour: floats 0–1, or bytes 0–255 (normalised; a quarter of the memory). */
  colors: Float32Array | Uint8Array | null;
  triangles: number;
  min: Vec3;
  max: Vec3;
}

export function parseScan(buffer: ArrayBuffer, format: ScanFormat): ScanMesh {
  let geometry: THREE.BufferGeometry;
  if (format === 'stl') geometry = new STLLoader().parse(buffer);
  else if (format === 'ply') geometry = new PLYLoader().parse(buffer);
  else {
    const group = new OBJLoader().parse(new TextDecoder().decode(buffer));
    const parts: THREE.BufferGeometry[] = [];
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) parts.push((o as THREE.Mesh).geometry);
    });
    geometry = mergeNonIndexed(parts);
  }
  let position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position || position.count === 0) throw new Error('The file has no triangles to show.');
  // STL and OBJ arrive as separate triangles (every shared corner repeated). Welding identical corners shares them:
  // about a third of the memory, faster comparisons, and smooth shading like the scanner's own software. Files with
  // per-corner colour are left as they are, so no colour is lost.
  if (!geometry.getIndex() && !geometry.getAttribute('color')) {
    const welded = weld(position.array as Float32Array);
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(welded.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(welded.index, 1));
    position = geometry.getAttribute('position') as THREE.BufferAttribute;
  }
  const index = geometry.getIndex();
  if (!geometry.getAttribute('normal') || index) geometry.computeVertexNormals();
  const color = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
  const positions = Float32Array.from(position.array as ArrayLike<number>);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  return {
    positions,
    normals: Float32Array.from(geometry.getAttribute('normal').array as ArrayLike<number>),
    index: index ? Uint32Array.from(index.array as ArrayLike<number>) : null,
    colors: color ? colorArray(color) : null,
    triangles: (index ? index.count : position.count) / 3,
    min,
    max,
  };
}

/**
 * Shares corners with exactly the same coordinates (exporters write a shared corner with identical floats), using an
 * open-addressing hash on the float bits: linear time, no strings. Returns unique positions and a triangle index.
 */
export function weld(soup: Float32Array): { positions: Float32Array; index: Uint32Array } {
  const n = soup.length / 3;
  let size = 1;
  while (size < n * 2) size <<= 1;
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  const bits = new Uint32Array(soup.buffer, soup.byteOffset, soup.length);
  const out = new Float32Array(soup.length);
  const index = new Uint32Array(n);
  let unique = 0;
  for (let i = 0; i < n; i++) {
    const x = soup[i * 3]!, y = soup[i * 3 + 1]!, z = soup[i * 3 + 2]!;
    // −0 and +0 are the same corner: hash them alike.
    const bx = x === 0 ? 0 : bits[i * 3]!, by = y === 0 ? 0 : bits[i * 3 + 1]!, bz = z === 0 ? 0 : bits[i * 3 + 2]!;
    let h = (Math.imul(bx, 73856093) ^ Math.imul(by, 19349663) ^ Math.imul(bz, 83492791)) & mask;
    for (;;) {
      const j = table[h]!;
      if (j === -1) {
        table[h] = unique;
        out[unique * 3] = x;
        out[unique * 3 + 1] = y;
        out[unique * 3 + 2] = z;
        index[i] = unique++;
        break;
      }
      if (out[j * 3] === x && out[j * 3 + 1] === y && out[j * 3 + 2] === z) {
        index[i] = j;
        break;
      }
      h = (h + 1) & mask;
    }
  }
  return { positions: out.slice(0, unique * 3), index };
}

/** Colours as bytes when the loader stored normalised bytes (PLY uchar), floats 0–1 otherwise. */
function colorArray(color: THREE.BufferAttribute): Float32Array | Uint8Array {
  if (color.normalized && color.array instanceof Uint8Array) return Uint8Array.from(color.array);
  if (!color.normalized) return Float32Array.from(color.array as ArrayLike<number>);
  const out = new Float32Array(color.count * 3);
  for (let i = 0; i < color.count; i++) {
    out[i * 3] = color.getX(i);
    out[i * 3 + 1] = color.getY(i);
    out[i * 3 + 2] = color.getZ(i);
  }
  return out;
}

/** A colour component as 0–1, whichever form the array is in. */
export const colorAt = (colors: Float32Array | Uint8Array, i: number) => (colors instanceof Uint8Array ? colors[i]! / 255 : colors[i]!);

function mergeNonIndexed(parts: THREE.BufferGeometry[]) {
  const geos = parts.map((g) => (g.getIndex() ? g.toNonIndexed() : g));
  const count = geos.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const pos = new Float32Array(count * 3);
  const allColor = geos.length > 0 && geos.every((g) => g.getAttribute('color'));
  const col = allColor ? new Float32Array(count * 3) : null;
  let o = 0;
  for (const g of geos) {
    pos.set(g.getAttribute('position').array as Float32Array, o);
    if (col) col.set(g.getAttribute('color').array as Float32Array, o);
    o += g.getAttribute('position').count * 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

const triCount = (m: Pick<ScanMesh, 'positions' | 'index'>) => (m.index ? m.index.length : m.positions.length / 3) / 3;

/**
 * Segments where the plane `axis = value` cuts the surface (pairs of points, 6 floats per segment), optionally after a
 * rigid transform of the mesh (column-major 4×4).
 */
export function sectionOutline(m: Pick<ScanMesh, 'positions' | 'index'>, axis: 0 | 1 | 2, value: number, matrix?: ArrayLike<number>): Float32Array {
  const out: number[] = [];
  const p = m.positions;
  const n = triCount(m);
  const v = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
  const d = new Float64Array(3);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const i = (m.index ? m.index[t * 3 + k]! : t * 3 + k) * 3;
      const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
      const w = v[k]!;
      if (matrix) {
        w[0] = matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!;
        w[1] = matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!;
        w[2] = matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!;
      } else {
        w[0] = x;
        w[1] = y;
        w[2] = z;
      }
      d[k] = w[axis]! - value;
    }
    const pos = (d[0]! > 0 ? 1 : 0) + (d[1]! > 0 ? 1 : 0) + (d[2]! > 0 ? 1 : 0);
    if (pos === 0 || pos === 3) continue;
    for (let k = 0; k < 3; k++) {
      const a = k;
      const b = (k + 1) % 3;
      if (d[a]! > 0 === d[b]! > 0) continue;
      const s = d[a]! / (d[a]! - d[b]!);
      for (let c = 0; c < 3; c++) out.push(v[a]![c]! + (v[b]![c]! - v[a]![c]!) * s);
    }
  }
  return Float32Array.from(out);
}

/** Uniform grid over a point set for nearest-neighbour queries. */
export class PointGrid {
  readonly cell: number;
  private readonly origin: Vec3;
  private readonly dims: Vec3;
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;

  constructor(
    readonly points: Float32Array,
    cell?: number,
  ) {
    const n = points.length / 3;
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, points[i + k]!);
        max[k] = Math.max(max[k]!, points[i + k]!);
      }
    const size = max.map((v, k) => Math.max(v - min[k]!, 1e-6)) as Vec3;
    // Scans are surfaces, not volumes: size cells from the area the points spread over (a few points per occupied
    // cell), not from the box volume (which put dozens of points in each cell). At most ~4 million cells.
    const area = size[0] * size[1] + size[1] * size[2] + size[0] * size[2];
    let c = cell ?? Math.max(Math.sqrt(area / Math.max(1, n)) * 1.2, 1e-3);
    while ((Math.floor(size[0] / c) + 1) * (Math.floor(size[1] / c) + 1) * (Math.floor(size[2] / c) + 1) > 4_000_000) c *= 1.25;
    this.cell = c;
    this.origin = min;
    this.dims = size.map((s) => Math.floor(s / c) + 1) as Vec3;
    const cells = this.dims[0] * this.dims[1] * this.dims[2];
    const counts = new Uint32Array(cells + 1);
    const cellOf = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const id = this.cellId(points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!);
      cellOf[i] = id;
      counts[id + 1]!++;
    }
    for (let i = 0; i < cells; i++) counts[i + 1]! += counts[i]!;
    this.start = counts.slice();
    this.items = new Uint32Array(n);
    const fill = counts.slice(0, cells);
    for (let i = 0; i < n; i++) this.items[fill[cellOf[i]!]!++] = i;
  }

  private coord(v: number, k: number) {
    return Math.min(this.dims[k]! - 1, Math.max(0, Math.floor((v - this.origin[k]!) / this.cell)));
  }

  private cellId(x: number, y: number, z: number) {
    return (this.coord(z, 2) * this.dims[1] + this.coord(y, 1)) * this.dims[0] + this.coord(x, 0);
  }

  /** Index of the nearest point within `maxDist`, or −1. */
  nearest(x: number, y: number, z: number, maxDist: number): number {
    const cx = this.coord(x, 0), cy = this.coord(y, 1), cz = this.coord(z, 2);
    const reach = Math.ceil(maxDist / this.cell);
    let best = -1;
    let bestD = maxDist * maxDist;
    const p = this.points;
    for (let r = 0; r <= reach; r++) {
      // Points in shell r are at least (r − 1) cells away.
      if (r > 1 && ((r - 1) * this.cell) ** 2 > bestD) break;
      for (let k = Math.max(0, cz - r); k <= Math.min(this.dims[2] - 1, cz + r); k++)
        for (let j = Math.max(0, cy - r); j <= Math.min(this.dims[1] - 1, cy + r); j++)
          for (let i = Math.max(0, cx - r); i <= Math.min(this.dims[0] - 1, cx + r); i++) {
            if (Math.max(Math.abs(i - cx), Math.abs(j - cy), Math.abs(k - cz)) !== r) continue;
            const id = (k * this.dims[1] + j) * this.dims[0] + i;
            for (let q = this.start[id]!; q < this.start[id + 1]!; q++) {
              const idx = this.items[q]!;
              const dx = p[idx * 3]! - x, dy = p[idx * 3 + 1]! - y, dz = p[idx * 3 + 2]! - z;
              const dd = dx * dx + dy * dy + dz * dz;
              if (dd < bestD) {
                bestD = dd;
                best = idx;
              }
            }
          }
    }
    return best;
  }
}

/* ---------------- Orientation ---------------- */

export type Axis = 0 | 1 | 2;

export interface Orientation {
  /** File axis of the scan's height: its smallest extent (a dental arch is wide and deep but low). */
  up: Axis;
  /** File axis across the arch (the larger remaining extent) and the one front to back. */
  width: Axis;
  depth: Axis;
  /** +1 / −1 when the teeth clearly face +up / −up (an open intraoral shell); 0 when unclear (e.g. a closed model). */
  facing: -1 | 0 | 1;
  /** +1 / −1: the end of the depth axis where the arch is narrow (the front teeth); 0 when unclear. */
  front: -1 | 0 | 1;
}

/**
 * Guesses how a scan sits, so it opens the right way up without settings: height = smallest extent; teeth direction
 * from the surface's net facing (scanners capture the side they look at, so an open shell faces the teeth side);
 * front = the narrow end of the U (incisors), the wide end holding the two molar sides.
 */
export function orientationOf(m: Pick<ScanMesh, 'positions' | 'index' | 'min' | 'max'>): Orientation {
  const ext = [0, 1, 2].map((k) => m.max[k]! - m.min[k]!);
  const up = (ext[0]! <= ext[1]! && ext[0]! <= ext[2]! ? 0 : ext[1]! <= ext[2]! ? 1 : 2) as Axis;
  const [a, b] = ([0, 1, 2] as Axis[]).filter((k) => k !== up) as [Axis, Axis];
  const width = ext[a]! >= ext[b]! ? a : b;
  const depth = width === a ? b : a;

  const p = m.positions;
  const n = triCount(m);
  const at = (t: number, k: number) => (m.index ? m.index[t * 3 + k]! : t * 3 + k) * 3;
  let signed = 0;
  let total = 0;
  for (let t = 0; t < n; t++) {
    const i0 = at(t, 0), i1 = at(t, 1), i2 = at(t, 2);
    const ux = p[i1]! - p[i0]!, uy = p[i1 + 1]! - p[i0 + 1]!, uz = p[i1 + 2]! - p[i0 + 2]!;
    const vx = p[i2]! - p[i0]!, vy = p[i2 + 1]! - p[i0 + 1]!, vz = p[i2 + 2]! - p[i0 + 2]!;
    const c = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    signed += c[up]!;
    total += Math.hypot(c[0]!, c[1]!, c[2]!);
  }
  const ratio = total > 0 ? signed / total : 0;
  const facing = ratio > 0.12 ? 1 : ratio < -0.12 ? -1 : 0;

  const lo = m.min[depth]! + 0.2 * ext[depth]!;
  const hi = m.max[depth]! - 0.2 * ext[depth]!;
  let loMin = Infinity, loMax = -Infinity, hiMin = Infinity, hiMax = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const d = p[i + depth]!;
    const w = p[i + width]!;
    if (d <= lo) {
      loMin = Math.min(loMin, w);
      loMax = Math.max(loMax, w);
    } else if (d >= hi) {
      hiMin = Math.min(hiMin, w);
      hiMax = Math.max(hiMax, w);
    }
  }
  const loSpread = loMax - loMin;
  const hiSpread = hiMax - hiMin;
  const front = loSpread < hiSpread * 0.8 ? -1 : hiSpread < loSpread * 0.8 ? 1 : 0;
  return { up, width, depth, facing, front };
}

/**
 * Rotation (column-major 4×4) from file axes to display axes: Y up, with the teeth up for a lower jaw and down for an
 * upper jaw; Z towards the front teeth; X across, so +X is the patient's left (for a file that is not mirrored).
 * `turnedOver` turns the scan upside down (180° about X) when the guess was wrong.
 */
export function displayRotation(o: Orientation, upper: boolean, turnedOver = false): number[] {
  let sUp: number = o.facing === 0 ? 1 : o.facing * (upper ? -1 : 1);
  let sFront: number = o.front === 0 ? 1 : o.front;
  if (turnedOver) {
    sUp = -sUp;
    sFront = -sFront;
  }
  const Y = [0, 0, 0];
  Y[o.up] = sUp;
  const Z = [0, 0, 0];
  Z[o.depth] = sFront;
  const X = [Y[1]! * Z[2]! - Y[2]! * Z[1]!, Y[2]! * Z[0]! - Y[0]! * Z[2]!, Y[0]! * Z[1]! - Y[1]! * Z[0]!];
  return [X[0]!, Y[0]!, Z[0]!, 0, X[1]!, Y[1]!, Z[1]!, 0, X[2]!, Y[2]!, Z[2]!, 0, 0, 0, 0, 1];
}

/** Display plane of a cut: across (⟂ left–right), front-to-back (⟂ front–back) or level (a horizontal slice). */
export type CutPlane = 'across' | 'frontal' | 'level';

/**
 * Projects cut segments (file coordinates) to 2D for the profile drawing, as seen by the clinician: an `across` cut
 * from the patient's right (front to the right), a `frontal` cut from the front (patient's left on the right), a
 * `level` slice from above (front at the bottom). Returns h, v pairs (v up), 4 floats per segment.
 */
export function projectProfile(segments: Float32Array, rotation: ArrayLike<number>, plane: CutPlane): Float32Array {
  const out = new Float32Array((segments.length / 3) * 2);
  for (let i = 0, o = 0; i < segments.length; i += 3, o += 2) {
    const [x, y, z] = transformPoint(rotation, segments[i]!, segments[i + 1]!, segments[i + 2]!);
    if (plane === 'across') {
      out[o] = z;
      out[o + 1] = y;
    } else if (plane === 'frontal') {
      out[o] = x;
      out[o + 1] = y;
    } else {
      out[o] = x;
      out[o + 1] = -z;
    }
  }
  return out;
}

/** The file axis a display cut plane is perpendicular to. */
export const cutAxis = (o: Orientation, plane: CutPlane): Axis => (plane === 'across' ? o.width : plane === 'frontal' ? o.depth : o.up);

/* ---------------- Rigid alignment (ICP) ---------------- */

/** Column-major 4×4 identity. */
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function transformPoint(m: ArrayLike<number>, x: number, y: number, z: number): Vec3 {
  return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
}

export function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}

/** Eigenvectors of a symmetric 4×4 matrix (cyclic Jacobi); returns the eigenvector of the largest eigenvalue. */
function largestEigenvector(a: number[][]): number[] {
  const n = 4;
  const v = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  const m = a.map((r) => [...r]);
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += m[p]![q]! ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(m[p]![q]!) < 1e-30) continue;
        const theta = (m[q]![q]! - m[p]![p]!) / (2 * m[p]![q]!);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const mkp = m[k]![p]!, mkq = m[k]![q]!;
          m[k]![p] = c * mkp - s * mkq;
          m[k]![q] = s * mkp + c * mkq;
        }
        for (let k = 0; k < n; k++) {
          const mpk = m[p]![k]!, mqk = m[q]![k]!;
          m[p]![k] = c * mpk - s * mqk;
          m[q]![k] = s * mpk + c * mqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k]![p]!, vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
  }
  let best = 0;
  for (let i = 1; i < n; i++) if (m[i]![i]! > m[best]![best]!) best = i;
  return [v[0]![best]!, v[1]![best]!, v[2]![best]!, v[3]![best]!];
}

/** Best rigid transform (rotation + translation, column-major 4×4) taking points `p` onto `q` (Horn 1987). */
export function rigidFit(p: Float64Array, q: Float64Array): number[] {
  const n = p.length / 3;
  const pc = [0, 0, 0];
  const qc = [0, 0, 0];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) {
      pc[k]! += p[i * 3 + k]! / n;
      qc[k]! += q[i * 3 + k]! / n;
    }
  const s = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s[a]![b]! += (p[i * 3 + a]! - pc[a]!) * (q[i * 3 + b]! - qc[b]!);
  const [[sxx, sxy, sxz], [syx, syy, syz], [szx, szy, szz]] = s as [Vec3, Vec3, Vec3];
  const N = [
    [sxx + syy + szz, syz - szy, szx - sxz, sxy - syx],
    [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
    [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
    [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
  ];
  const [w, x, y, z] = largestEigenvector(N) as [number, number, number, number];
  const r = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
  ] as [Vec3, Vec3, Vec3];
  const t = [0, 1, 2].map((k) => qc[k]! - (r[k]![0] * pc[0]! + r[k]![1] * pc[1]! + r[k]![2] * pc[2]!));
  return [r[0][0], r[1][0], r[2][0], 0, r[0][1], r[1][1], r[2][1], 0, r[0][2], r[1][2], r[2][2], 0, t[0]!, t[1]!, t[2]!, 1];
}

export interface AlignResult {
  /** Column-major 4×4 taking the moving scan onto the fixed one. */
  matrix: number[];
  rmsBefore: number;
  rmsAfter: number;
  /** Share of sample points that found a close partner after alignment. */
  overlap: number;
  iterations: number;
}

/**
 * Trimmed point-to-point ICP: up to 4,000 evenly spread samples of the moving scan are paired with their nearest
 * point on the fixed scan; pairs further than 2.5 × the median distance are ignored; the rigid fit is repeated until
 * it stops improving. Starts from the scans' own frames (a scanner usually exports both in similar positions); if they
 * are far apart, from matching centres.
 */
export function align(moving: Float32Array, fixed: PointGrid, opts: { maxIterations?: number } = {}): AlignResult {
  const maxIterations = opts.maxIterations ?? 50;
  const n = moving.length / 3;
  const step = Math.max(1, Math.floor(n / 4000));
  const sample: number[] = [];
  for (let i = 0; i < n; i += step) sample.push(i);
  const fp = fixed.points;

  const pairs = (m: number[], radius: number) => {
    const p: number[] = [];
    const q: number[] = [];
    const d: number[] = [];
    for (const i of sample) {
      const [x, y, z] = transformPoint(m, moving[i * 3]!, moving[i * 3 + 1]!, moving[i * 3 + 2]!);
      const j = fixed.nearest(x, y, z, radius);
      if (j < 0) continue;
      p.push(x, y, z);
      q.push(fp[j * 3]!, fp[j * 3 + 1]!, fp[j * 3 + 2]!);
      d.push(Math.hypot(x - fp[j * 3]!, y - fp[j * 3 + 1]!, z - fp[j * 3 + 2]!));
    }
    return { p, q, d };
  };
  const rms = (d: number[]) => (d.length ? Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length) : Infinity);

  const centroid = (pts: Float32Array) => {
    const c = [0, 0, 0];
    const k = pts.length / 3;
    for (let i = 0; i < pts.length; i += 3) for (let a = 0; a < 3; a++) c[a]! += pts[i + a]! / k;
    return c;
  };
  const cm = centroid(moving);
  const cf = centroid(fp);
  const centred = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, cf[0]! - cm[0]!, cf[1]! - cm[1]!, cf[2]! - cm[2]!, 1];

  const search = 10;
  const before = pairs(IDENTITY, search);
  const fromCentres = pairs(centred, search);
  let m = before.d.length >= fromCentres.d.length * 0.8 && rms(before.d) <= rms(fromCentres.d) * 1.5 ? [...IDENTITY] : centred;
  const rmsBefore = rms(pairs(IDENTITY, search).d);
  let last = Infinity;
  let iterations = 0;
  for (; iterations < maxIterations; iterations++) {
    const { p, q, d } = pairs(m, iterations < 5 ? search : 3);
    if (d.length < 10) break;
    const sorted = [...d].sort((a, b) => a - b);
    const cut = Math.max(sorted[Math.floor(sorted.length / 2)]! * 2.5, 0.05);
    const keepP: number[] = [];
    const keepQ: number[] = [];
    for (let i = 0; i < d.length; i++)
      if (d[i]! <= cut) {
        keepP.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
        keepQ.push(q[i * 3]!, q[i * 3 + 1]!, q[i * 3 + 2]!);
      }
    if (keepP.length < 30) break;
    m = multiply(rigidFit(Float64Array.from(keepP), Float64Array.from(keepQ)), m);
    const now = rms(d.filter((v) => v <= cut));
    if (Math.abs(last - now) < 1e-5) break;
    last = now;
  }
  const after = pairs(m, 1);
  return { matrix: m, rmsBefore, rmsAfter: rms(after.d), overlap: after.d.length / sample.length, iterations };
}

/* ---------------- Surface change ---------------- */

export interface Deviation {
  /** Signed distance per moving-scan vertex (mm, + = outwards of the fixed surface); NaN where there is no counterpart. */
  values: Float32Array;
  /** Share of compared points beyond ±threshold, outwards and inwards. */
  outward: number;
  inward: number;
  compared: number;
}

/**
 * Signed point-to-plane distance from each vertex of the moving scan (after `matrix`) to the nearest point of the fixed
 * scan, measured along that point's normal: positive where the moving surface lies outside the fixed one (e.g. a gum
 * that is swollen), negative inside (e.g. wear). Points with no fixed point within `reach` mm are left out (NaN).
 */
export function deviation(moving: Float32Array, matrix: ArrayLike<number>, fixed: PointGrid, fixedNormals: Float32Array, reach = 1.5, threshold = 0.2): Deviation {
  const n = moving.length / 3;
  const values = new Float32Array(n);
  const fp = fixed.points;
  let out = 0;
  let inn = 0;
  let compared = 0;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = transformPoint(matrix, moving[i * 3]!, moving[i * 3 + 1]!, moving[i * 3 + 2]!);
    const j = fixed.nearest(x, y, z, reach);
    if (j < 0) {
      values[i] = NaN;
      continue;
    }
    const nx = fixedNormals[j * 3]!, ny = fixedNormals[j * 3 + 1]!, nz = fixedNormals[j * 3 + 2]!;
    const len = Math.hypot(nx, ny, nz) || 1;
    const d = ((x - fp[j * 3]!) * nx + (y - fp[j * 3 + 1]!) * ny + (z - fp[j * 3 + 2]!) * nz) / len;
    values[i] = d;
    compared++;
    if (d > threshold) out++;
    else if (d < -threshold) inn++;
  }
  return { values, outward: compared ? out / compared : 0, inward: compared ? inn / compared : 0, compared };
}

/**
 * Diverging colour for a signed change (linear RGB): blue inwards, neutral grey around zero, orange outwards
 * (a colour-blind-safe pair); values beyond ±range are clamped; NaN (no counterpart) is a darker grey.
 */
export const DEVIATION_STOPS = { inward: '#2f6db5', neutral: '#d8d8d4', outward: '#d9761e', none: '#8a8f94' };
const linear = (hex: string) => new THREE.Color(hex);
const STOP_IN = linear(DEVIATION_STOPS.inward);
const STOP_MID = linear(DEVIATION_STOPS.neutral);
const STOP_OUT = linear(DEVIATION_STOPS.outward);
const STOP_NONE = linear(DEVIATION_STOPS.none);

export function deviationColor(d: number, range: number, target: THREE.Color): THREE.Color {
  if (Number.isNaN(d)) return target.copy(STOP_NONE);
  const t = Math.max(-1, Math.min(1, d / range));
  return target.copy(STOP_MID).lerp(t < 0 ? STOP_IN : STOP_OUT, Math.abs(t));
}
