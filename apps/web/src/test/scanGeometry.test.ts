import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  align,
  colorAt,
  cutAxis,
  deviation,
  deviationColor,
  DEVIATION_STOPS,
  displayRotation,
  IDENTITY,
  multiply,
  orientationOf,
  parseScan,
  PointGrid,
  projectProfile,
  rigidFit,
  sectionOutline,
  transformPoint,
  weld,
} from '../features/scans/scanGeometry';

const enc = new TextEncoder();
/** jsdom's TextEncoder returns a buffer from another realm (fails PLYLoader's `instanceof ArrayBuffer`): copy it. */
const buf = (s: string) => {
  const bytes = enc.encode(s);
  const out = new ArrayBuffer(bytes.length);
  new Uint8Array(out).set(bytes);
  return out;
};

/** Unit cube [0,1]³ as 12 triangles, outward-facing. */
const CUBE_V = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];
const CUBE_F = [
  [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
  [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
  [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3],
];

function binaryStl(tris: number[][][]) {
  const b = new ArrayBuffer(84 + tris.length * 50);
  const v = new DataView(b);
  v.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    const o = 84 + i * 50 + 12;
    t.forEach((p, k) => p.forEach((c, a) => v.setFloat32(o + k * 12 + a * 4, c, true)));
  });
  return b;
}

/** A gently curved, asymmetric surface (an arch-like height field), sampled on a grid. */
function surface(nx = 60, ny = 40, size = 30) {
  const pts: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = (i / (nx - 1)) * size;
      const y = (j / (ny - 1)) * size * 0.66;
      pts.push(x, y, 3 * Math.sin(x / 6) + 2 * Math.cos(y / 5) + 0.02 * x * y);
    }
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      idx.push(a, a + 1, a + nx, a + 1, a + nx + 1, a + nx);
    }
  return { positions: Float32Array.from(pts), index: Uint32Array.from(idx) };
}

function rotation(ax: number, ay: number, az: number, t: [number, number, number]) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax, ay, az));
  m.setPosition(...t);
  return m.toArray();
}

const apply = (m: number[], pts: Float32Array) => {
  const out = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) out.set(transformPoint(m, pts[i]!, pts[i + 1]!, pts[i + 2]!), i);
  return out;
};

describe('parseScan', () => {
  it('reads a binary STL with its bounds, sharing the repeated corners', () => {
    const m = parseScan(binaryStl(CUBE_F.map((f) => f.map((i) => CUBE_V[i]!))), 'stl');
    expect(m.triangles).toBe(12);
    expect(m.positions.length).toBe(8 * 3); // 36 corners in the file, 8 distinct
    expect(m.index!.length).toBe(36);
    expect(m.colors).toBeNull();
    expect(m.min).toEqual([0, 0, 0]);
    expect(m.max).toEqual([1, 1, 1]);
    expect(m.normals.length).toBe(m.positions.length);
  });

  it('reads an ASCII STL', () => {
    const facets = CUBE_F.map(
      (f) => `facet normal 0 0 0\n outer loop\n${f.map((i) => `  vertex ${CUBE_V[i]!.join(' ')}`).join('\n')}\n endloop\nendfacet`,
    ).join('\n');
    const m = parseScan(buf(`solid cube\n${facets}\nendsolid cube\n`), 'stl');
    expect(m.triangles).toBe(12);
    expect(m.max).toEqual([1, 1, 1]);
  });

  it('reads a coloured PLY, splitting quads into triangles', () => {
    const ply = [
      'ply',
      'format ascii 1.0',
      'element vertex 4',
      'property float x',
      'property float y',
      'property float z',
      'property uchar red',
      'property uchar green',
      'property uchar blue',
      'element face 1',
      'property list uchar int vertex_indices',
      'end_header',
      '0 0 0 255 0 0',
      '2 0 0 0 255 0',
      '2 3 0 0 0 255',
      '0 3 0 255 255 255',
      '4 0 1 2 3',
      '',
    ].join('\n');
    const m = parseScan(buf(ply), 'ply');
    expect(m.triangles).toBe(2);
    expect(m.index).not.toBeNull();
    expect(m.colors).not.toBeNull();
    expect(colorAt(m.colors!, 0)).toBeCloseTo(1); // red vertex
    expect(colorAt(m.colors!, 1)).toBeCloseTo(0);
    expect(colorAt(m.colors!, 3)).toBeCloseTo(0); // green vertex
    expect(colorAt(m.colors!, 4)).toBeCloseTo(1);
    expect(m.max).toEqual([2, 3, 0]);
  });

  it('reads an OBJ with several objects as one mesh', () => {
    const obj = `o a\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\no b\nv 0 0 5\nv 1 0 5\nv 0 1 5\nv 1 1 5\nf 4 5 6 7\n`;
    const m = parseScan(buf(obj), 'obj');
    expect(m.triangles).toBe(3);
    expect(m.positions.length).toBe(7 * 3);
    expect(m.max[2]).toBe(5);
  });

  it('refuses a file with no triangles', () => {
    expect(() => parseScan(buf('o empty\nv 0 0 0\n'), 'obj')).toThrow(/no triangles/);
  });
});

