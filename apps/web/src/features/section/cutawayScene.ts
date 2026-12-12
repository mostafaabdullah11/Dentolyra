/**
 * 3D cut-away of one tooth in its bone and gum (Phase 3d). Framework-free three.js; the React wrapper passes state in.
 *
 * The tooth (procedural crown and roots of `odontogram/anatomy.ts`), a bone block and the gum are clipped by one plane;
 * the cut face is closed by caps triangulated from the very polygons of the 2D section (`computeSection`), so the 3D
 * view and the labelled diagram always show the same thing. The gum margin around the tooth follows the recorded
 * periodontal readings (smoothly interpolated between the six sites). Renders on demand.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildCrown, buildRoots, implantProfile, profile, toothSpec, type CrownData, type ToothSpec } from '../odontogram/anatomy';
import { LAYER_COLOR, PLANNED_INK, layerFill } from './sectionColors';
import { boneBlock, GUM_THICKNESS, levelsAt, type Section, type SectionState } from './sectionGeometry';

export interface CutawayStats {
  /** Time to rebuild the caps from the section (ms). */
  capMs: number;
  /** Time to build the tooth, bone and gum meshes (ms). */
  buildMs: number;
  firstFrameMs: number;
  triangles: number;
  fps: number;
  gpu: string;
}

export interface CutawayCallbacks {
  onError: (message: string) => void;
  onStats: (stats: CutawayStats) => void;
}

const color = (hex: string) => new THREE.Color(hex);
const RING = 48;

function geometry(positions: Float32Array | number[], indices: Uint32Array | number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions instanceof Float32Array ? positions : new Float32Array(positions), 3));
  g.setIndex(new THREE.BufferAttribute(indices instanceof Uint32Array ? indices : new Uint32Array(indices), 1));
  g.computeVertexNormals();
  return g;
}

/** Loft of closed rings (each ring RING points); `capBottom` closes the first ring with a fan. */
function loftRings(rings: [number, number, number][][], capBottom: boolean) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const r of rings) for (const p of r) pos.push(...p);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < RING; j++) {
      const j2 = (j + 1) % RING;
      const a = i * RING + j;
      const b = i * RING + j2;
      const c = (i + 1) * RING + j2;
      const d = (i + 1) * RING + j;
      idx.push(a, c, b, a, d, c);
    }
  }
  if (capBottom) {
    const centre = pos.length / 3;
    const first = rings[0]!;
    pos.push(first.reduce((s, p) => s + p[0], 0) / RING, first[0]![1], first.reduce((s, p) => s + p[2], 0) / RING);
    for (let j = 0; j < RING; j++) idx.push(centre, j, (j + 1) % RING);
  }
  return geometry(pos, idx);
}

const superellipse = (theta: number, n: number): [number, number] => {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [Math.sign(c) * Math.abs(c) ** (2 / n), Math.sign(s) * Math.abs(s) ** (2 / n)];
};

/** Half-axes of the tooth surface at height y (crown above the CEJ, root collar below). */
function toothAxes(spec: ToothSpec, crown: CrownData, y: number): [number, number] {
  if (y <= 0) return [crown.cervical.a * 0.93, crown.cervical.b * 0.93];
  const u = Math.min(1, y / crown.sideHeight);
  const { shape } = spec;
  return [(spec.width / 2) * profile(u, shape.cw0, shape.uc, shape.rimW), (spec.depth / 2) * profile(u, shape.cd0, shape.ud, shape.rimD)];
}

