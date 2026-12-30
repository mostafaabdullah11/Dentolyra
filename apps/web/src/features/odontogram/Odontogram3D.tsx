import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button, cx } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { useFocusTrap } from '../../components/ui/useFocusTrap';
import { toothName } from '../../components/domain/ToothChart';
import { surfaceName, summarizeTooth, type ChartState } from '../chart/chartModel';
import { arrange, type Dentition, type EruptionInfo } from './layout';
import { DentalScene, conditionText, edentulousTeeth, type SceneStats, type SurfaceLetter, type ViewName } from './scene3d';

/**
 * Interactive 3D chart (Phase 3b): procedural anatomy for permanent, primary and mixed dentition, coloured from the same
 * chart state as the 2D chart. Click a surface to select tooth + surface; arrow keys move between teeth; "Show roots"
 * makes the gums translucent (roots, root fillings, implants, periapical lesions, unerupted teeth).
 * Simplified anatomy for documentation and education — not a diagnostic image.
 */

export { webglAvailable } from './webgl';

// `short` is shown on phones; the accessible name stays the full label (it contains the short text).
const VIEWS: { value: ViewName; label: string; short: string }[] = [
  { value: 'front', label: 'Front', short: 'Front' },
  { value: 'right', label: 'Right', short: 'Right' },
  { value: 'left', label: 'Left', short: 'Left' },
  { value: 'upper', label: 'Upper arch', short: 'Upper' },
  { value: 'lower', label: 'Lower arch', short: 'Lower' },
];

const DENTITION_TEXT: Record<Dentition, string> = { permanent: 'adult teeth', primary: 'primary (baby) teeth', mixed: 'mixed dentition' };

