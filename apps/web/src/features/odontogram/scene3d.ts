/**
 * three.js scene of the 3D chart (Phase 3b). Framework-free: the React component owns the controls and passes state in.
 * Renders on demand (no idle animation loop): only interaction, camera moves and the optional turntable draw frames.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { conditionDef, summarizeTooth, surfacePaint, type ActiveCondition, type ChartState, type Paint } from '../chart/chartModel';
import { SURFACE_LETTERS, apices, buildCanals, buildCrown, buildRoots, implantProfile, type CrownData, type ToothSpec } from './anatomy';
import { buildGingiva } from './gingiva';
import type { Arrangement, Placement } from './layout';

export type ViewName = 'front' | 'right' | 'left' | 'upper' | 'lower';
export type SurfaceLetter = (typeof SURFACE_LETTERS)[number];

export interface SceneStats {
  /** Time to build geometry, materials and gums for the current arrangement (ms). */
  buildMs: number;
  triangles: number;
  calls: number;
  /** CPU time of the first render, which includes compiling the shaders (ms). */
  firstFrameMs: number;
  /** Median CPU time of one render call over the last 60 renders, first render excluded (ms). GPU time is not included. */
  frameMs: number;
  /** Frames per second while animating (turntable or camera moves); 0 when idle. */
  fps: number;
  gpu: string;
}

export interface SceneCallbacks {
  onHover: (tooth: number | null, surface: SurfaceLetter | null) => void;
  onPick: (tooth: number, surface: SurfaceLetter | null) => void;
  onError: (message: string) => void;
  onStats: (stats: SceneStats) => void;
}

const srgb = (hex: string) => new THREE.Color(hex);
const COL = {
  cervical: srgb('#e3ceae'),
  body: srgb('#f4ebda'),
  edge: srgb('#f8f5ee'),
  pathology: srgb('#b8443a'),
  restoration: srgb('#3f73c0'),
  done: srgb('#138f82'),
  note: srgb('#8a63c4'),
  planned: srgb('#e8891a'),
  root: srgb('#e6d3b1'),
  titanium: srgb('#9aa3ab'),
  gold: srgb('#cfa850'),
  ceramic: srgb('#dfe8f6'),
  selected: srgb('#0b8a91'),
  hover: srgb('#3a7f96'),
  white: new THREE.Color(1, 1, 1),
};
const PAINT_COLOR: Record<Exclude<Paint, null>, THREE.Color> = { pathology: COL.pathology, restoration: COL.restoration, done: COL.done, note: COL.note };

interface SpecGeometry {
  crown: CrownData;
  base: THREE.BufferGeometry; // non-indexed crown (positions + normals), shared
  shell: THREE.BufferGeometry;
  roots: THREE.BufferGeometry;
  canals: THREE.BufferGeometry;
  apices: [number, number, number][];
}

interface ToothObject {
  p: Placement;
  root: THREE.Group;
  crown: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  shell: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  roots: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  canals: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  implant: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  lesions: THREE.Group;
  label: THREE.Sprite;
  geo: SpecGeometry;
}

function specKey(s: ToothSpec) {
  return `${s.primary ? 'p' : 'a'}${s.upper ? 'u' : 'l'}${s.position}`;
}

function toGeometry(positions: Float32Array, indices: Uint32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeVertexNormals();
  return g;
}

function buildSpecGeometry(spec: ToothSpec): SpecGeometry {
  const crown = buildCrown(spec);
  const indexed = toGeometry(crown.positions, crown.indices);
  indexed.setAttribute('shade', new THREE.BufferAttribute(crown.shade, 1));
  const base = indexed.toNonIndexed();
  indexed.dispose();
  // A crown restoration: the crown pushed outwards along its normals, meeting the tooth at the margin.
  const shell = base.clone();
  const p = shell.getAttribute('position') as THREE.BufferAttribute;
  const n = shell.getAttribute('normal') as THREE.BufferAttribute;
  const sh = shell.getAttribute('shade') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const d = sh.getX(i) < 0.05 ? 0 : 0.22;
    p.setXYZ(i, p.getX(i) + n.getX(i) * d, p.getY(i) + n.getY(i) * d, p.getZ(i) + n.getZ(i) * d);
  }
  const roots = buildRoots(spec, crown);
  const canals = buildCanals(spec, crown);
  return { crown, base, shell, roots: toGeometry(roots.positions, roots.indices), canals: toGeometry(canals.positions, canals.indices), apices: apices(spec, crown) };
}

