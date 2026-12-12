import { describe, expect, it } from 'vitest';
import { SURFACE_LETTERS, apices, buildCanals, buildCrown, buildRoots, implantProfile, toothSpec } from '../features/odontogram/anatomy';
import { buildGingiva, signedVolume } from '../features/odontogram/gingiva';
import { arrange } from '../features/odontogram/layout';

const PERMANENT = [11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48];
const PRIMARY = [51, 52, 53, 54, 55, 61, 62, 63, 64, 65, 71, 72, 73, 74, 75, 81, 82, 83, 84, 85];

function centroid(p: Float32Array, idx: Uint32Array, k: number) {
  const out = [0, 0, 0];
  for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) out[a]! += p[idx[k * 3 + v]! * 3 + a]! / 3;
  return out as [number, number, number];
}

describe('procedural anatomy (3D chart)', () => {
  it('has parameters for every FDI tooth and the usual root counts', () => {
    for (const t of [...PERMANENT, ...PRIMARY]) expect(() => toothSpec(t)).not.toThrow();
    for (const bad of [19, 10, 56, 91, 9]) expect(() => toothSpec(bad)).toThrow();
    const roots = (t: number) => toothSpec(t).roots.length;
    expect([roots(16), roots(26), roots(46), roots(36), roots(14), roots(24), roots(15), roots(11), roots(18)]).toEqual([3, 3, 2, 2, 2, 2, 1, 1, 1]);
    expect([roots(55), roots(64), roots(75), roots(84), roots(53)]).toEqual([3, 3, 2, 2, 1]);
    expect(toothSpec(13).kind).toBe('canine');
    expect(toothSpec(54).kind).toBe('molar'); // primary first molar
    expect(toothSpec(54).primary).toBe(true);
    expect(toothSpec(11).width).toBeGreaterThan(toothSpec(41).width); // upper central wider than lower central
  });

  it.each([11, 13, 16, 36, 45, 53, 85])('crown of %i: finite, outward-facing, true to size, every surface labelled where it belongs', (tooth) => {
    const spec = toothSpec(tooth);
    const c = buildCrown(spec);
    expect([...c.positions].every(Number.isFinite)).toBe(true);
    expect(c.triSurface.length).toBe(c.indices.length / 3);
    expect(signedVolume(c.positions, c.indices)).toBeGreaterThan(0);

    let maxX = 0;
    let maxZ = 0;
    let maxY = 0;
    for (let i = 0; i < c.positions.length; i += 3) {
      maxX = Math.max(maxX, Math.abs(c.positions[i]!));
      maxY = Math.max(maxY, c.positions[i + 1]!);
      maxZ = Math.max(maxZ, Math.abs(c.positions[i + 2]!));
    }
    expect(maxX * 2).toBeCloseTo(spec.width, 0);
    expect(maxZ * 2).toBeCloseTo(spec.depth, 0);
    expect(maxY).toBeCloseTo(spec.crownHeight, 1);

    const seen = new Set<string>();
    for (let k = 0; k < c.triSurface.length; k++) {
      const letter = SURFACE_LETTERS[c.triSurface[k]!]!;
      seen.add(letter);
      const [x, y, z] = centroid(c.positions, c.indices, k);
      if (letter === 'M') expect(x).toBeGreaterThan(0);
      if (letter === 'D') expect(x).toBeLessThan(0);
      if (letter === 'B' || letter === 'C') expect(z).toBeGreaterThan(0);
      if (letter === 'L') expect(z).toBeLessThan(0);
      if (letter === 'O') expect(y).toBeGreaterThan(spec.crownHeight * 0.5);
      if (letter === 'C') expect(y).toBeLessThan(spec.crownHeight * 0.45);
    }
    expect([...seen].sort()).toEqual([...SURFACE_LETTERS].sort());
  });

  it('roots point away from the crown, end at the expected length and enclose their canals', () => {
    for (const tooth of [11, 16, 36, 14, 55]) {
      const spec = toothSpec(tooth);
      const crown = buildCrown(spec);
      const roots = buildRoots(spec, crown);
      expect([...roots.positions].every(Number.isFinite)).toBe(true);
      expect(signedVolume(roots.positions, roots.indices)).toBeGreaterThan(0);
      const tips = apices(spec, crown);
      expect(tips).toHaveLength(spec.roots.length);
      for (const [i, tip] of tips.entries()) expect(tip[1]).toBeCloseTo(-spec.rootLength * spec.roots[i]!.len, 5);
      const canals = buildCanals(spec, crown);
      let lowest = 0;
      for (let i = 1; i < canals.positions.length; i += 3) lowest = Math.min(lowest, canals.positions[i]!);
      expect(lowest).toBeGreaterThan(Math.min(...tips.map((t) => t[1])) - 0.5); // the filling stops short of the apex
    }
  });

  it('implant profile is a closed, threaded lathe outline', () => {
    const p = implantProfile();
    expect(p[0]![0]).toBeLessThan(0.05);
    expect(p.at(-1)![0]).toBeLessThan(0.05);
    const radii = p.map(([r]) => r);
    expect(new Set(radii.map((r) => r.toFixed(2))).size).toBeGreaterThan(4); // threads alternate in radius
  });
});