describe('weld', () => {
  it('shares identical corners and keeps every triangle', () => {
    const soup = Float32Array.from(CUBE_F.flatMap((f) => f.flatMap((i) => CUBE_V[i]!)));
    const w = weld(soup);
    expect(w.positions.length).toBe(24);
    for (let i = 0; i < 36; i++) for (let k = 0; k < 3; k++) expect(w.positions[w.index[i]! * 3 + k]).toBe(soup[i * 3 + k]);
  });

  it('treats −0 and +0 as the same corner', () => {
    const w = weld(Float32Array.from([0, 1, 2, -0, 1, 2, 3, 3, 3]));
    expect(w.positions.length).toBe(6);
    expect(w.index[0]).toBe(w.index[1]);
  });
});

describe('sectionOutline', () => {
  const cube = { positions: Float32Array.from(CUBE_V.flat()), index: Uint32Array.from(CUBE_F.flat()) };

  it('cuts a cube into a square of perimeter 4 on the plane', () => {
    const seg = sectionOutline(cube, 2, 0.4);
    let length = 0;
    for (let i = 0; i < seg.length; i += 6) {
      expect(seg[i + 2]).toBeCloseTo(0.4);
      expect(seg[i + 5]).toBeCloseTo(0.4);
      length += Math.hypot(seg[i + 3]! - seg[i]!, seg[i + 4]! - seg[i + 1]!);
    }
    expect(length).toBeCloseTo(4, 5);
  });

  it('is empty beside the surface and follows a transform', () => {
    expect(sectionOutline(cube, 0, 2).length).toBe(0);
    const moved = rotation(0, 0, 0, [5, 0, 0]);
    expect(sectionOutline(cube, 0, 0.5).length).toBeGreaterThan(0);
    expect(sectionOutline(cube, 0, 0.5, moved).length).toBe(0);
    expect(sectionOutline(cube, 0, 5.5, moved).length).toBeGreaterThan(0);
  });
});

describe('PointGrid', () => {
  it('finds the same nearest point as a brute-force search', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 20;
    const pts = Float32Array.from({ length: 3000 }, rnd);
    const grid = new PointGrid(pts);
    for (let q = 0; q < 200; q++) {
      const x = rnd(), y = rnd(), z = rnd();
      let best = -1, bestD = 9; // within 3 units
      for (let i = 0; i < pts.length / 3; i++) {
        const d = (pts[i * 3]! - x) ** 2 + (pts[i * 3 + 1]! - y) ** 2 + (pts[i * 3 + 2]! - z) ** 2;
        if (d < bestD) [best, bestD] = [i, d];
      }
      expect(grid.nearest(x, y, z, 3)).toBe(best);
    }
  });

  it('returns −1 when nothing is within reach', () => {
    const grid = new PointGrid(Float32Array.from([0, 0, 0, 1, 1, 1]));
    expect(grid.nearest(10, 10, 10, 2)).toBe(-1);
  });
});

