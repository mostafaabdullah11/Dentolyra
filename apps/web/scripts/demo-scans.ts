/**
 * Generates the synthetic demo scans (binary PLY with vertex colours) from the procedural anatomy of the 3D chart:
 * the crowns and gums of an adult arch, as an intra-oral scanner would capture them. No real person's anatomy is used.
 *
 *   npm run demo-scans            → writes ../../src/Clinic.Infrastructure/SeedData/scans/*.ply
 *
 * Files: upper.ply, lower.ply (baseline) and lower-swollen.ply (the same arch with the marginal gum swollen by up to
 * 0.45 mm, matching the gingival inflammation of the seeded November periodontal exam).
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildCrown, type CrownData } from '../src/features/odontogram/anatomy';
import { buildGingiva } from '../src/features/odontogram/gingiva';
import { arrange, type Placement } from '../src/features/odontogram/layout';

interface Mesh {
  positions: number[];
  colors: number[];
  indices: number[];
}

const ENAMEL_CERVICAL = [0.86, 0.8, 0.68];
const ENAMEL_OCCLUSAL = [0.96, 0.94, 0.89];

function addCrown(mesh: Mesh, p: Placement, crown: CrownData) {
  const base = mesh.positions.length / 3;
  const ySign = p.arch === 'upper' ? -1 : 1;
  const c = Math.cos(p.rotationY);
  const s = Math.sin(p.rotationY);
  for (let i = 0; i < crown.positions.length; i += 3) {
    // Tooth frame → mirror (mesial side, upper/lower) → arch rotation → position (as the 3D chart's group chain).
    const x = crown.positions[i]! * p.mesialSign;
    const y = crown.positions[i + 1]! * ySign;
    const z = crown.positions[i + 2]!;
    mesh.positions.push(p.x + x * c + z * s, p.cejY + y, p.z - x * s + z * c);
    const t = crown.shade[i / 3] ?? 1;
    for (let k = 0; k < 3; k++) mesh.colors.push(ENAMEL_CERVICAL[k]! + (ENAMEL_OCCLUSAL[k]! - ENAMEL_CERVICAL[k]!) * t);
  }
  // A mirror with determinant −1 reverses the winding; swap two corners to keep the faces pointing outwards.
  const flip = p.mesialSign * ySign < 0;
  for (let i = 0; i < crown.indices.length; i += 3) {
    const a = crown.indices[i]!;
    const b = crown.indices[i + 1]!;
    const d = crown.indices[i + 2]!;
    if (flip) mesh.indices.push(base + a, base + d, base + b);
    else mesh.indices.push(base + a, base + b, base + d);
  }
}

function addGum(mesh: Mesh, arch: 'upper' | 'lower', swell: number) {
  const arr = arrange('permanent');
  const gum = buildGingiva(arr, arch, new Set());
  const base = mesh.positions.length / 3;
  const pos = Array.from(gum.positions);
  if (swell > 0) {
    // Vertex normals, then push the marginal 3 mm outwards (more at the margin, none below it).
    const n = new Float64Array(pos.length);
    for (let i = 0; i < gum.indices.length; i += 3) {
      const [a, b, d] = [gum.indices[i]! * 3, gum.indices[i + 1]! * 3, gum.indices[i + 2]! * 3];
      const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!;
      const vx = pos[d]! - pos[a]!, vy = pos[d + 1]! - pos[a + 1]!, vz = pos[d + 2]! - pos[a + 2]!;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, d]) {
        n[v] += nx;
        n[v + 1] += ny;
        n[v + 2] += nz;
      }
    }
    const dir = arch === 'upper' ? -1 : 1;
    let edge = -Infinity;
    for (let i = 1; i < pos.length; i += 3) edge = Math.max(edge, pos[i]! * dir);
    for (let i = 0; i < pos.length; i += 3) {
      const h = edge - pos[i + 1]! * dir; // depth below the gum's highest point
      const w = Math.max(0, Math.min(1, 1 - h / 3));
      const len = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!) || 1;
      for (let k = 0; k < 3; k++) pos[i + k] = pos[i + k]! + (n[i + k]! / len) * swell * w;
    }
  }
  mesh.positions.push(...pos);
  mesh.colors.push(...Array.from(gum.colors));
  for (const i of gum.indices) mesh.indices.push(base + i);
}

function arch(which: 'upper' | 'lower', swell = 0): Mesh {
  const mesh: Mesh = { positions: [], colors: [], indices: [] };
  const arr = arrange('permanent');
  const crowns = new Map<number, CrownData>();
  for (const p of arr.teeth.filter((t) => t.arch === which && t.erupted)) {
    const crown = crowns.get(p.tooth % 10) ?? buildCrown(p.spec);
    crowns.set(p.tooth % 10, crown);
    addCrown(mesh, p, crown);
  }
  addGum(mesh, which, swell);
  return mesh;
}

function ply(mesh: Mesh, comment: string): Buffer {
  const nv = mesh.positions.length / 3;
  const nf = mesh.indices.length / 3;
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    `comment ${comment}`,
    'comment Synthetic demonstration scan generated from the Dental Clinic procedural model; not a real person.',
    `element vertex ${nv}`,
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    `element face ${nf}`,
    'property list uchar int vertex_indices',
    'end_header',
    '',
  ].join('\n');
  const head = Buffer.from(header, 'ascii');
  const body = Buffer.alloc(nv * 15 + nf * 13);
  let o = 0;
  for (let i = 0; i < nv; i++) {
    body.writeFloatLE(mesh.positions[i * 3]!, o);
    body.writeFloatLE(mesh.positions[i * 3 + 1]!, o + 4);
    body.writeFloatLE(mesh.positions[i * 3 + 2]!, o + 8);
    for (let k = 0; k < 3; k++) body.writeUInt8(Math.round(Math.max(0, Math.min(1, mesh.colors[i * 3 + k]!)) * 255), o + 12 + k);
    o += 15;
  }
  for (let f = 0; f < nf; f++) {
    body.writeUInt8(3, o);
    body.writeInt32LE(mesh.indices[f * 3]!, o + 1);
    body.writeInt32LE(mesh.indices[f * 3 + 1]!, o + 5);
    body.writeInt32LE(mesh.indices[f * 3 + 2]!, o + 9);
    o += 13;
  }
  return Buffer.concat([head, body]);
}

const out = path.resolve(process.argv[2] ?? path.join(process.cwd(), '../../src/Clinic.Infrastructure/SeedData/scans'));
fs.mkdirSync(out, { recursive: true });
const files: [string, Mesh, string][] = [
  ['upper.ply', arch('upper'), 'Upper jaw'],
  ['lower.ply', arch('lower'), 'Lower jaw'],
  ['lower-swollen.ply', arch('lower', 0.45), 'Lower jaw, marginal gum swollen by up to 0.45 mm'],
];
for (const [name, mesh, comment] of files) {
  const buf = ply(mesh, comment);
  fs.writeFileSync(path.join(out, name), buf);
  console.log(`${name}: ${mesh.indices.length / 3} triangles, ${mesh.positions.length / 3} vertices, ${(buf.length / 1024).toFixed(0)} KB`);
}