describe('arch layout', () => {
  it('permanent: 32 teeth, mirrored left and right, upper above lower, contacts along the arch', () => {
    const { teeth } = arrange('permanent');
    expect(teeth).toHaveLength(32);
    expect(teeth.every((t) => t.erupted)).toBe(true);
    const at = (n: number) => teeth.find((t) => t.tooth === n)!;
    expect(at(11).x).toBeCloseTo(-at(21).x, 5);
    expect(at(16).x).toBeLessThan(0); // patient's right on the viewer's left
    expect(at(36).x).toBeGreaterThan(0);
    expect(at(11).z).toBeGreaterThan(at(16).z);
    expect(at(11).cejY).toBeGreaterThan(0);
    expect(at(41).cejY).toBeLessThan(0);
    expect(at(14).mesialSign).toBe(1);
    expect(at(24).mesialSign).toBe(-1);
    const gap = Math.hypot(at(11).x - at(12).x, at(11).z - at(12).z);
    expect(gap).toBeCloseTo(((toothSpec(11).width + toothSpec(12).width) / 2) * 0.86, 0);
  });

  it('primary: 20 smaller teeth on a smaller arch', () => {
    const { teeth } = arrange('primary');
    expect(teeth.map((t) => t.tooth).sort()).toEqual([...PRIMARY].sort());
    const adult15 = arrange('permanent').teeth.find((t) => t.tooth === 15)!;
    expect(Math.abs(teeth.find((t) => t.tooth === 55)!.x)).toBeLessThan(Math.abs(adult15.x));
  });

  it('mixed at age 8: incisors and first molars erupted, primary canines and molars in place, successors in the jaw', () => {
    const { teeth } = arrange('mixed', { ageYears: 8 });
    const erupted = teeth.filter((t) => t.erupted).map((t) => t.tooth).sort();
    const buds = teeth.filter((t) => !t.erupted).map((t) => t.tooth).sort();
    expect(erupted).toEqual([11, 12, 16, 21, 22, 26, 31, 32, 36, 41, 42, 46, 53, 54, 55, 63, 64, 65, 73, 74, 75, 83, 84, 85]);
    expect(buds).toEqual([13, 14, 15, 17, 23, 24, 25, 27, 33, 34, 35, 37, 43, 44, 45, 47]);
    const bud = teeth.find((t) => t.tooth === 14)!;
    const host = teeth.find((t) => t.tooth === 54)!;
    expect(bud.s).toBe(host.s);
    expect(bud.cejY).toBeGreaterThan(host.cejY); // upper successor sits above (inside the maxilla)
  });

  it('mixed: the chart overrides the age rule', () => {
    const lost85 = arrange('mixed', { ageYears: 8, absent: new Set([85]) }).teeth;
    expect(lost85.find((t) => t.tooth === 85)).toBeUndefined();
    expect(lost85.find((t) => t.tooth === 45)!.erupted).toBe(false); // too early: a gap with the premolar in the jaw
    const later = arrange('mixed', { ageYears: 10.5, absent: new Set([85]) }).teeth;
    expect(later.find((t) => t.tooth === 45)!.erupted).toBe(true);
    const charted13 = arrange('mixed', { ageYears: 8, present: new Set([13]) }).teeth;
    expect(charted13.find((t) => t.tooth === 13)!.erupted).toBe(true);
    expect(charted13.find((t) => t.tooth === 53)).toBeUndefined();
    const unknownAge = arrange('mixed').teeth;
    expect(unknownAge.filter((t) => t.erupted && t.spec.primary)).toHaveLength(20);
  });

  it('an impacted third molar sits deeper and tilted', () => {
    const t = arrange('permanent', { unerupted: new Set([38]) }).teeth.find((x) => x.tooth === 38)!;
    const normal = arrange('permanent').teeth.find((x) => x.tooth === 38)!;
    expect(t.erupted).toBe(false);
    expect(t.cejY).toBeLessThan(normal.cejY);
    expect(t.tilt).toBeLessThan(0);
  });
});

describe('gingiva', () => {
  it('is a closed, outward-facing sweep whose margin drops where teeth are missing', () => {
    const arr = arrange('permanent');
    const gum = buildGingiva(arr, 'lower', new Set());
    expect([...gum.positions].every(Number.isFinite)).toBe(true);
    expect(gum.colors.length).toBe(gum.positions.length);
    expect(signedVolume(gum.positions, gum.indices)).toBeGreaterThan(0);
    const upperGum = buildGingiva(arr, 'upper', new Set());
    expect(signedVolume(upperGum.positions, upperGum.indices)).toBeGreaterThan(0);

    const top = (g: { positions: Float32Array }) => {
      let m = -Infinity;
      for (let i = 1; i < g.positions.length; i += 3) m = Math.max(m, g.positions[i]!);
      return m;
    };
    const lowerTeeth = arr.teeth.filter((t) => t.arch === 'lower').map((t) => t.tooth);
    const edentulous = buildGingiva(arr, 'lower', new Set(lowerTeeth));
    expect(top(edentulous)).toBeLessThan(top(gum) - 1); // no papillae on a healed ridge
  });
});