describe('rigid alignment', () => {
  it('rigidFit recovers an exact rotation and translation', () => {
    const { positions } = surface(12, 8);
    const truth = rotation(0.3, -0.2, 0.5, [4, -2, 7]);
    const fit = rigidFit(Float64Array.from(positions), Float64Array.from(apply(truth, positions)));
    fit.forEach((v, i) => expect(v).toBeCloseTo(truth[i]!, 5));
  });

  it('multiply composes transforms in order', () => {
    const a = rotation(0, 0, Math.PI / 2, [0, 0, 0]);
    const b = rotation(0, 0, 0, [1, 0, 0]);
    // a·b: translate then rotate → (1,0,0) → (0,1,0)
    const p = transformPoint(multiply(a, b), 0, 0, 0);
    expect(p[0]).toBeCloseTo(0);
    expect(p[1]).toBeCloseTo(1);
    expect(multiply(IDENTITY, a)).toEqual(a.map((v) => v + 0));
  });

  it('ICP brings a moved copy of a scan back onto the original', () => {
    const { positions } = surface();
    const moved = apply(rotation(0.06, -0.04, 0.08, [0.9, -0.6, 0.5]), positions);
    const r = align(moved, new PointGrid(positions));
    expect(r.rmsBefore).toBeGreaterThan(0.5);
    expect(r.rmsAfter).toBeLessThan(0.1);
    expect(r.overlap).toBeGreaterThan(0.95);
    // The recovered transform undoes the movement: moved points land on the originals.
    const back = apply(r.matrix, moved);
    let worst = 0;
    for (let i = 0; i < back.length; i++) worst = Math.max(worst, Math.abs(back[i]! - positions[i]!));
    expect(worst).toBeLessThan(0.15);
  });

  it('starts from matching centres when the scans were exported far apart', () => {
    const { positions } = surface();
    const moved = apply(rotation(0, 0, 0.03, [40, 25, -30]), positions);
    const r = align(moved, new PointGrid(positions));
    expect(r.rmsAfter).toBeLessThan(0.1);
  });
});

describe('surface change', () => {
  it('measures a uniform outward shift with its sign and share', () => {
    const plane = surface(30, 30);
    const flat = new Float32Array(plane.positions);
    for (let i = 2; i < flat.length; i += 3) flat[i] = 0;
    const normals = new Float32Array(flat.length);
    for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
    const raised = new Float32Array(flat);
    for (let i = 2; i < raised.length; i += 3) raised[i] = 0.3;
    const grid = new PointGrid(flat);
    const up = deviation(raised, IDENTITY, grid, normals);
    expect(up.compared).toBe(raised.length / 3);
    expect(up.values[0]).toBeCloseTo(0.3, 5);
    expect(up.outward).toBe(1);
    expect(up.inward).toBe(0);

    const lowered = new Float32Array(flat);
    for (let i = 2; i < lowered.length; i += 3) lowered[i] = -0.1;
    const down = deviation(lowered, IDENTITY, grid, normals);
    expect(down.values[5]).toBeCloseTo(-0.1, 5);
    expect(down.inward).toBe(0); // within the ±0.2 mm band
    expect(down.outward).toBe(0);
  });

  it('leaves points with no counterpart out', () => {
    const grid = new PointGrid(Float32Array.from([0, 0, 0]));
    const d = deviation(Float32Array.from([0, 0, 0.1, 9, 9, 9]), IDENTITY, grid, Float32Array.from([0, 0, 1]));
    expect(d.values[0]).toBeCloseTo(0.1);
    expect(Number.isNaN(d.values[1])).toBe(true);
    expect(d.compared).toBe(1);
  });

  it('colours change on a diverging scale with a grey middle', () => {
    const c = new THREE.Color();
    expect(deviationColor(0, 0.5, c).getHexString()).toBe(new THREE.Color(DEVIATION_STOPS.neutral).getHexString());
    expect(deviationColor(2, 0.5, c).getHexString()).toBe(new THREE.Color(DEVIATION_STOPS.outward).getHexString());
    expect(deviationColor(-0.5, 0.5, c).getHexString()).toBe(new THREE.Color(DEVIATION_STOPS.inward).getHexString());
    expect(deviationColor(NaN, 0.5, c).getHexString()).toBe(new THREE.Color(DEVIATION_STOPS.none).getHexString());
  });
});

