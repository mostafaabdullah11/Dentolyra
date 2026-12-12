import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PLANNED_INK, layerFill } from './sectionColors';
import { Cutaway } from './cutawayScene';
import type { LayerKind, Section, SectionState } from './sectionGeometry';

/**
 * React wrapper of the 3D cut-away (lazy-loaded with three.js). Drag or use the arrow keys to turn it, + / − to zoom,
 * Home to reset. The labelled 2D diagram next to it is the accessible equivalent.
 */

const LEGEND: { kind: LayerKind; text: string }[] = [
  { kind: 'enamel', text: 'Enamel' },
  { kind: 'dentin', text: 'Dentin' },
  { kind: 'pulp', text: 'Pulp' },
  { kind: 'inflamedPulp', text: 'Inflamed pulp' },
  { kind: 'cleanedCanal', text: 'Cleaned canals' },
  { kind: 'rootFilling', text: 'Root filling' },
  { kind: 'caries', text: 'Decay' },
  { kind: 'filling', text: 'Filling' },
  { kind: 'crown', text: 'Crown' },
  { kind: 'implant', text: 'Implant' },
  { kind: 'lesion', text: 'Inflamed area' },
  { kind: 'gum', text: 'Gum' },
  { kind: 'bone', text: 'Bone' },
];

/**
 * Legend entries for the layers in this section. The colour is the one drawn: the material's (e.g. a gold crown), or
 * the planned-work orange; existing and planned work of the same kind get separate entries.
 */
function legendItems(section: Section) {
  const out: { key: string; text: string; color: string }[] = [];
  for (const l of LEGEND) {
    const layers = section.layers.filter((x) => x.kind === l.kind);
    const existing = layers.find((x) => !x.planned);
    if (existing) out.push({ key: l.kind, text: l.text, color: layerFill(existing) });
    if (layers.some((x) => x.planned)) out.push({ key: `${l.kind}-planned`, text: `Planned ${l.text.toLowerCase()}`, color: PLANNED_INK });
  }
  return out;
}

export default function Cutaway3D({ section, state, ghost, onError }: { section: Section; state: SectionState; ghost: boolean; onError: (message: string) => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Cutaway | null>(null);
  const [failed, setFailed] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let scene: Cutaway;
    try {
      scene = new Cutaway(host, { onError: (m) => onErrorRef.current(m), onStats: () => undefined });
    } catch {
      setFailed(true);
      onErrorRef.current('The 3D cut-away could not start on this device.');
      return;
    }
    sceneRef.current = scene;
    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.update(section, state, ghost);
  }, [section, state, ghost]);

  function onKey(e: KeyboardEvent) {
    const s = sceneRef.current;
    if (!s) return;
    const step = Math.PI / 18;
    const map: Record<string, () => void> = {
      ArrowLeft: () => s.orbit(-step, 0),
      ArrowRight: () => s.orbit(step, 0),
      ArrowUp: () => s.orbit(0, -step),
      ArrowDown: () => s.orbit(0, step),
      '+': () => s.zoom(0.88),
      '=': () => s.zoom(0.88),
      '-': () => s.zoom(1.14),
      Home: () => s.resetView(),
    };
    const f = map[e.key];
    if (f) {
      e.preventDefault();
      f();
      if (e.key === 'Home') s.update(section, state, ghost);
    }
  }

  if (failed) return null;
  return (
    <div
      ref={hostRef}
      className="cutaway"
      role="img"
      tabIndex={0}
      aria-label={`3D cut-away of tooth ${section.tooth}. Arrow keys turn it, plus and minus zoom, Home resets. The diagram lists every labelled part.`}
      onKeyDown={onKey}
      data-testid="cutaway"
    >
      <ul className="cutaway__legend" aria-hidden="true">
        {legendItems(section).map((l) => (
          <li key={l.key}>
            <span className="cutaway__swatch" style={{ background: l.color }} />
            {l.text}
          </li>
        ))}
      </ul>
      <p className="cutaway__hint" aria-hidden="true">
        Drag to turn · scroll to zoom
      </p>
    </div>
  );
}
