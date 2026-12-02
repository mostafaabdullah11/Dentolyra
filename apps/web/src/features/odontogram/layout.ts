/**
 * Adult FDI (ISO 3950) odontogram layout, shared by the 3D model and tests.
 * Coordinate frame (viewer facing the patient): +x = viewer's right = PATIENT'S LEFT,
 * +y = up (maxilla), -z = towards the back of the mouth. Units ≈ millimetres.
 */

export type ToothType = 'central' | 'lateral' | 'canine' | 'premolar1' | 'premolar2' | 'molar1' | 'molar2' | 'molar3';

export interface ToothPlacement {
  tooth: number;
  quadrant: 1 | 2 | 3 | 4;
  position: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  type: ToothType;
  arch: 'upper' | 'lower';
  /** Patient side. */
  side: 'right' | 'left';
  x: number;
  y: number;
  z: number;
  /** Rotation around Y so the tooth faces outward along the arch. */
  rotationY: number;
  /** Mesiodistal crown width. */
  width: number;
  /** Number of roots modelled (simplified anatomy). */
  roots: number;
}

const TYPES: ToothType[] = ['central', 'lateral', 'canine', 'premolar1', 'premolar2', 'molar1', 'molar2', 'molar3'];
/** Approximate mesiodistal crown widths (mm), upper / lower. */
const WIDTH = {
  upper: [8.6, 6.6, 7.6, 7.0, 6.6, 10.2, 9.2, 8.6],
  lower: [5.3, 5.9, 6.9, 7.0, 7.1, 11.2, 10.4, 9.8],
};
/** Ellipse semi-axes of each arch (lower arch slightly narrower). */
const ARCH = { upper: { a: 27, b: 36 }, lower: { a: 24.5, b: 33 } };
const MAX_ANGLE = 1.78; // radians from midline to the back of the arch

export function placeTooth(tooth: number): ToothPlacement {
  const quadrant = Math.floor(tooth / 10) as 1 | 2 | 3 | 4;
  const position = (tooth % 10) as ToothPlacement['position'];
  if (quadrant < 1 || quadrant > 4 || position < 1 || position > 8) throw new Error(`Not an adult FDI tooth: ${tooth}`);
  const arch: 'upper' | 'lower' = quadrant <= 2 ? 'upper' : 'lower';
  const side: 'right' | 'left' = quadrant === 1 || quadrant === 4 ? 'right' : 'left';
  const widths = WIDTH[arch];
  const total = widths.reduce((s, w) => s + w, 0);
  const before = widths.slice(0, position - 1).reduce((s, w) => s + w, 0);
  const t = (before + widths[position - 1]! / 2) / total;
  const angle = t * MAX_ANGLE;
  const { a, b } = ARCH[arch];
  // Patient's right is on the viewer's left (negative x).
  const sign = side === 'right' ? -1 : 1;
  const x = sign * a * Math.sin(angle);
  const z = -b * (1 - Math.cos(angle));
  const y = arch === 'upper' ? 7.5 : -7.5;
  const type = TYPES[position - 1]!;
  const roots = type.startsWith('molar') ? (arch === 'upper' ? 3 : 2) : type === 'premolar1' && arch === 'upper' ? 2 : 1;
  return { tooth, quadrant, position, type, arch, side, x, y, z, rotationY: sign * angle, width: widths[position - 1]!, roots };
}

export const ADULT_TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

export const LAYOUT: ToothPlacement[] = ADULT_TEETH.map(placeTooth);
