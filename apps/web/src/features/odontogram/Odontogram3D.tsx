import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { LAYOUT, type ToothPlacement } from './layout';
import { summarizeTooth, type ChartState } from '../chart/chartModel';

/**
 * Interactive 3D adult odontogram (procedurally generated, per-tooth meshes, FDI-mapped).
 * Rotate / zoom / pan with mouse or touch; click a tooth to select it. Keyboard and screen-reader
 * users use the 2D chart or the tooth selector, which share the same findings.
 * Simplified anatomy for documentation — not a diagnostic image; clinical labels need dentist validation.
 */

const COLORS = {
  enamel: new THREE.Color('#f3efe6'),
  pathology: new THREE.Color('#e08a83'),
  restoration: new THREE.Color('#9fb7de'),
  done: new THREE.Color('#86cfc4'),
  planned: new THREE.Color('#f2c48a'),
  root: new THREE.Color('#e7dac2'),
  selectedGlow: new THREE.Color('#087e83'),
  hoverGlow: new THREE.Color('#3a6f86'),
};

const HOME = { position: new THREE.Vector3(0, 62, 78), target: new THREE.Vector3(0, 0, -17) };

function crownSize(p: ToothPlacement) {
  const depth = { central: 7, lateral: 6.4, canine: 8, premolar1: 9, premolar2: 9, molar1: 10.6, molar2: 10.2, molar3: 9.6 }[p.type];
  const height = { central: 10.5, lateral: 9, canine: 10, premolar1: 8.2, premolar2: 7.8, molar1: 7.4, molar2: 7, molar3: 6.6 }[p.type];
  return { w: p.width * 0.96, h: height, d: depth };
}

function buildTooth(p: ToothPlacement, rootMaterial: THREE.Material) {
  const group = new THREE.Group();
  group.userData.tooth = p.tooth;
  const dir = p.arch === 'upper' ? 1 : -1; // roots point away from the occlusal plane
  const { w, h, d } = crownSize(p);

  const crownMaterial = new THREE.MeshStandardMaterial({ color: COLORS.enamel, roughness: 0.32, metalness: 0.02 });
  const crown = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), crownMaterial);
  crown.scale.set(w / 2, h / 2, d / 2);
  crown.userData.tooth = p.tooth;
  group.add(crown);

  // Occlusal cusps for posterior teeth (helps orientation and picking).
  const cusps = p.type.startsWith('molar') ? 4 : p.type.startsWith('premolar') ? 2 : 0;
  for (let i = 0; i < cusps; i++) {
    const cusp = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), crownMaterial);
    const cx = cusps === 4 ? (i % 2 ? 1 : -1) * w * 0.22 : 0;
    const cz = cusps === 4 ? (i < 2 ? 1 : -1) * d * 0.2 : (i ? 1 : -1) * d * 0.2;
    cusp.scale.set(w * 0.2, h * 0.14, d * 0.2);
    cusp.position.set(cx, -dir * h * 0.42, cz);
    cusp.userData.tooth = p.tooth;
    group.add(cusp);
  }

  // Roots: tapered cones, length by tooth type.
  const rootLength = { central: 9, lateral: 8.5, canine: 11, premolar1: 9, premolar2: 9, molar1: 8.5, molar2: 8, molar3: 7.5 }[p.type];
  for (let i = 0; i < p.roots; i++) {
    const radius = p.roots === 1 ? Math.min(w, d) * 0.3 : Math.min(w, d) * 0.2;
    // Blunt, tapered root (apex radius > 0) reads as anatomy rather than a spike.
    const root = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.35, radius, rootLength, 14), rootMaterial);
    root.rotation.x = dir > 0 ? Math.PI : 0; // apex away from the crown
    const spread = p.roots === 1 ? 0 : 1;
    const ox = p.roots === 3 ? [-0.25, 0.25, 0][i]! * w : p.roots === 2 ? (i ? 0.22 : -0.22) * w : 0;
    const oz = p.roots === 3 ? [0.18, 0.18, -0.22][i]! * d : 0;
    root.position.set(ox, dir * (h * 0.35 + rootLength / 2), oz);
    root.rotation.z = spread * ox * 0.02 * dir;
    root.userData.tooth = p.tooth;
    group.add(root);
  }

  // Number label (always faces the camera).
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#153448';
    ctx.font = 'bold 28px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(p.tooth), 32, 34);
  }
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false }));
  label.scale.set(3.6, 3.6, 1);
  // On the outer (cheek/lip) side of the crown so neighbouring labels do not overlap.
  label.position.set(0, -dir * (h * 0.15), d / 2 + 3.2);
  label.userData.tooth = p.tooth;
  label.userData.isLabel = true;
  group.add(label);

  group.position.set(p.x, p.y, p.z);
  group.rotation.y = p.rotationY;
  return { group, crownMaterial };
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