function labelSprite(tooth: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(250,252,255,0.96)';
    ctx.beginPath();
    ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(36,43,77,0.48)';
    ctx.stroke();
    ctx.fillStyle = '#152040';
    ctx.font = 'bold 30px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(tooth), 32, 33);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
  sprite.renderOrder = 10;
  return sprite;
}

/**
 * three.js compiles an OPAQUE define into the shader of a non-transparent material, which forces alpha to 1.
 * Flipping `transparent` later therefore needs a recompile, or a "ghost" tooth would still be drawn solid.
 */
function setTransparent(m: THREE.Material, on: boolean) {
  if (m.transparent === on) return;
  m.transparent = on;
  m.needsUpdate = true;
}

const statusColor = (a: ActiveCondition | undefined) => (!a ? COL.restoration : a.status === 'planned' ? COL.planned : a.status === 'completed' ? COL.done : COL.restoration);

export class DentalScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 1, 800);
  private controls: OrbitControls;
  private pmrem: THREE.PMREMGenerator;
  private upper = new THREE.Group();
  private lowerPivot = new THREE.Group();
  private lower = new THREE.Group();
  private connectors: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>[] = [];
  private gums: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  private gumMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xe7e0e5, roughness: 0.68, metalness: 0 });
  private lesionGeometry = new THREE.SphereGeometry(1.5, 16, 12);
  private lesionMaterial = new THREE.MeshStandardMaterial({ color: COL.pathology, emissive: COL.pathology, emissiveIntensity: 0.35, transparent: true, opacity: 0.75 });
  private implantGeometry = new THREE.LatheGeometry(implantProfile().map(([r, y]) => new THREE.Vector2(r, y)), 28);
  private specCache = new Map<string, SpecGeometry>();
  private teeth = new Map<number, ToothObject>();
  private pickables: THREE.Object3D[] = [];
  private arrangement: Arrangement | null = null;
  private gumKey: string | null = null;
  private xray = false;
  private labels = true;
  private openAmount = 0;
  private arches: 'both' | 'upper' | 'lower' = 'both';
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private disposed = false;
  private animating = 0;
  private turntable = false;
  private frameTimes: number[] = [];
  private fpsFrames = 0;
  private fpsSince = 0;
  private resizeObserver: ResizeObserver;
  private down: { x: number; y: number; t: number } | null = null;
  private lastTap = 0;
  stats: SceneStats = { buildMs: 0, triangles: 0, calls: 0, firstFrameMs: 0, frameMs: 0, fps: 0, gpu: '' };
  private renders = 0;
  private lastReport = 0;
  private lastPaint: { state: ChartState; selected: number; hover: { tooth: number; surface: SurfaceLetter | null } | null } | null = null;

  constructor(
    private host: HTMLElement,
    private cb: SceneCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(this.renderer.domElement);
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      this.stats.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    } catch {
      this.stats.gpu = 'unknown';
    }

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    this.scene.add(new THREE.HemisphereLight(0xfffaf5, 0xc2d5f2, 0.78));
    const key = new THREE.DirectionalLight(0xfffaf4, 1.35);
    key.position.set(46, 64, 78);
    // A cool grazing light keeps the edges legible as the jaw turns.
    const rim = new THREE.DirectionalLight(0xd3eaff, 0.76);
    rim.position.set(-66, 34, -60);
    this.scene.add(key, rim);
    // A soft headlight that follows the camera keeps every view (also occlusal views from below) evenly lit.
    const head = new THREE.DirectionalLight(0xffffff, 0.76);
    head.position.set(0, 0.3, 1);
    this.camera.add(head);
    head.target.position.set(0, 0, -1);
    this.camera.add(head.target);
    this.scene.add(this.camera);

    this.lowerPivot.add(this.lower);
    this.scene.add(this.upper, this.lowerPivot);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 220;
    this.controls.autoRotateSpeed = 1.6;
    this.controls.addEventListener('change', () => this.render());

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('webglcontextlost', this.onContextLost);
    this.resize(); // size and aspect now, so the first camera pose already fits the canvas
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
  }

  /* ---------- building ---------- */

  private geometryFor(spec: ToothSpec) {
    const key = specKey(spec);
    let g = this.specCache.get(key);
    if (!g) {
      g = buildSpecGeometry(spec);
      this.specCache.set(key, g);
    }
    return g;
  }

  /** Builds the teeth for an arrangement (cheap when only the gums change). */
  setArrangement(arr: Arrangement, edentulous: ReadonlySet<number>) {
    const started = performance.now();
    const layoutKey = arr.teeth.map((t) => `${t.tooth}:${t.erupted ? 1 : 0}:${t.s.toFixed(2)}`).join(',') + arr.dentition;
    const prevKey = this.arrangement ? this.arrangement.teeth.map((t) => `${t.tooth}:${t.erupted ? 1 : 0}:${t.s.toFixed(2)}`).join(',') + this.arrangement.dentition : '';
    if (layoutKey !== prevKey) {
      this.clearTeeth();
      this.arrangement = arr;
      for (const p of arr.teeth) this.addTooth(p);
      this.gumKey = null; // new layout: always rebuild the gums
    } else this.arrangement = arr;
    const gumKey = [...edentulous].sort().join(',');
    if (gumKey !== this.gumKey) {
      this.gumKey = gumKey;
      this.buildGums(arr, edentulous);
    }
    this.layoutJaw(arr);
    this.stats.buildMs = Math.round(performance.now() - started);
    if (!prevKey) this.applyView('front', false);
    if (this.lastPaint) this.paint(this.lastPaint.state, this.lastPaint.selected, this.lastPaint.hover);
    else this.render();
  }

  private addTooth(p: Placement) {
    const geo = this.geometryFor(p.spec);
    const root = new THREE.Group();
    root.position.set(p.x, p.cejY, p.z);
    root.rotation.y = p.rotationY;
    const mirror = new THREE.Group();
    mirror.scale.set(p.mesialSign, p.arch === 'upper' ? -1 : 1, 1);
    const tilt = new THREE.Group();
    tilt.rotation.z = p.tilt;
    mirror.add(tilt);
    root.add(mirror);

    const crownGeometry = new THREE.BufferGeometry();
    crownGeometry.setAttribute('position', geo.base.getAttribute('position'));
    crownGeometry.setAttribute('normal', geo.base.getAttribute('normal'));
    crownGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.base.getAttribute('position').count * 3), 3));
    crownGeometry.computeBoundingSphere();
    const crown = new THREE.Mesh(crownGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0 }));
    const shell = new THREE.Mesh(geo.shell, new THREE.MeshStandardMaterial({ roughness: 0.22, metalness: 0.05 }));
    // See-through in the roots view, so root fillings and lesions inside stay visible.
    const roots = new THREE.Mesh(geo.roots, new THREE.MeshStandardMaterial({ color: COL.root, roughness: 0.7, transparent: true, opacity: 0.5, depthWrite: false }));
    roots.renderOrder = 1;
    const canals = new THREE.Mesh(geo.canals, new THREE.MeshStandardMaterial({ color: COL.restoration, roughness: 0.4 }));
    const implant = new THREE.Mesh(this.implantGeometry, new THREE.MeshStandardMaterial({ color: COL.titanium, metalness: 0.85, roughness: 0.32 }));
    const lesions = new THREE.Group();
    for (const a of geo.apices) {
      const m = new THREE.Mesh(this.lesionGeometry, this.lesionMaterial);
      m.position.set(...a);
      lesions.add(m);
    }
    for (const o of [crown, shell, roots, canals, implant]) o.userData.tooth = p.tooth;
    crown.userData.kind = 'crown';
    shell.userData.kind = 'shell';
    tilt.add(crown, shell, roots, canals, implant, lesions);

    const label = labelSprite(p.tooth);
    // Anchor the FDI disc beyond the crown so it cannot obscure a finding on small screens.
    label.position.set(0, (p.arch === 'upper' ? 1 : -1) * 3.8, p.spec.depth / 2 + 2.8);
    label.userData.tooth = p.tooth;
    root.add(label);

    (p.arch === 'upper' ? this.upper : this.lower).add(root);
    this.teeth.set(p.tooth, { p, root, crown, shell, roots, canals, implant, lesions, label, geo });
  }

  private clearTeeth() {
    for (const t of this.teeth.values()) {
      t.root.removeFromParent();
      t.crown.geometry.dispose(); // only the per-tooth colour attribute is owned; shared attributes stay cached
      for (const m of [t.crown.material, t.shell.material, t.roots.material, t.canals.material, t.implant.material]) m.dispose();
      t.label.material.map?.dispose();
      t.label.material.dispose();
    }
    this.teeth.clear();
  }

  private buildGums(arr: Arrangement, edentulous: ReadonlySet<number>) {
    for (const g of this.gums) {
      g.removeFromParent();
      g.geometry.dispose();
    }
    this.gums = (['upper', 'lower'] as const).map((arch) => {
      const data = buildGingiva(arr, arch, edentulous);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      const colors = new Float32Array(data.colors.length);
      const c = new THREE.Color();
      for (let i = 0; i < data.colors.length; i += 3) {
        c.setRGB(data.colors[i]!, data.colors[i + 1]!, data.colors[i + 2]!, THREE.SRGBColorSpace);
        colors.set([c.r, c.g, c.b], i);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, this.gumMaterial);
      mesh.renderOrder = 2; // after opaque teeth, so the X-ray mode blends correctly
      (arch === 'upper' ? this.upper : this.lower).add(mesh);
      return mesh;
    });
    this.applyXray();
  }

  /** The lower jaw opens around a hinge behind the last molars. */
  private layoutJaw(arr: Arrangement) {
    const hingeZ = -arr.arches.upper.b * 1.3;
    this.lowerPivot.position.set(0, 8, hingeZ);
    this.lower.position.set(0, -8, -hingeZ);
    this.lowerPivot.rotation.x = this.openAmount * 0.42;
  }

  /* ---------- painting ---------- */

  paint(state: ChartState, selected: number, hover: { tooth: number; surface: SurfaceLetter | null } | null = null) {
    this.lastPaint = { state, selected, hover };
    for (const t of this.teeth.values()) {
      const list = state.get(t.p.tooth) ?? [];
      this.paintTooth(t, list, t.p.tooth === selected, hover?.tooth === t.p.tooth ? hover : null);
    }
    this.buildConnectors(state);
    this.render();
  }

  private paintTooth(t: ToothObject, list: readonly ActiveCondition[], selected: boolean, hover: { surface: SurfaceLetter | null } | null) {
    const sum = summarizeTooth(list);
    const crownData = t.geo.crown;
    const shade = t.geo.base.getAttribute('shade') as THREE.BufferAttribute;
    const color = t.crown.geometry.getAttribute('color') as THREE.BufferAttribute;
    const paints = SURFACE_LETTERS.map((l) => surfacePaint(list, l));
    const veneer = list.find((a) => a.condition === 'veneer');
    const buccal = SURFACE_LETTERS.indexOf('B');
    const hoverIndex = hover?.surface ? SURFACE_LETTERS.indexOf(hover.surface) : -1;
    const tmp = new THREE.Color();
    const enamel = (s: number) => (s < 0.5 ? tmp.copy(COL.cervical).lerp(COL.body, s / 0.5) : tmp.copy(COL.body).lerp(COL.edge, (s - 0.5) / 0.5));
    const triangles = crownData.triSurface.length;
    for (let k = 0; k < triangles; k++) {
      const surface = crownData.triSurface[k]!;
      const sp = paints[surface]!;
      let fill: THREE.Color | null = sp.fill ? PAINT_COLOR[sp.fill] : null;
      let planned = sp.planned;
      if (surface === buccal && veneer) {
        if (veneer.status === 'planned') planned = true;
        else fill = statusColor(veneer);
      }
      const stripe = crownData.triStripe[k] === 1;
      for (let v = 0; v < 3; v++) {
        const i = k * 3 + v;
        const c = enamel(shade.getX(i));
        if (fill) c.lerp(fill, 0.88);
        if (planned && stripe) c.copy(COL.planned);
        if (sum.extractionPlanned && stripe) c.copy(COL.pathology);
        if (surface === hoverIndex) c.lerp(COL.white, 0.2); // enough to see the target, not enough to hide its condition colour
        color.setXYZ(i, c.r, c.g, c.b);
      }
    }
    color.needsUpdate = true;

    const visibleTooth = t.p.erupted || this.xray;
    t.root.visible = visibleTooth;
    const ghost = sum.absent && !sum.pontic && !sum.implant;
    const cm = t.crown.material;
    setTransparent(cm, ghost);
    cm.opacity = ghost ? 0.14 : 1;
    cm.depthWrite = !ghost;
    cm.color.copy(ghost && sum.implantPlanned ? COL.planned : COL.white); // a planned implant tints the gap
    cm.emissive.copy(selected ? COL.selected : hover ? COL.hover : COL.white).multiplyScalar(selected || hover ? 1 : 0);
    cm.emissiveIntensity = selected ? 0.32 : hover ? 0.18 : 0;

    // Whole-tooth restorations: crown, bridge abutment / pontic, implant crown.
    const crownLike = list.find((a) => a.condition === 'crown') ?? list.find((a) => a.condition === 'abutment') ?? list.find((a) => a.condition === 'pontic');
    const implantCrown = !crownLike && sum.implant ? list.find((a) => a.condition === 'implant') : undefined;
    const shellSource = crownLike ?? implantCrown;
    t.shell.visible = !!shellSource;
    if (shellSource) {
      const sm = t.shell.material;
      const planned = shellSource.status === 'planned';
      const metal = shellSource.material === 'Full metal';
      sm.color.copy(planned ? COL.planned : metal ? COL.gold : shellSource.status === 'completed' ? COL.done : implantCrown ? COL.ceramic : COL.restoration);
      if (!planned && !metal && !implantCrown) sm.color.lerp(COL.ceramic, 0.45); // ceramic with a restoration tint
      sm.metalness = metal ? 0.85 : 0.05;
      sm.roughness = metal ? 0.3 : 0.22;
      setTransparent(sm, planned);
      sm.opacity = planned ? 0.55 : 1;
      sm.depthWrite = !planned;
      sm.emissive.copy(cm.emissive);
      sm.emissiveIntensity = cm.emissiveIntensity;
    }

    const natural = !sum.absent && !sum.implant && !sum.pontic;
    t.roots.visible = this.xray && natural;
    t.roots.material.color.copy(sum.extractionPlanned ? COL.pathology : COL.root);
    const rct = list.find((a) => a.condition === 'rct');
    t.canals.visible = this.xray && natural && !!rct;
    if (rct) t.canals.material.color.copy(statusColor(rct));
    const implant = list.find((a) => a.condition === 'implant');
    t.implant.visible = this.xray && !!implant;
    if (implant) {
      const im = t.implant.material;
      const planned = implant.status === 'planned';
      im.color.copy(planned ? COL.planned : COL.titanium);
      im.metalness = planned ? 0.1 : 0.85;
      setTransparent(im, planned);
      im.opacity = planned ? 0.6 : 1;
    }
    t.lesions.visible = this.xray && sum.periapical;
    t.label.userData.wanted = this.labels && visibleTooth; // render() decides which wanted labels fit on screen
    t.label.visible = t.label.userData.wanted;
  }

  /** Bars between neighbouring bridge abutments and pontics in the same arch. */
  private buildConnectors(state: ChartState) {
    for (const bar of this.connectors) {
      bar.removeFromParent();
      bar.geometry.dispose();
      bar.material.dispose();
    }
    this.connectors = [];
    if (!this.arrangement) return;
    this.scene.updateMatrixWorld(true);
    const bridgePart = (tooth: number) => (state.get(tooth) ?? []).find((a) => a.condition === 'abutment' || a.condition === 'pontic');
    for (const arch of ['upper', 'lower'] as const) {
      const row = this.arrangement.teeth.filter((t) => t.arch === arch && t.erupted).sort((a, b) => a.s - b.s);
      for (let i = 0; i < row.length - 1; i++) {
        const a = bridgePart(row[i]!.tooth);
        const b = bridgePart(row[i + 1]!.tooth);
        if (!a || !b || (a.status === 'planned') !== (b.status === 'planned')) continue;
        const ta = this.teeth.get(row[i]!.tooth)!;
        const tb = this.teeth.get(row[i + 1]!.tooth)!;
        const pa = this.crownCentre(ta);
        const pb = this.crownCentre(tb);
        // Connectors live in the jaw group, so convert to that group's frame.
        const parent = arch === 'upper' ? this.upper : this.lower;
        parent.worldToLocal(pa);
        parent.worldToLocal(pb);
        const len = pa.distanceTo(pb);
        const geometry = new THREE.CylinderGeometry(1.25, 1.25, len, 12);
        const planned = a.status === 'planned';
        const material = new THREE.MeshStandardMaterial({ color: planned ? COL.planned : COL.restoration, roughness: 0.3, transparent: planned, opacity: planned ? 0.6 : 1 });
        const bar = new THREE.Mesh(geometry, material);
        bar.position.copy(pa).add(pb).multiplyScalar(0.5);
        bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pb.clone().sub(pa).normalize());
        parent.add(bar);
        this.connectors.push(bar);
      }
    }
  }

  private crownCentre(t: ToothObject) {
    const s = t.crown.geometry.boundingSphere!;
    return t.crown.localToWorld(s.center.clone());
  }

  /* ---------- display options ---------- */

  setXray(on: boolean) {
    this.xray = on;
    this.applyXray();
    if (this.lastPaint) this.paint(this.lastPaint.state, this.lastPaint.selected, this.lastPaint.hover);
  }

  private applyXray() {
    this.gumMaterial.transparent = this.xray;
    this.gumMaterial.opacity = this.xray ? 0.22 : 1;
    this.gumMaterial.depthWrite = !this.xray;
    this.gumMaterial.needsUpdate = true;
  }

  setLabels(on: boolean) {
    this.labels = on;
    if (this.lastPaint) this.paint(this.lastPaint.state, this.lastPaint.selected, this.lastPaint.hover);
  }

  /** 0 = closed, 1 = fully open. */
  setOpen(amount: number) {
    this.openAmount = Math.min(1, Math.max(0, amount));
    this.lowerPivot.rotation.x = this.openAmount * 0.42;
    this.render();
  }

  setTurntable(on: boolean) {
    this.turntable = on;
    this.controls.autoRotate = on;
    if (on) this.startLoop();
  }

  /* ---------- camera ---------- */

  private fitScale(aspect: number) {
    return Math.max(1, 1.47 / aspect);
  }

  private viewPose(name: ViewName) {
    const b = this.arrangement?.arches.upper.b ?? 36;
    const zMid = -b * 0.42;
    const d = (60 + b * 0.55) * this.fitScale(this.camera.aspect); // portrait canvases step back to fit the arch width
    const target = new THREE.Vector3(0, 0, zMid);
    // Occlusal views frame the whole arch, incisor edges to the last molar, between the view bar and the hint.
    const zOcc = -b * 0.54;
    const poses: Record<ViewName, THREE.Vector3> = {
      front: new THREE.Vector3(0, d * 0.1, zMid + d),
      right: new THREE.Vector3(-d, d * 0.05, zMid + d * 0.12),
      left: new THREE.Vector3(d, d * 0.05, zMid + d * 0.12),
      upper: new THREE.Vector3(0, -d * 1.28, zOcc + d * 0.1),
      lower: new THREE.Vector3(0, d * 1.28, zOcc + d * 0.1),
    };
    return { position: poses[name], target: name === 'upper' || name === 'lower' ? new THREE.Vector3(0, 0, zOcc) : target };
  }

  view(name: ViewName) {
    this.applyView(name, true);
  }

  private applyView(name: ViewName, animate: boolean) {
    this.arches = name === 'upper' ? 'upper' : name === 'lower' ? 'lower' : 'both';
    this.upper.visible = this.arches !== 'lower';
    this.lowerPivot.visible = this.arches !== 'upper';
    const pose = this.viewPose(name);
    if (animate) this.animateTo(pose.position, pose.target);
    else {
      this.camera.position.copy(pose.position);
      this.controls.target.copy(pose.target);
      this.controls.update();
    }
  }

  reset() {
    this.applyView('front', true);
  }

  focus(tooth: number) {
    const t = this.teeth.get(tooth);
    if (!t) return;
    if (!t.root.visible) {
      // Show the arch the tooth belongs to.
      this.upper.visible = this.lowerPivot.visible = true;
    }
    const target = this.crownCentre(t);
    // Look straight at the tooth's facial surface (its +z axis), not along whatever angle the camera
    // happens to have mid-animation. Upper teeth are seen slightly from above and lower teeth slightly
    // from below so the opposing arch never hides the crown; in an occlusal view keep looking down
    // onto the biting surfaces.
    t.root.updateWorldMatrix(true, false);
    const facial = new THREE.Vector3(0, 0, 1).transformDirection(t.root.matrixWorld);
    const upper = t.p.arch === 'upper';
    const dir =
      this.arches === 'both'
        ? facial.add(new THREE.Vector3(0, upper ? 0.22 : -0.22, 0))
        : facial.multiplyScalar(0.35).add(new THREE.Vector3(0, upper ? -1 : 1, 0));
    // A portrait canvas (phone) sees less sideways, so step back far enough to keep the neighbours in view.
    const distance = 48 * Math.max(1, 1.25 / this.camera.aspect);
    this.animateTo(target.clone().add(dir.normalize().multiplyScalar(distance)), target);
  }

  zoom(factor: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const len = THREE.MathUtils.clamp(offset.length() * factor, this.controls.minDistance, this.controls.maxDistance);
    this.animateTo(this.controls.target.clone().add(offset.setLength(len)), this.controls.target.clone(), 220);
  }

  private animateTo(position: THREE.Vector3, target: THREE.Vector3, ms = 450) {
    const fromP = this.camera.position.clone();
    const fromT = this.controls.target.clone();
    const start = performance.now();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const id = ++this.animating;
    const step = () => {
      if (this.disposed || id !== this.animating) return;
      const t = reduce ? 1 : Math.min(1, (performance.now() - start) / ms);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      this.camera.position.lerpVectors(fromP, position, e);
      this.controls.target.lerpVectors(fromT, target, e);
      this.controls.update();
      this.countFrame();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  private startLoop() {
    this.fpsFrames = 0;
    this.fpsSince = performance.now();
    const loop = () => {
      if (this.disposed || !this.turntable) {
        this.stats.fps = 0;
        this.cb.onStats({ ...this.stats });
        return;
      }
      this.controls.update(); // advances the auto-rotation and renders through the change event
      this.countFrame();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private countFrame() {
    this.fpsFrames++;
    const now = performance.now();
    if (now - this.fpsSince >= 1000) {
      this.stats.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsSince));
      this.fpsFrames = 0;
      this.fpsSince = now;
      this.cb.onStats({ ...this.stats });
    }
  }

  /* ---------- rendering ---------- */

  /** Is the tooth's arch currently on screen (the occlusal views hide the opposing arch)? */
  private shown(t: ToothObject) {
    return t.root.visible && !!t.root.parent?.visible && !(t.root.parent === this.lower && !this.lowerPivot.visible);
  }

  /**
   * Tooth numbers never overlap: project every wanted label to the screen and keep the selected tooth's
   * first, then the nearest ones, skipping any that would cover a label already kept. Side teeth seen
   * edge-on from the front therefore lose their numbers until the camera turns towards them.
   */
  private declutterLabels() {
    if (!this.labels) return;
    this.scene.updateMatrixWorld();
    const el = this.renderer.domElement;
    const w = el.clientWidth || 1;
    const h = el.clientHeight || 1;
    const k = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    const selected = this.lastPaint?.selected;
    const candidates: { t: ToothObject; x: number; y: number; r: number; dist: number; sel: boolean }[] = [];
    const v = new THREE.Vector3();
    const facial = new THREE.Vector3();
    const toCamera = new THREE.Vector3();
    for (const t of this.teeth.values()) {
      const wanted = t.label.userData.wanted === true && this.shown(t);
      t.label.visible = false;
      if (!wanted) continue;
      t.label.getWorldPosition(v);
      // Labels ignore depth so they stay readable; instead drop those of teeth on the far side of the
      // arch, whose facial surface points away from the camera.
      facial.set(0, 0, 1).transformDirection(t.root.matrixWorld);
      toCamera.subVectors(this.camera.position, v).normalize();
      if (facial.dot(toCamera) < -0.25) continue;
      const dist = v.distanceTo(this.camera.position);
      v.project(this.camera);
      if (v.z > 1) continue; // behind the camera
      // Scale by screen height so a distant molar never gets an unreadable number.
      // Keep the hit area and collision radius in sync with the visible disc.
      const diameter = w < 400 ? 23 : 26;
      t.label.scale.set(diameter / k, diameter / k, 1);
      const r = (diameter / 2) * (26 / 32) + 1;
      candidates.push({ t, x: ((v.x + 1) * w) / 2, y: ((1 - v.y) * h) / 2, r, dist, sel: t.p.tooth === selected });
    }
    candidates.sort((a, b) => (a.sel === b.sel ? a.dist - b.dist : a.sel ? -1 : 1));
    const kept: typeof candidates = [];
    for (const c of candidates) {
      if (c.x < c.r || c.x > w - c.r || c.y < c.r || c.y > h - c.r) continue; // cut by the edge: half a number is worse than none
      if (kept.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < o.r + c.r)) continue;
      kept.push(c);
      c.t.label.visible = true;
    }
  }

  render() {
    if (this.disposed) return;
    const t0 = performance.now();
    this.declutterLabels();
    this.renderer.render(this.scene, this.camera);
    const dt = performance.now() - t0;
    const info = this.renderer.info.render;
    if (this.renders++ === 0) this.stats.firstFrameMs = Math.round(dt * 10) / 10;
    else {
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 60) this.frameTimes.shift();
      const sorted = [...this.frameTimes].sort((a, b) => a - b);
      this.stats.frameMs = Math.round(sorted[Math.floor(sorted.length / 2)]! * 100) / 100;
    }
    // Report the first frame, any change in what is drawn (roots, arches, dentition) and otherwise
    // at most four times a second; the host only writes data attributes, so this stays cheap.
    const changed = info.triangles !== this.stats.triangles || info.calls !== this.stats.calls;
    this.stats.triangles = info.triangles;
    this.stats.calls = info.calls;
    const now = performance.now();
    if (this.renders === 1 || changed || now - this.lastReport > 250) {
      this.lastReport = now;
      this.cb.onStats({ ...this.stats });
    }
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const ratio = this.fitScale(w / h) / this.fitScale(this.camera.aspect);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.arrangement) return;
    if (Math.abs(ratio - 1) > 0.001) {
      // Keep the dentist's target, rotation and relative zoom through a resize.
      this.animating++;
      const offset = this.camera.position.clone().sub(this.controls.target);
      offset.setLength(THREE.MathUtils.clamp(offset.length() * ratio, this.controls.minDistance, this.controls.maxDistance));
      this.camera.position.copy(this.controls.target).add(offset);
      this.controls.update();
    }
    this.render();
  }

  /* ---------- picking ---------- */

  private hit(e: PointerEvent): { tooth: number; surface: SurfaceLetter | null } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.pickables.length = 0;
    for (const t of this.teeth.values()) {
      if (!this.shown(t)) continue;
      this.pickables.push(t.crown);
      if (t.shell.visible) this.pickables.push(t.shell);
      if (t.roots.visible) this.pickables.push(t.roots);
      if (t.label.visible) this.pickables.push(t.label);
    }
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    if (!hit) return null;
    const tooth = hit.object.userData.tooth as number;
    const kind = hit.object.userData.kind as string | undefined;
    const t = this.teeth.get(tooth);
    if ((kind === 'crown' || kind === 'shell') && t && hit.faceIndex != null) {
      return { tooth, surface: SURFACE_LETTERS[t.geo.crown.triSurface[hit.faceIndex]!] ?? null };
    }
    return { tooth, surface: null };
  }

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    const h = this.hit(e);
    if (!h) return;
    const now = performance.now();
    if (now - this.lastTap < 320) this.focus(h.tooth); // double tap / double click: zoom to the tooth
    this.lastTap = now;
    this.cb.onPick(h.tooth, h.surface);
  };

  private onMove = (e: PointerEvent) => {
    if (e.buttons || e.pointerType === 'touch') return;
    const h = this.hit(e);
    this.renderer.domElement.style.cursor = h ? 'pointer' : 'grab';
    this.cb.onHover(h?.tooth ?? null, h?.surface ?? null);
  };

  private onLeave = () => this.cb.onHover(null, null);

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.cb.onError('The 3D view stopped working (graphics context lost).');
  };

  /* ---------- teardown ---------- */

  dispose() {
    this.disposed = true;
    this.turntable = false;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerleave', this.onLeave);
    el.removeEventListener('webglcontextlost', this.onContextLost);
    this.clearTeeth();
    for (const g of this.gums) g.geometry.dispose();
    for (const bar of this.connectors) {
      bar.geometry.dispose();
      bar.material.dispose();
    }
    for (const g of this.specCache.values()) [g.base, g.shell, g.roots, g.canals].forEach((x) => x.dispose());
    this.gumMaterial.dispose();
    this.lesionGeometry.dispose();
    this.lesionMaterial.dispose();
    this.implantGeometry.dispose();
    this.scene.environment?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    el.remove();
  }
}

/** Conditions that leave a slot without a natural tooth for the gum line. */
export function edentulousTeeth(state: ChartState): Set<number> {
  const out = new Set<number>();
  for (const [tooth, list] of state) {
    const s = summarizeTooth(list);
    if ((s.absent && !s.implant) || s.pontic) out.add(tooth);
  }
  return out;
}

/** Plain text of a tooth's conditions for hover and announcements. */
export function conditionText(list: readonly ActiveCondition[]) {
  return list.map((a) => a.label || conditionDef(a.condition)?.label || a.condition).join('; ');
}
