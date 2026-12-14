/**
 * Scan viewer scene (Phase 3e). Framework-free three.js; the React page owns the state and passes it in.
 *
 * The model group carries the display rotation (file axes → Y up, Z to the front) and centres the scans; inside it the
 * coordinates are the file's (the earlier scan's frame when two scans are compared; the newer one carries the alignment
 * matrix). Renders on demand, plus a turntable loop when asked (which is also where frame times are measured).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { deviationColor, type Vec3 } from './scanGeometry';
import type { LoadedScan } from './scanWorkerClient';

export type ScanLook = 'natural' | 'stone' | 'shaded';
export type ScanViewName = 'overview' | 'front' | 'occlusal' | 'right' | 'left';

export interface ScanStats {
  firstFrameMs: number;
  /** Time of the last click's surface hit test. */
  raycastMs: number;
  /** Average frame interval while the turntable runs, and the matching rate. */
  frameMs: number;
  fps: number;
  triangles: number;
  gpu: string;
}

export interface ScanPick {
  key: string;
  /** Model (file) coordinates of the hit. */
  point: Vec3;
  /** Nearest vertex of the hit triangle (for reading the change map). */
  vertex: number;
}

export interface Measurement {
  id: number;
  a: Vec3;
  b: Vec3 | null;
}

export interface ScanDisplay {
  /** Keys shown solid. */
  solid: string[];
  /** Two scans side by side, one camera for both halves (before on the left, after on the right). */
  split?: { left: string; right: string; labels: [string, string] } | null;
  /** Change map on one scan (colours by signed distance; ±range mm saturates). */
  change?: { key: string; values: Float32Array; range: number } | null;
}

export interface ScanCut {
  axis: 0 | 1 | 2;
  value: number;
  /** Keep the part below `value` (else above). */
  keepBelow: boolean;
  outlines: { key: string; segments: Float32Array; color: string }[];
}

export interface ScanSceneCallbacks {
  onError: (message: string) => void;
  onStats: (stats: ScanStats) => void;
  onPick: (pick: ScanPick) => void;
}

const LOOKS: Record<ScanLook, THREE.MeshStandardMaterialParameters> = {
  // Natural: the scanner's colour when it recorded one, else a soft ivory.
  natural: { color: '#efe8da', roughness: 0.5, metalness: 0 },
  // Dental stone: how a plaster model looks; uniform and matte, so shape reads without colour.
  stone: { color: '#dccfab', roughness: 0.92, metalness: 0 },
  // Surface detail: cool grey with a little sheen, which shows small steps and wear best.
  shaded: { color: '#a9b4ba', roughness: 0.36, metalness: 0.08 },
};
const MARK = '#0b5f63';

interface Entry {
  scan: LoadedScan;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  scanColor: THREE.BufferAttribute | null;
  changeColor: THREE.BufferAttribute | null;
}