describe('orientation', () => {
  /**
   * A horseshoe ribbon like an arch scan: wide (x), shorter front to back (z, front teeth at +z), low (y), with bumps
   * for teeth and its surface facing +y (as a scanner captures the side it looks at).
   */
  function arch(map: (p: [number, number, number]) => [number, number, number] = (p) => p) {
    const pos: number[] = [];
    const idx: number[] = [];
    const steps = 80;
    for (let i = 0; i <= steps; i++) {
      const t = -1.4 + (2.8 * i) / steps;
      for (const r of [0, 1]) {
        const rad = r ? 1 : 0.7;
        pos.push(...map([25 * rad * Math.sin(t), 2 + 3 * Math.abs(Math.sin(i * 0.9)), 20 * rad * Math.cos(t)]));
      }
    }
    for (let i = 0; i < steps; i++) {
      const a = i * 2;
      // Wound so the normals face +y: (inner_i, inner_i+1, outer_i) …
      idx.push(a, a + 3, a + 2, a, a + 1, a + 3);
    }
    const positions = Float32Array.from(pos);
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, positions[i + k]!);
        max[k] = Math.max(max[k]!, positions[i + k]!);
      }
    return { positions, index: Uint32Array.from(idx), min, max };
  }
  const facingOf = (m: ReturnType<typeof arch>) => {
    let s = 0;
    for (let t = 0; t < m.index.length; t += 3) {
      const [a, b, c] = [m.index[t]!, m.index[t + 1]!, m.index[t + 2]!].map((i) => new THREE.Vector3().fromArray(m.positions, i * 3));
      s += new THREE.Vector3().crossVectors(b!.clone().sub(a!), c!.clone().sub(a!)).y;
    }
    return s;
  };

  it('finds height, width, the teeth side and the front of an arch', () => {
    const m = arch();
    expect(facingOf(m)).toBeGreaterThan(0); // the fixture really faces +y
    expect(orientationOf(m)).toEqual({ up: 1, width: 0, depth: 2, facing: 1, front: 1 });
    // Lower jaw: already teeth up, front towards the viewer → no turn.
    displayRotation(orientationOf(m), false).forEach((v, i) => expect(v).toBeCloseTo(IDENTITY[i]!));
  });

  it('turns an upper jaw teeth-down and a Z-up export the right way, always as a proper rotation', () => {
    const m = arch();
    const up = new THREE.Matrix4().fromArray(displayRotation(orientationOf(m), true));
    expect(up.determinant()).toBeCloseTo(1);
    expect(new THREE.Vector3(0, 1, 0).applyMatrix4(up).y).toBeCloseTo(-1); // teeth (file +y) now point down
    expect(new THREE.Vector3(0, 0, 1).applyMatrix4(up).z).toBeCloseTo(1); // front stays towards the viewer

    // The same arch exported Z-up with the front at −x … the teeth come out on +Y, the front on +Z.
    const zUp = arch(([x, y, z]) => [-z, -x, y]); // a proper rotation (a mirror image would flip the facing)
    const o = orientationOf(zUp);
    expect(o.up).toBe(2);
    const r = new THREE.Matrix4().fromArray(displayRotation(o, false));
    expect(r.determinant()).toBeCloseTo(1);
    expect(new THREE.Vector3(0, 0, 1).applyMatrix4(r).y).toBeCloseTo(1);
    expect(new THREE.Vector3(-1, 0, 0).applyMatrix4(r).z).toBeCloseTo(1);
    // Turned over: upside down, still a rotation.
    const t = new THREE.Matrix4().fromArray(displayRotation(o, false, true));
    expect(t.determinant()).toBeCloseTo(1);
    expect(new THREE.Vector3(0, 0, 1).applyMatrix4(t).y).toBeCloseTo(-1);
  });

  it('leaves the teeth side open for a closed model', () => {
    const cube = { positions: Float32Array.from(CUBE_V.flat()), index: Uint32Array.from(CUBE_F.flat()), min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] };
    expect(orientationOf(cube).facing).toBe(0);
  });

  it('projects cut outlines to the clinician’s view of each plane', () => {
    const seg = Float32Array.from([1, 2, 3, 4, 5, 6]);
    expect(Array.from(projectProfile(seg, IDENTITY, 'across'))).toEqual([3, 2, 6, 5]);
    expect(Array.from(projectProfile(seg, IDENTITY, 'frontal'))).toEqual([1, 2, 4, 5]);
    expect(Array.from(projectProfile(seg, IDENTITY, 'level'))).toEqual([1, -3, 4, -6]);
    expect(cutAxis({ up: 2, width: 0, depth: 1, facing: 1, front: 1 }, 'level')).toBe(2);
  });
});