export default function Odontogram3D({
  selected,
  onSelect,
  state,
  onError,
}: {
  selected: number;
  onSelect: (tooth: number) => void;
  /** Unified chart state (same as the 2D chart). */
  state: ChartState;
  onError: (message: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const api = useRef<{ render: () => void; reset: () => void; focus: (t: number) => void; zoom: (f: number) => void; paint: (sel: number, s: ChartState, hover?: number) => void } | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const [hovered, setHovered] = useState<number | null>(null);
  const latest = useRef({ selected, state, hovered: null as number | null });
  latest.current = { selected, state, hovered };

  useEffect(() => {
    const host = hostRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      onError('3D graphics are not available on this device.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); // cap mobile GPU cost
    renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 1, 600);
    camera.position.copy(HOME.position);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb8cfd8, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(30, 60, 80);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xdff3f7, 0.9);
    rim.position.set(-50, -20, -60);
    scene.add(rim);

    const rootMaterial = new THREE.MeshStandardMaterial({ color: COLORS.root, roughness: 0.85, transparent: true, opacity: 0.55 });
    const teeth = new Map<number, { group: THREE.Group; crownMaterial: THREE.MeshStandardMaterial }>();
    for (const p of LAYOUT) {
      const t = buildTooth(p, rootMaterial);
      teeth.set(p.tooth, t);
      scene.add(t.group);
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(HOME.target);
    controls.enableDamping = false; // render on demand only
    controls.minDistance = 30;
    controls.maxDistance = 180;
    controls.update();

    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);

    const paint = (sel: number, s: ChartState, hover?: number) => {
      teeth.forEach(({ crownMaterial, group }, tooth) => {
        const list = s.get(tooth) ?? [];
        const t = summarizeTooth(list);
        const planned = list.some((a) => a.status === 'planned');
        const done = list.some((a) => a.status === 'completed');
        const restored = list.some((a) => a.status === 'existing' && a.condition !== 'missing' && !t.pathology);
        crownMaterial.color.copy(t.pathology ? COLORS.pathology : planned ? COLORS.planned : done ? COLORS.done : restored ? COLORS.restoration : COLORS.enamel);
        // A missing or extracted tooth stays as a faint ghost so the arch keeps its shape and remains selectable.
        group.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const m = o.material as THREE.MeshStandardMaterial;
            m.transparent = t.absent || m === rootMaterial;
            m.opacity = t.absent ? 0.12 : m === rootMaterial ? 0.55 : 1;
          }
        });
        crownMaterial.emissive.copy(tooth === sel ? COLORS.selectedGlow : tooth === hover ? COLORS.hoverGlow : new THREE.Color(0));
        crownMaterial.emissiveIntensity = tooth === sel ? 0.55 : tooth === hover ? 0.25 : 0;
      });
      render();
    };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    // Click (not drag) selects a tooth.
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let down: { x: number; y: number } | null = null;
    const toothAt = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(scene.children, true).find((i) => i.object.userData.tooth);
      return hit ? (hit.object.userData.tooth as number) : null;
    };
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
        const t = toothAt(e);
        if (t) onSelectRef.current(t);
      }
      down = null;
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return;
      const t = toothAt(e);
      renderer.domElement.style.cursor = t ? 'pointer' : 'grab';
      setHovered((h) => (h === t ? h : t));
    };
    const onLeave = () => setHovered(null);
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerleave', onLeave);
    renderer.domElement.addEventListener('webglcontextlost', () => onError('The 3D view stopped working (graphics context lost).'));

    const reset = () => {
      camera.position.copy(HOME.position);
      controls.target.copy(HOME.target);
      controls.update();
    };
    const focus = (tooth: number) => {
      const p = LAYOUT.find((x) => x.tooth === tooth);
      if (!p) return;
      const target = new THREE.Vector3(p.x, p.y * 0.6, p.z);
      const offset = camera.position.clone().sub(controls.target).normalize().multiplyScalar(48);
      controls.target.copy(target);
      camera.position.copy(target.clone().add(offset));
      controls.update();
    };
    const zoom = (factor: number) => {
      const offset = camera.position.clone().sub(controls.target);
      const len = THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target.clone().add(offset.setLength(len)));
      controls.update();
    };

    api.current = { render, reset, focus, zoom, paint };
    paint(latest.current.selected, latest.current.state);

    return () => {
      api.current = null;
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
          o.geometry?.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => {
            (m as THREE.SpriteMaterial).map?.dispose();
            m.dispose();
          });
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [onError]);

  useEffect(() => {
    api.current?.paint(selected, state, hovered ?? undefined);
  }, [selected, state, hovered]);

  return (
    <div className="odo3d">
      <div ref={hostRef} className="odo3d__canvas" role="img" aria-label="3D model of the adult teeth. Use the tooth selector or the 2D chart to choose a tooth with the keyboard." />
      <div className="odo3d__hint" aria-hidden="true">
        {hovered ? `Tooth ${hovered}` : 'Drag to rotate · scroll or pinch to zoom · right-drag to pan · click a tooth to select'}
      </div>
      <div className="odo3d__tools">
        <Button variant="secondary" size="sm" aria-label="Zoom in" onClick={() => api.current?.zoom(0.8)} icon={<Icon name="plus" size={16} />} />
        <Button variant="secondary" size="sm" aria-label="Zoom out" onClick={() => api.current?.zoom(1.25)}>
          −
        </Button>
        <Button variant="secondary" size="sm" onClick={() => api.current?.focus(selected)}>
          Focus tooth {selected}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => api.current?.reset()}>
          Reset view
        </Button>
      </div>
    </div>
  );
}