export class ScanScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.5, 2000);
  private controls: OrbitControls;
  private model = new THREE.Group();
  private overlay = new THREE.Group();
  private outlines = new THREE.Group();
  private marks = new THREE.Group();
  private entries = new Map<string, Entry>();
  private clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private localClip: THREE.Plane | null = null;
  private resizeObserver: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private look: ScanLook = 'natural';
  private display: ScanDisplay = { solid: [] };
  private upper = false;
  private size = 50;
  private tags: { el: HTMLElement; at: THREE.Vector3 }[] = [];
  private tagLayer: HTMLDivElement;
  private splitLayer: HTMLDivElement;
  private down: { x: number; y: number; t: number } | null = null;
  private spinning = false;
  private spinFrame = 0;
  private spinTimes: number[] = [];
  private lastSpin = 0;
  private disposed = false;
  private timeNext = false;
  private renders = 0;
  tool: 'look' | 'measure' = 'look';
  stats: ScanStats = { firstFrameMs: 0, raycastMs: 0, frameMs: 0, fps: 0, triangles: 0, gpu: '' };

  constructor(
    private host: HTMLElement,
    private cb: ScanSceneCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.domElement.className = 'scan-stage__canvas';
    host.appendChild(this.renderer.domElement);
    this.tagLayer = document.createElement('div');
    this.tagLayer.className = 'scan-stage__tags';
    this.tagLayer.setAttribute('aria-hidden', 'true');
    host.appendChild(this.tagLayer);
    this.splitLayer = document.createElement('div');
    this.splitLayer.className = 'scan-stage__split';
    this.splitLayer.setAttribute('aria-hidden', 'true');
    host.appendChild(this.splitLayer);
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      this.stats.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    } catch {
      this.stats.gpu = 'unknown';
    }

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xcfd9de, 1.25));
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(30, 80, 60);
    this.scene.add(key);
    const head = new THREE.DirectionalLight(0xffffff, 0.9);
    head.position.set(0, 0.3, 1);
    this.camera.add(head);
    head.target.position.set(0, 0, -1);
    this.camera.add(head.target);
    this.scene.add(this.camera);
    this.model.add(this.overlay);
    this.overlay.add(this.outlines, this.marks);
    this.scene.add(this.model);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.render());
    this.controls.addEventListener('start', () => this.stopSpin());
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  /* ---------------- content ---------------- */

  /** Adds (or replaces) a scan. The first frame after the first scan is timed (it includes compiling shaders). */
  addScan(key: string, scan: LoadedScan) {
    this.removeScan(key);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(scan.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(scan.normals, 3));
    if (scan.index) g.setIndex(new THREE.BufferAttribute(scan.index, 1));
    const scanColor = scan.colors ? new THREE.BufferAttribute(scan.colors, 3, scan.colors instanceof Uint8Array) : null;
    if (scanColor) g.setAttribute('color', scanColor);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, clippingPlanes: [this.clip] }));
    mesh.matrixAutoUpdate = false;
    mesh.userData.key = key;
    this.model.add(mesh);
    this.entries.set(key, { scan, mesh, scanColor, changeColor: null });
    if (!this.renders || this.entries.size === 1) this.timeNext = true;
    this.applyMaterials();
  }

  removeScan(key: string) {
    const e = this.entries.get(key);
    if (!e) return;
    this.model.remove(e.mesh);
    e.mesh.geometry.dispose();
    e.mesh.material.dispose();
    this.entries.delete(key);
  }

  /** Rigid transform of one scan inside the model (column-major 4×4), e.g. the alignment onto another scan. */
  setMatrix(key: string, matrix: ArrayLike<number>) {
    const e = this.entries.get(key);
    if (!e) return;
    e.mesh.matrix.fromArray(Array.from(matrix));
    e.mesh.matrixWorldNeedsUpdate = true;
    this.render();
  }

  /** File → display rotation; centres the model on the given box (file coordinates) and frames it. */
  setOrientation(rotation: ArrayLike<number>, upper: boolean, box: { min: Vec3; max: Vec3 }) {
    this.upper = upper;
    const r = new THREE.Matrix4().fromArray(Array.from(rotation));
    const centre = new THREE.Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
    this.size = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2], 1);
    this.model.matrixAutoUpdate = false;
    this.model.matrix.copy(r).multiply(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
    this.model.matrixWorldNeedsUpdate = true;
    this.model.updateMatrixWorld(true);
    this.controls.minDistance = this.size * 0.35;
    this.controls.maxDistance = this.size * 8;
    this.camera.near = this.size * 0.02;
    this.camera.far = this.size * 40;
    this.camera.updateProjectionMatrix();
    this.updateClip();
    this.view('overview');
  }

  setLook(look: ScanLook) {
    this.look = look;
    this.applyMaterials();
  }

  setDisplay(display: ScanDisplay) {
    this.display = display;
    this.splitLayer.replaceChildren();
    if (display.split) {
      for (const [i, text] of display.split.labels.entries()) {
        const el = document.createElement('span');
        el.className = `scan-stage__half scan-stage__half--${i ? 'right' : 'left'}`;
        el.textContent = text;
        this.splitLayer.appendChild(el);
      }
      const line = document.createElement('span');
      line.className = 'scan-stage__divider';
      this.splitLayer.appendChild(line);
    }
    const change = display.change;
    if (change) {
      const e = this.entries.get(change.key);
      if (e) {
        const n = e.scan.positions.length / 3;
        const arr = new Float32Array(n * 3);
        const c = new THREE.Color();
        for (let i = 0; i < n; i++) {
          deviationColor(change.values[i]!, change.range, c);
          arr[i * 3] = c.r;
          arr[i * 3 + 1] = c.g;
          arr[i * 3 + 2] = c.b;
        }
        e.changeColor = new THREE.BufferAttribute(arr, 3);
      }
    }
    this.applyMaterials();
  }

  private applyMaterials() {
    const { change } = this.display;
    for (const [key, e] of this.entries) {
      const m = e.mesh.material;
      const isChange = change?.key === key && !!e.changeColor;
      e.mesh.visible = this.shown(key);
      const colorAttr = isChange ? e.changeColor : e.scanColor;
      if (colorAttr) e.mesh.geometry.setAttribute('color', colorAttr);
      const useVertex = isChange || (this.look === 'natural' && !!e.scanColor);
      const base = isChange ? { color: '#ffffff', roughness: 0.55, metalness: 0 } : LOOKS[this.look];
      m.color.set(useVertex ? '#ffffff' : (base.color as string));
      m.roughness = base.roughness ?? 0.5;
      m.metalness = base.metalness ?? 0;
      if (m.vertexColors !== useVertex) {
        m.vertexColors = useVertex;
        m.needsUpdate = true;
      }
    }
    this.stats.triangles = [...this.entries.values()].filter((e) => e.mesh.visible).reduce((n, e) => n + e.scan.triangles, 0);
    this.render();
  }

  private shown(key: string) {
    const { solid, split } = this.display;
    return solid.includes(key) || (!!split && (split.left === key || split.right === key));
  }

  /** Section: clips every scan at the plane and draws where it cuts each surface. */
  setCut(cut: ScanCut | null) {
    clearGroup(this.outlines);
    if (!cut) {
      this.localClip = null;
      this.updateClip();
      this.render();
      return;
    }
    const n = new THREE.Vector3();
    n.setComponent(cut.axis, cut.keepBelow ? -1 : 1);
    this.localClip = new THREE.Plane(n, cut.keepBelow ? cut.value : -cut.value);
    // Later outlines draw over earlier ones (the caller puts the newer scan last).
    cut.outlines.forEach((o, i) => {
      if (!o.segments.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(o.segments, 3));
      const line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: o.color, depthTest: false, transparent: true }));
      line.renderOrder = 10 + i;
      line.userData.key = o.key;
      this.outlines.add(line);
    });
    this.updateClip();
    this.render();
  }

  private updateClip() {
    if (!this.localClip) {
      // Far below everything: nothing clipped.
      this.clip.set(new THREE.Vector3(0, 1, 0), 1e6);
      return;
    }
    this.model.updateMatrixWorld(true);
    this.clip.copy(this.localClip).applyMatrix4(this.model.matrixWorld);
  }

  /** Measurement points and lines; the text lives in the page, the 3D shows markers and a small distance tag. */
  setMeasurements(list: Measurement[], marker: Vec3 | null = null) {
    clearGroup(this.marks);
    for (const t of this.tags) t.el.remove();
    this.tags = [];
    const r = this.size * 0.007;
    const dot = new THREE.SphereGeometry(r, 16, 12);
    const mat = () => new THREE.MeshBasicMaterial({ color: MARK, depthTest: false, transparent: true });
    const addDot = (p: Vec3, color?: string) => {
      const m = new THREE.Mesh(dot, mat());
      if (color) m.material.color.set(color);
      m.position.set(...p);
      m.renderOrder = 11;
      this.marks.add(m);
    };
    list.forEach((m, i) => {
      addDot(m.a);
      if (!m.b) return;
      addDot(m.b);
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...m.a), new THREE.Vector3(...m.b)]);
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: MARK, depthTest: false, transparent: true }));
      line.renderOrder = 11;
      this.marks.add(line);
      const el = document.createElement('span');
      el.className = 'scan-stage__tag';
      const d = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]);
      el.textContent = `${i + 1} · ${d.toFixed(2)} mm`;
      this.tagLayer.appendChild(el);
      this.tags.push({ el, at: new THREE.Vector3((m.a[0] + m.b[0]) / 2, (m.a[1] + m.b[1]) / 2, (m.a[2] + m.b[2]) / 2) });
    });
    if (marker) addDot(marker, '#1f3a4a');
    this.render();
  }

  /* ---------------- camera ---------------- */

  view(name: ScanViewName) {
    const eps = 0.03;
    // Lower jaw: teeth up, so look down on them; upper jaw: teeth down, look up at them.
    const t = this.upper ? -1 : 1;
    const dirs: Record<ScanViewName, THREE.Vector3> = {
      overview: new THREE.Vector3(0.35, 0.75 * t, 1),
      front: new THREE.Vector3(0, 0.12 * t, 1),
      occlusal: new THREE.Vector3(0, t * Math.cos(eps), Math.sin(eps)),
      right: new THREE.Vector3(-1, 0.15 * t, 0.05),
      left: new THREE.Vector3(1, 0.15 * t, 0.05),
    };
    // Fit the model in height and in width (half the width when two scans are side by side).
    const aspect = ((this.display.split ? 0.5 : 1) * (this.host.clientWidth || 1)) / (this.host.clientHeight || 1);
    const dist = (this.size / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.min(1, aspect)) * 1.3;
    this.controls.target.set(0, 0, 0);
    this.camera.position.copy(dirs[name].normalize().multiplyScalar(dist));
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
    this.render();
  }

  orbit(dAzimuth: number, dPolar: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const s = new THREE.Spherical().setFromVector3(offset);
    s.theta += dAzimuth;
    s.phi = Math.min(Math.PI - 0.02, Math.max(0.02, s.phi + dPolar));
    offset.setFromSpherical(s);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
    this.render();
  }

  zoom(factor: number) {
    const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(factor);
    offset.setLength(Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, offset.length())));
    this.camera.position.copy(this.controls.target).add(offset);
    this.render();
  }

  /** Slow turn for showing the patient; stops on any interaction. Frame times are measured while it runs. */
  setSpin(on: boolean) {
    if (on === this.spinning) return;
    this.spinning = on;
    this.spinTimes = [];
    this.lastSpin = 0;
    if (on) this.spinFrame = requestAnimationFrame(this.spinStep);
    else cancelAnimationFrame(this.spinFrame);
  }

  get isSpinning() {
    return this.spinning;
  }

  private stopSpin() {
    if (!this.spinning) return;
    this.setSpin(false);
    this.host.dispatchEvent(new CustomEvent('scan-spin-stopped'));
  }

  private spinStep = (now: number) => {
    if (!this.spinning || this.disposed) return;
    if (this.lastSpin) {
      const dt = now - this.lastSpin;
      this.spinTimes.push(dt);
      if (this.spinTimes.length > 120) this.spinTimes.shift();
      this.orbit((dt / 1000) * 0.45, 0);
      const avg = this.spinTimes.reduce((s, v) => s + v, 0) / this.spinTimes.length;
      this.stats.frameMs = Math.round(avg * 10) / 10;
      this.stats.fps = Math.round(1000 / avg);
    }
    this.lastSpin = now;
    this.spinFrame = requestAnimationFrame(this.spinStep);
  };

  /** PNG of the current view on white (for a letter or the patient); no names or identifiers are drawn into it. */
  snapshot(): string {
    this.renderer.setClearColor(0xffffff, 1);
    if (this.display.split) this.renderSplit(this.display.split.left, this.display.split.right);
    else this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    this.renderer.setClearColor(0x000000, 0);
    this.render();
    return url;
  }

  dispose() {
    this.disposed = true;
    this.setSpin(false);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    for (const key of [...this.entries.keys()]) this.removeScan(key);
    clearGroup(this.outlines);
    clearGroup(this.marks);
    this.renderer.dispose();
    canvas.remove();
    this.tagLayer.remove();
    this.splitLayer.remove();
  }

  /* ---------------- picking ---------------- */

  private onPointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onPointerUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 600) return;
    const pick = this.pickAt(e.clientX, e.clientY);
    if (pick) this.cb.onPick(pick);
  };

  /** Surface point under a screen position (visible scans, honouring the cut). */
  pickAt(clientX: number, clientY: number): ScanPick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const split = this.display.split;
    const t0 = performance.now();
    let meshes = [...this.entries.values()].map((e) => e.mesh).filter((m) => m.visible);
    let ndc: THREE.Vector2;
    if (split) {
      // Each half has its own scan and the same camera at half the width.
      const right = clientX - rect.left > rect.width / 2;
      const left = rect.left + (right ? rect.width / 2 : 0);
      ndc = new THREE.Vector2(((clientX - left) / (rect.width / 2)) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      const key = right ? split.right : split.left;
      meshes = meshes.filter((m) => m.userData.key === key);
      this.camera.aspect = rect.width / 2 / rect.height;
      this.camera.updateProjectionMatrix();
    } else ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    if (split) {
      this.camera.aspect = rect.width / rect.height;
      this.camera.updateProjectionMatrix();
    }
    const hits = this.raycaster.intersectObjects(meshes, false);
    const hit = hits.find((h) => this.clip.distanceToPoint(h.point) >= 0);
    this.stats.raycastMs = Math.round((performance.now() - t0) * 10) / 10;
    this.report();
    if (!hit || !hit.face) return null;
    const mesh = hit.object as THREE.Mesh;
    const local = this.model.worldToLocal(hit.point.clone());
    // Nearest corner of the hit triangle, in the scan's own coordinates.
    const own = mesh.worldToLocal(hit.point.clone());
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    let vertex = hit.face.a;
    let best = Infinity;
    for (const v of [hit.face.a, hit.face.b, hit.face.c]) {
      const dd = (pos.getX(v) - own.x) ** 2 + (pos.getY(v) - own.y) ** 2 + (pos.getZ(v) - own.z) ** 2;
      if (dd < best) [best, vertex] = [dd, v];
    }
    return { key: mesh.userData.key as string, point: [local.x, local.y, local.z], vertex };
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
    const split = this.display.split;
    if (split) this.renderSplit(split.left, split.right);
    else this.renderer.render(this.scene, this.camera);
    this.renders++;
    // Timed only once a scan is actually drawn (the first such frame compiles the shaders).
    if (this.timeNext && [...this.entries.values()].some((e) => e.mesh.visible)) {
      this.stats.firstFrameMs = Math.round((performance.now() - t0) * 10) / 10;
      this.timeNext = false;
    }
    this.placeTags();
    this.report();
  }

  /** Same camera, two halves: the left scan on the left, the right one on the right, each with its own cut outline. */
  private renderSplit(left: string, right: string) {
    const size = this.renderer.getSize(new THREE.Vector2());
    const half = Math.floor(size.x / 2);
    this.renderer.setScissorTest(true);
    this.camera.aspect = half / size.y;
    this.camera.updateProjectionMatrix();
    [left, right].forEach((key, i) => {
      for (const [k, e] of this.entries) e.mesh.visible = k === key;
      for (const o of this.outlines.children) o.visible = o.userData.key === key;
      this.renderer.setViewport(i * half, 0, half, size.y);
      this.renderer.setScissor(i * half, 0, half, size.y);
      this.renderer.render(this.scene, this.camera);
    });
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, size.x, size.y);
    for (const [k, e] of this.entries) e.mesh.visible = this.shown(k);
    for (const o of this.outlines.children) o.visible = true;
    this.camera.aspect = size.x / size.y;
    this.camera.updateProjectionMatrix();
  }

  private placeTags() {
    if (!this.tags.length) return;
    if (this.display.split) {
      // Distances are listed in the panel; tags would sit in the wrong half.
      for (const t of this.tags) t.el.style.display = 'none';
      return;
    }
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const v = new THREE.Vector3();
    for (const t of this.tags) {
      v.copy(t.at).applyMatrix4(this.model.matrixWorld).project(this.camera);
      const hidden = v.z > 1 || v.z < -1;
      t.el.style.display = hidden ? 'none' : '';
      t.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -130%)`;
    }
  }

  private report() {
    const d = this.host.dataset;
    d.ready = this.entries.size ? 'true' : 'false';
    d.triangles = String(this.stats.triangles);
    d.firstFrameMs = String(this.stats.firstFrameMs);
    d.raycastMs = String(this.stats.raycastMs);
    d.frameMs = String(this.stats.frameMs);
    d.fps = String(this.stats.fps);
    d.renders = String(this.renders);
    d.cut = this.localClip ? 'on' : 'off';
    d.outlines = String(this.outlines.children.length);
    this.cb.onStats({ ...this.stats });
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.cb.onError('The 3D view stopped (graphics context lost). Reload the page to show it again.');
  };
}

function clearGroup(g: THREE.Group) {
  const geos = new Set<THREE.BufferGeometry>();
  for (const child of [...g.children]) {
    g.remove(child);
    const m = child as THREE.Mesh;
    if (m.geometry) geos.add(m.geometry);
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  }
  geos.forEach((x) => x.dispose());
}