export class Cutaway {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 1, 600);
  private controls: OrbitControls;
  private model = new THREE.Group();
  private solids = new THREE.Group();
  private ghosts = new THREE.Group();
  private caps = new THREE.Group();
  private clip = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  private ghostClip = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  private resizeObserver: ResizeObserver;
  private modelKey = '';
  private viewKey = '';
  private disposed = false;
  private renders = 0;
  private fpsFrames = 0;
  private fpsSince = 0;
  private interacting = false;
  /** The first frame with a model in it is timed (it includes compiling the shaders). */
  private timeNext = false;
  stats: CutawayStats = { capMs: 0, buildMs: 0, firstFrameMs: 0, triangles: 0, fps: 0, gpu: '' };

  constructor(
    private host: HTMLElement,
    private cb: CutawayCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    host.appendChild(this.renderer.domElement);
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      this.stats.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    } catch {
      this.stats.gpu = 'unknown';
    }
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8e2e6, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(40, 60, 50);
    this.scene.add(key);
    const head = new THREE.DirectionalLight(0xffffff, 0.8);
    head.position.set(0, 0.2, 1);
    this.camera.add(head);
    head.target.position.set(0, 0, -1);
    this.camera.add(head.target);
    this.scene.add(this.camera);
    this.model.add(this.solids, this.ghosts, this.caps);
    this.scene.add(this.model);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.minDistance = 25;
    this.controls.maxDistance = 160;
    this.controls.addEventListener('change', () => this.render());
    this.controls.addEventListener('start', () => {
      this.interacting = true;
      this.fpsFrames = 0;
      this.fpsSince = performance.now();
    });
    this.controls.addEventListener('end', () => {
      this.interacting = false;
      this.report();
    });
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  /** Shows a section: rebuilds meshes only when the tooth or its state changed; caps on every call. */
  update(section: Section, state: SectionState, ghost: boolean) {
    const key = `${section.tooth}|${JSON.stringify(state)}`;
    if (key !== this.modelKey) {
      const t0 = performance.now();
      this.buildModel(section.tooth, state);
      this.stats.buildMs = Math.round((performance.now() - t0) * 10) / 10;
      if (!this.modelKey) this.timeNext = true;
      this.modelKey = key;
    }
    const t1 = performance.now();
    this.setPlane(section);
    this.buildCaps(section);
    this.stats.capMs = Math.round((performance.now() - t1) * 10) / 10;
    this.ghosts.visible = ghost;
    const view = `${section.tooth}|${section.axis}`;
    if (view !== this.viewKey) {
      this.frame(section);
      this.viewKey = view;
    }
    this.render();
  }

  /** Turns the camera around the cut (keyboard). */
  orbit(dAzimuth: number, dPolar: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const s = new THREE.Spherical().setFromVector3(offset);
    s.theta += dAzimuth;
    s.phi = Math.min(Math.PI - 0.15, Math.max(0.15, s.phi + dPolar));
    offset.setFromSpherical(s);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
    this.render();
  }

  zoom(factor: number) {
    const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(factor);
    const len = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, offset.length()));
    offset.setLength(len);
    this.camera.position.copy(this.controls.target).add(offset);
    this.render();
  }

  resetView() {
    this.viewKey = '';
    this.render();
  }

  dispose() {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.clearGroup(this.solids);
    this.clearGroup(this.ghosts);
    this.clearGroup(this.caps);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /* ---------------- building ---------------- */

  private clearGroup(g: THREE.Group) {
    for (const child of [...g.children]) {
      g.remove(child);
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
    }
  }

  private solid(geo: THREE.BufferGeometry, hex: string, opts: Partial<THREE.MeshStandardMaterialParameters> = {}, y = 0) {
    const mat = new THREE.MeshStandardMaterial({ color: color(hex), roughness: 0.55, metalness: 0, clippingPlanes: [this.clip], side: THREE.DoubleSide, ...opts });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = y;
    this.solids.add(mesh);
    const ghostMat = new THREE.MeshStandardMaterial({ color: color(hex), roughness: 0.6, transparent: true, opacity: 0.13, depthWrite: false, clippingPlanes: [this.ghostClip] });
    const ghost = new THREE.Mesh(geo, ghostMat);
    ghost.position.y = y;
    ghost.scale.copy(mesh.scale);
    this.ghosts.add(ghost);
    return { mesh, ghost };
  }

  private buildModel(toothNo: number, state: SectionState) {
    this.clearGroup(this.solids);
    this.clearGroup(this.ghosts);
    const spec = toothSpec(toothNo);
    const crown = buildCrown(spec);
    const roots = buildRoots(spec, crown);
    this.model.scale.y = spec.upper ? -1 : 1;
    const dy = state.tooth === 'unerupted' ? -(spec.crownHeight + 3) : 0;
    const natural = state.tooth === 'natural' || state.tooth === 'unerupted';
    const crownGeo = geometry(crown.positions, crown.indices);
    const rootGeo = geometry(roots.positions, roots.indices);

    if (natural) {
      const prepared = state.prepared || !!(state.crown && !state.crown.planned);
      const c = this.solid(crownGeo, LAYER_COLOR.enamel, { roughness: 0.35 }, dy);
      if (prepared) {
        c.mesh.scale.set(0.8, 0.8, 0.8);
        c.ghost.scale.set(0.8, 0.8, 0.8);
        (c.mesh.material as THREE.MeshStandardMaterial).color = color(LAYER_COLOR.dentin);
      }
      this.solid(rootGeo, LAYER_COLOR.dentin, { roughness: 0.6 }, dy);
      if (state.crown && !(state.crown.planned && state.prepared)) {
        const shell = crownGeo.clone();
        const p = shell.getAttribute('position') as THREE.BufferAttribute;
        const n = shell.getAttribute('normal') as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const d = p.getY(i) < -0.05 ? 0 : 0.25;
          p.setXYZ(i, p.getX(i) + n.getX(i) * d, p.getY(i) + n.getY(i) * d, p.getZ(i) + n.getZ(i) * d);
        }
        shell.computeVertexNormals();
        const planned = !!state.crown.planned;
        this.solid(shell, planned ? PLANNED_INK : layerFill({ kind: 'crown', material: state.crown.material ?? null }), planned ? { transparent: true, opacity: 0.35, depthWrite: false } : { roughness: 0.25, metalness: state.crown.material === 'Full metal' ? 0.7 : 0 }, dy);
      }
    }
    if (state.tooth === 'socket') this.solid(rootGeo, LAYER_COLOR.socket, { roughness: 0.8 });
    if (state.tooth === 'implant' && state.implant) {
      const r = Math.min(2.0, crown.cervical.a * 0.55);
      const lathe = new THREE.LatheGeometry(implantProfile(11, r).map(([x, y]) => new THREE.Vector2(x, y)), 32);
      this.solid(lathe, state.implant.planned ? PLANNED_INK : LAYER_COLOR.implant, { metalness: 0.6, roughness: 0.35, ...(state.implant.planned ? { transparent: true, opacity: 0.5 } : {}) }, -2.2);
      if (state.implant.stage === 'restored') this.solid(crownGeo, layerFill({ kind: 'crown', material: state.crown?.material ?? 'Zirconia' }), { roughness: 0.25 });
    }
    if (state.tooth === 'pontic') this.solid(crownGeo, layerFill({ kind: 'crown', material: state.crown?.material ?? 'Zirconia' }), { roughness: 0.25 });

    // Bone block and gum, with levels from the readings (smooth around the tooth).
    const ridge = state.tooth === 'absent' || state.tooth === 'pontic' || state.tooth === 'unerupted';
    const block = boneBlock(spec);
    const apex = Math.min(...Array.from({ length: roots.positions.length / 3 }, (_, i) => roots.positions[i * 3 + 1]!)) + dy;
    const bottom = (state.tooth === 'implant' ? Math.min(apex, -13) : apex) - 3;
    const levels = Array.from({ length: RING }, (_, j) => {
      const th = (j / RING) * Math.PI * 2;
      const [px, pz] = superellipse(th, block.n);
      const deg = (Math.atan2(pz, px) * 180) / Math.PI;
      const lv = ridge ? { margin: -1.6, pocketBase: -1.6, crest: -3.4 } : levelsAt(state.perio, deg, true);
      if (state.tooth === 'implant') lv.crest = Math.min(lv.crest, -2.2);
      return { px, pz, ...lv };
    });
    const ring = (f: (l: (typeof levels)[number], j: number) => [number, number, number]) => levels.map(f);
    const toothRing = (yOf: (l: (typeof levels)[number]) => number, grow: number) =>
      ring((l) => {
        const y = yOf(l);
        const [a, b] = state.tooth === 'implant' && y < 0 ? [1.9, 1.9] : toothAxes(spec, crown, y);
        const [qx, qz] = superellipse(Math.atan2(l.pz, l.px), spec.shape.n);
        return [qx * (a + grow), y, qz * (b + grow)];
      });
    const face = (y: (l: (typeof levels)[number]) => number, grow = 0) => ring((l) => [l.px * (block.bx + grow), y(l), l.pz * (block.bz + grow)]);
    const boneRings = [face(() => bottom), face((l) => l.crest - 0.8)];
    if (ridge) boneRings.push(face((l) => l.crest - 0.1, -block.bx * 0.4), face((l) => l.crest, -block.bx * 0.95));
    else boneRings.push(face((l) => l.crest - 0.25, -1.2), toothRing((l) => l.crest, 0.2));
    this.solid(loftRings(boneRings, true), LAYER_COLOR.bone, { roughness: 0.85 });

    const low = (l: (typeof levels)[number]) => Math.max(l.crest - 5, bottom + 0.5);
    const gumRings = [face(low), face((l) => low(l) + 0.4, GUM_THICKNESS), face((l) => l.margin - 1.6, GUM_THICKNESS), face((l) => l.margin - 0.55, GUM_THICKNESS - 0.35)];
    if (ridge) gumRings.push(face((l) => l.margin - 0.15, -block.bx * 0.5), face((l) => l.margin, -block.bx * 0.98));
    else gumRings.push(toothRing((l) => l.margin, 0.6), toothRing((l) => l.margin - 0.2, 0.05));
    this.solid(loftRings(gumRings, false), LAYER_COLOR.gum, { roughness: 0.5 });
  }

  private setPlane(section: Section) {
    const c = section.offsetMm;
    if (section.axis === 'bl') {
      this.clip.set(new THREE.Vector3(-1, 0, 0), c);
      this.ghostClip.set(new THREE.Vector3(1, 0, 0), -c);
    } else {
      this.clip.set(new THREE.Vector3(0, 0, -1), c);
      this.ghostClip.set(new THREE.Vector3(0, 0, 1), -c);
    }
  }

  private buildCaps(section: Section) {
    this.clearGroup(this.caps);
    const c = section.offsetMm;
    section.layers.forEach((layer, i) => {
      const eps = 0.006 + 0.004 * i;
      const pos: number[] = [];
      const idx: number[] = [];
      for (const poly of layer.polys) {
        if (poly.length < 3) continue;
        const contour = poly.map(([h, y]) => new THREE.Vector2(h, y));
        let tris: number[][];
        try {
          tris = THREE.ShapeUtils.triangulateShape(contour, []);
        } catch {
          continue;
        }
        const base = pos.length / 3;
        for (const [h, y] of poly) {
          if (section.axis === 'bl') pos.push(c + eps, y, -h);
          else pos.push(h, y, c + eps);
        }
        for (const t of tris) idx.push(base + t[0]!, base + t[1]!, base + t[2]!);
      }
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const planned = !!layer.planned;
      const mat = new THREE.MeshBasicMaterial({
        color: color(planned ? PLANNED_INK : layerFill(layer)),
        side: THREE.DoubleSide,
        transparent: planned || layer.kind === 'pocket' || layer.kind === 'lesion',
        opacity: planned ? 0.55 : layer.kind === 'pocket' ? 0.9 : layer.kind === 'lesion' ? 0.85 : 1,
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.renderOrder = 2 + i;
      mesh.userData.kind = layer.kind;
      this.caps.add(mesh);
    });
  }

  private frame(section: Section) {
    const { minH, maxH, minY, maxY } = section.bounds;
    const midY = ((minY + maxY) / 2) * (section.upper ? -1 : 1);
    const c = section.offsetMm;
    const target = section.axis === 'bl' ? new THREE.Vector3(c, midY, -(minH + maxH) / 2) : new THREE.Vector3((minH + maxH) / 2, midY, c);
    const size = Math.max(maxH - minH, maxY - minY);
    const dist = (size / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.35;
    // Look at the cut face from slightly above and to one side, so the 3D shape reads.
    const dir = section.axis === 'bl' ? new THREE.Vector3(1, 0.32, 0.62) : new THREE.Vector3(0.62, 0.32, 1);
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(dir.normalize().multiplyScalar(dist));
    this.camera.lookAt(target);
    this.controls.update();
  }

  /* ---------------- rendering ---------------- */

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() {
    if (this.disposed) return;
    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.renders++;
    if (this.timeNext) {
      this.stats.firstFrameMs = Math.round((performance.now() - t0) * 10) / 10;
      this.timeNext = false;
    }
    this.stats.triangles = this.renderer.info.render.triangles;
    if (this.interacting) {
      this.fpsFrames++;
      const dt = performance.now() - this.fpsSince;
      if (dt >= 1000) {
        this.stats.fps = Math.round((this.fpsFrames * 1000) / dt);
        this.fpsFrames = 0;
        this.fpsSince = performance.now();
      }
    }
    this.report();
  }

  private report() {
    this.host.dataset.ready = 'true';
    this.host.dataset.capMs = String(this.stats.capMs);
    this.host.dataset.buildMs = String(this.stats.buildMs);
    this.host.dataset.firstFrameMs = String(this.stats.firstFrameMs);
    this.host.dataset.triangles = String(this.stats.triangles);
    this.host.dataset.caps = this.caps.children.map((m) => m.userData.kind as string).join(' ');
    this.cb.onStats({ ...this.stats });
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.cb.onError('The 3D view stopped (graphics context lost).');
  };
}