export default function Odontogram3D({
  selected,
  onSelect,
  state,
  onError,
  dentition = 'permanent',
  ageYears,
}: {
  selected: number;
  /** A tooth was chosen; `surface` is set when a crown surface was clicked. */
  onSelect: (tooth: number, surface?: SurfaceLetter) => void;
  /** Unified chart state (same as the 2D chart). */
  state: ChartState;
  onError: (message: string) => void;
  dentition?: Dentition;
  /** Age at the date shown; used for the mixed dentition (which teeth have erupted). */
  ageYears?: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<DentalScene | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const [hover, setHover] = useState<{ tooth: number; surface: SurfaceLetter | null } | null>(null);
  const [view, setView] = useState<ViewName>('front');
  const [xray, setXray] = useState(false);
  const [labels, setLabels] = useState(true);
  const [open, setOpen] = useState(0);
  const [turntable, setTurntable] = useState(false);
  const [full, setFull] = useState(false);
  const [pseudoFull, setPseudoFull] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const coarse = useMemo(() => !!window.matchMedia?.('(pointer: coarse)').matches, []);

  const info = useMemo<EruptionInfo>(() => {
    const absent = new Set<number>();
    const unerupted = new Set<number>();
    const present = new Set<number>();
    for (const [tooth, list] of state) {
      const s = summarizeTooth(list);
      if (s.absent && !s.implant) absent.add(tooth);
      else if (s.unerupted) unerupted.add(tooth);
      else if (list.some((a) => a.status !== 'planned')) present.add(tooth);
    }
    return { absent, unerupted, present, ageYears };
  }, [state, ageYears]);
  const infoKey = `${[...info.absent!].sort()}|${[...info.unerupted!].sort()}|${[...info.present!].sort()}|${ageYears ?? ''}`;
  // Recomputed only when the eruption facts change (infoKey), not on every chart edit.
  const arrangement = useMemo(() => arrange(dentition, info), [dentition, infoKey]);
  const edentulous = useMemo(() => edentulousTeeth(state), [state]);
  const edentulousKey = [...edentulous].sort().join(',');

  // Create the scene once.
  useEffect(() => {
    const host = hostRef.current!;
    let scene: DentalScene;
    try {
      scene = new DentalScene(host, {
        onHover: (tooth, surface) => setHover((h) => (h?.tooth === tooth && h?.surface === surface ? h : tooth ? { tooth, surface } : null)),
        onPick: (tooth, surface) => onSelectRef.current(tooth, surface ?? undefined),
        onError,
        onStats: (s: SceneStats) => {
          host.dataset.buildMs = String(s.buildMs);
          host.dataset.triangles = String(s.triangles);
          host.dataset.calls = String(s.calls);
          host.dataset.firstFrameMs = String(s.firstFrameMs);
          host.dataset.frameMs = String(s.frameMs);
          host.dataset.fps = String(s.fps);
          host.dataset.gpu = s.gpu;
          host.dataset.ready = 'true';
        },
      });
    } catch {
      onError('3D graphics are not available on this device.');
      return;
    }
    sceneRef.current = scene;
    return () => {
      sceneRef.current = null;
      scene.dispose();
    };
  }, [onError]);

  useEffect(() => {
    sceneRef.current?.setArrangement(arrangement, edentulous);
  }, [arrangement, edentulousKey]);

  useEffect(() => {
    sceneRef.current?.paint(state, selected, hover);
  }, [state, selected, hover, arrangement]);

  useEffect(() => sceneRef.current?.setXray(xray), [xray]);
  useEffect(() => sceneRef.current?.setLabels(labels), [labels]);
  useEffect(() => sceneRef.current?.setOpen(open / 100), [open]);
  useEffect(() => sceneRef.current?.setTurntable(turntable), [turntable]);

  // Fullscreen (with a CSS fallback where the Fullscreen API is missing, e.g. some tablets).
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => {
    if (!pseudoFull) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setPseudoFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pseudoFull]);
  const toggleFull = useCallback(async () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) return void (await document.exitFullscreen().catch(() => undefined));
    if (pseudoFull) return setPseudoFull(false);
    if (el.requestFullscreen && document.fullscreenEnabled) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        /* fall back to the CSS overlay */
      }
    }
    setPseudoFull(true);
  }, [pseudoFull]);
  const isFull = full || pseudoFull;
  useFocusTrap(wrapRef, pseudoFull);

  const describeTooth = useCallback((tooth: number) => `${toothName(tooth)}: ${conditionText(state.get(tooth) ?? []) || 'no findings'}`, [state]);

  // Keyboard: arrows move along / across the arches (screen order), Enter zooms to the tooth.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const visible = arrangement.teeth.filter((t) => t.erupted || xray);
    const current = visible.find((t) => t.tooth === selected) ?? visible.find((t) => t.arch === 'upper')!;
    const pick = (tooth: number) => {
      onSelect(tooth);
      setAnnouncement(describeTooth(tooth));
    };
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const row = visible.filter((t) => t.arch === current.arch).sort((a, b) => a.x - b.x);
        const i = row.findIndex((t) => t.tooth === current.tooth);
        const next = row[Math.min(row.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))];
        if (next) pick(next.tooth);
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        const arch = e.key === 'ArrowUp' ? 'upper' : 'lower';
        const row = visible.filter((t) => t.arch === arch);
        const next = row.sort((a, b) => Math.abs(a.x - current.x) - Math.abs(b.x - current.x))[0];
        if (next) pick(next.tooth);
        break;
      }
      case 'Enter':
      case ' ':
        sceneRef.current?.focus(selected);
        setAnnouncement(`Zoomed to ${describeTooth(selected)}`);
        break;
      case '+':
      case '=':
        sceneRef.current?.zoom(0.8);
        break;
      case '-':
        sceneRef.current?.zoom(1.25);
        break;
      case 'Home':
        sceneRef.current?.reset();
        setView('front');
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const chooseView = (v: ViewName) => {
    setView(v);
    sceneRef.current?.view(v);
  };

  const hint = hover
    ? `${toothName(hover.tooth)}${hover.surface ? ` · ${surfaceName(hover.tooth, hover.surface)} surface` : ''}${state.get(hover.tooth)?.length ? ` — ${conditionText(state.get(hover.tooth)!)}` : ''}`
    : coarse
      ? 'Drag to rotate · pinch to zoom · tap a tooth (double-tap zooms in)'
      : 'Drag to rotate · scroll to zoom · right-drag to pan · click a surface to select it';

  return (
    <div ref={wrapRef} className={cx('odo3d', isFull && 'odo3d--full', pseudoFull && 'odo3d--overlay')}>
      <div className="odo3d__stage">
        <div className="odo3d__viewport">
          <div
            ref={hostRef}
            className="odo3d__canvas"
            tabIndex={0}
            role="application"
            aria-roledescription="3D dental model"
            aria-label={`3D model of the ${DENTITION_TEXT[dentition]}. Selected: ${toothName(selected)}. Arrow keys choose a tooth, Enter zooms to it, plus and minus zoom.`}
            onKeyDown={onKeyDown}
          />
          <div className="odo3d__hint" aria-hidden="true">
            {hint}
          </div>
        </div>
        <div className="odo3d__views" role="group" aria-label="Camera view">
          {VIEWS.map((v) => (
            <button key={v.value} type="button" aria-label={v.label} aria-pressed={view === v.value} onClick={() => chooseView(v.value)}>
              <span className="odo3d__view-long">{v.label}</span>
              <span className="odo3d__view-short">{v.short}</span>
            </button>
          ))}
        </div>
        {isFull && (
          <div className="odo3d__info" aria-live="polite">
            <strong>{toothName(selected)}</strong>
            <span>{conditionText(state.get(selected) ?? []) || 'No findings recorded.'}</span>
          </div>
        )}
      </div>
      {!isFull && (
        <div className="odo3d__selection">
          <bdi className="odo3d__number">{selected}</bdi>
          <div>
            <strong>{toothName(selected)}</strong>
            <p>{conditionText(state.get(selected) ?? []) || 'No findings recorded.'}</p>
          </div>
        </div>
      )}
      <div className="odo3d__tools">
        <div className="odo3d__toggles">
          <Button variant="secondary" size="sm" aria-pressed={xray} onClick={() => setXray((x) => !x)}>
            Show roots
          </Button>
          <Button variant="secondary" size="sm" aria-pressed={labels} onClick={() => setLabels((x) => !x)}>
            Numbers
          </Button>
          <Button variant="secondary" size="sm" aria-pressed={turntable} icon={<Icon name="rotate" size={16} />} onClick={() => setTurntable((x) => !x)}>
            Turntable
          </Button>
          <label className="odo3d__slider">
            <span>Open mouth</span>
            <input type="range" min={0} max={100} step={5} value={open} onChange={(e) => setOpen(Number(e.target.value))} />
          </label>
        </div>
        <div className="odo3d__nav">
          <Button variant="secondary" size="sm" aria-label="Zoom in" onClick={() => sceneRef.current?.zoom(0.8)} icon={<Icon name="plus" size={16} />} />
          <Button variant="secondary" size="sm" aria-label="Zoom out" onClick={() => sceneRef.current?.zoom(1.25)}>
            −
          </Button>
          <Button variant="secondary" size="sm" onClick={() => sceneRef.current?.focus(selected)}>
            Focus tooth {selected}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setView('front');
              sceneRef.current?.reset();
            }}
          >
            Reset view
          </Button>
          <Button variant="secondary" size="sm" icon={<Icon name={isFull ? 'shrink' : 'expand'} size={16} />} onClick={toggleFull}>
            {isFull ? 'Exit full screen' : 'Full screen'}
          </Button>
        </div>
      </div>
      <ul className="odo3d__legend" aria-label="3D colours">
        <li><span className="odo3d__swatch odo3d__swatch--pathology" />Needs attention</li>
        <li><span className="odo3d__swatch odo3d__swatch--restoration" />Existing restoration</li>
        <li><span className="odo3d__swatch odo3d__swatch--done" />Done</li>
        <li><span className="odo3d__swatch odo3d__swatch--planned" />Planned (striped or see-through)</li>
        <li><span className="odo3d__swatch odo3d__swatch--note" />Note / watch</li>
      </ul>
      <div className="visually-hidden" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}
