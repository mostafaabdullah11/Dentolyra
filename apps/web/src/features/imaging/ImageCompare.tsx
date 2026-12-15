import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PatientIdentity } from '../../components/domain/Clinical';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert } from '../../components/ui/Display';
import { CheckboxField, SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { useAsync } from '../../lib/useAsync';
import { AnnotationLayer } from './AnnotationLayer';
import { resolveScale, type AnnotationContent } from './annotations';
import {
  alignedCss,
  alignFromLandmarks,
  alignmentParam,
  applyAlignment,
  defaultAlignment,
  describeAlignment,
  invertAlignment,
  matchBrightness,
  parseAlignmentParam,
  type Alignment,
  type WindowSetting,
} from './compare';
import { useDecodedImage, type LoadPhase } from './decode';
import type { DecodedImage } from './dicom';
import { imagingApi, teethLabel, type PatientImage } from './imagingApi';
import { comparable, compareUrl, inOrder } from './mount';
import { createDifferenceRenderer, createRenderer, DIFF_DARKER, DIFF_LIGHTER, type DifferenceRenderer, type Renderer, type RendererKind } from './renderer';
import { ORIENTATION, useStageSize } from './stage';
import { cssTransform, imageToScreen, screenToImage, type Pt, type ViewGeometry } from './viewTransform';

/**
 * Two images of the same teeth compared (Phase 4c): side by side with one shared zoom, overlay, swipe, and the
 * difference of two radiographs. The later film is lined up on the earlier one by two landmarks the dentist clicks;
 * until then it is matched by pixel spacing and centred, and the screen says so. Nothing is stored or altered.
 */

type Mode = 'side' | 'overlay' | 'swipe' | 'difference';
type Tool = 'window' | 'pan';
type Which = 'before' | 'after';
const MODES: Mode[] = ['side', 'overlay', 'swipe', 'difference'];
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 16;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const rgb = (c: [number, number, number]) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

function monthsApart(a: string, b: string) {
  const [ya, ma, da] = a.split('-').map(Number) as [number, number, number];
  const [yb, mb, db] = b.split('-').map(Number) as [number, number, number];
  const months = (yb - ya) * 12 + (mb - ma) - (db < da ? 1 : 0);
  if (months < 1) {
    const days = Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
    return days === 0 ? 'taken the same day' : `${days} day${days === 1 ? '' : 's'} apart`;
  }
  return months >= 24 && months % 12 === 0 ? `${months / 12} years apart` : `${months} month${months === 1 ? '' : 's'} apart`;
}

export default function ImageComparePage() {
  const { patientId = '' } = useParams();
  const [params] = useSearchParams();
  const list = useAsync(() => imagingApi.list(patientId), [patientId]);
  const back = `/doctor/patients/${patientId}?view=images`;
  return (
    <>
      <Link to={back} className="back-link">
        <Icon name="back" size={16} /> Patient record
      </Link>
      <Async state={list} loadingLabel="Loading the images" rows={3}>
        {({ patient, images }) => {
          const a = images.find((i) => i.id === params.get('before'));
          const b = images.find((i) => i.id === params.get('after'));
          if (!a || !b || a.id === b.id || !comparable(a) || !comparable(b))
            return (
              <EmptyState
                icon="image"
                title="These images cannot be compared"
                body={!a || !b ? 'One of them is no longer in the record, or the link is wrong.' : 'Choose two different X-rays or photos that the browser can show.'}
                action={
                  <Link className="btn btn--secondary" to={back}>
                    Back to the images
                  </Link>
                }
              />
            );
          const [before, after] = inOrder(a, b);
          const teeth = teethLabel([...new Set([...before.teeth, ...after.teeth])]);
          return (
            <>
              <div className="scan-head">
                <PatientIdentity patient={patient} />
                <h1 className="scan-head__title">
                  Comparing {before.kind === after.kind ? before.kindLabel : `${before.kindLabel} and ${after.kindLabel}`}
                  {teeth && ` · teeth ${teeth}`}
                </h1>
                <p className="muted compare-dates">
                  Earlier {formatDate(before.takenOn)} · later {formatDate(after.takenOn)} · {monthsApart(before.takenOn, after.takenOn)}
                </p>
              </div>
              <CompareWorkbench key={`${before.id}:${after.id}`} before={before} after={after} images={images} patientId={patientId} />
            </>
          );
        }}
      </Async>
    </>
  );
}

/** One image on its own canvas, drawn by WebGL2 when possible; adjustments redraw, the view is CSS. */
function useLayer(img: DecodedImage | null, win: WindowSetting | null, forceCpu: boolean) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [prefer, setPrefer] = useState<RendererKind>(forceCpu ? 'canvas2d' : 'webgl2');
  const [key, setKey] = useState(0);
  const renderer = useRef<Renderer | null>(null);
  const [kind, setKind] = useState<RendererKind | null>(null);
  useEffect(() => {
    if (!canvas || !img) return;
    const r = createRenderer(canvas, img, prefer);
    if (!r) {
      if (prefer === 'webgl2') {
        setPrefer('canvas2d');
        setKey((k) => k + 1);
      }
      return;
    }
    renderer.current = r;
    setKind(r.kind);
    const lost = (e: Event) => {
      e.preventDefault();
      renderer.current = null;
      setPrefer('canvas2d');
      setKey((k) => k + 1);
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      r.dispose();
      if (renderer.current === r) renderer.current = null;
    };
  }, [canvas, img, prefer]);
  useEffect(() => {
    const r = renderer.current;
    if (!r || !win || !img) return;
    const frame = requestAnimationFrame(() => r.draw({ center: win.center, width: win.width, invert: false, sharpen: 0, gamma: 1 }));
    return () => cancelAnimationFrame(frame);
  }, [kind, canvas, win?.center, win?.width, img]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref: setCanvas, key, kind };
}

function CompareWorkbench({ before, after, images, patientId }: { before: PatientImage; after: PatientImage; images: PatientImage[]; patientId: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const forceCpu = params.get('renderer') === 'canvas2d';
  const A = useDecodedImage(before);
  const B = useDecodedImage(after);
  const a = A.decoded;
  const b = B.decoded;
  const ready = !!a && !!b;
  const bothGrey = !!a?.grey && !!b?.grey;

  const requested = params.get('mode') as Mode | null;
  const [mode, setModeState] = useState<Mode>(requested && MODES.includes(requested) ? requested : 'side');
  const [tool, setTool] = useState<Tool>(before.radiograph ? 'window' : 'pan');
  const [active, setActive] = useState<Which>('after');
  const [view, setView] = useState<ViewGeometry | null>(null);
  const fitted = useRef(false);
  const [win, setWin] = useState<{ before: WindowSetting; after: WindowSetting } | null>(null);
  const [alignment, setAlignment] = useState<Alignment | null>(null);
  const [landmarks, setLandmarks] = useState<{ before: Pt[]; after: Pt[]; error?: string } | null>(null);
  const [opacity, setOpacity] = useState(0.5);
  const [swipe, setSwipe] = useState(0.5);
  const [threshold, setThreshold] = useState(0.1);
  const [matchExposure, setMatchExposure] = useState(true);
  const [showMarks, setShowMarks] = useState(false);
  const [diffMs, setDiffMs] = useState<number | null>(null);
  const [diffKind, setDiffKind] = useState<RendererKind | null>(null);

  const stageA = useStageSize<HTMLDivElement>();
  const stageB = useStageSize<HTMLDivElement>();
  const layerA = useLayer(a, win?.before ?? null, forceCpu);
  const layerB = useLayer(b, win?.after ?? null, forceCpu);
  const [diffCanvas, setDiffCanvas] = useState<HTMLCanvasElement | null>(null);
  const diff = useRef<DifferenceRenderer | null>(null);
  const drag = useRef<{ x: number; y: number; mode: Tool | 'swipe'; pane: Which | null; moved: number; pinch?: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const sizeA = useMemo(() => (a ? { width: a.width, height: a.height } : { width: 0, height: 0 }), [a]);
  const sizeB = useMemo(() => (b ? { width: b.width, height: b.height } : { width: 0, height: 0 }), [b]);
  const stage = { width: stageA.width, height: stageA.height };

  const setMode = useCallback(
    (m: Mode) => {
      setModeState(m);
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          if (m === 'side') next.delete('mode');
          else next.set('mode', m);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // First view, windows and alignment once both films are decoded.
  const orientation = (img: PatientImage) => ORIENTATION[img.orientation] ?? ORIENTATION[1]!;
  const fitZoom = useCallback(
    (rotation: ViewGeometry['rotation']) => {
      if (!a || !stage.width || !stage.height) return 1;
      const sideways = rotation === 90 || rotation === 270;
      return clampZoom(Math.min(stage.width / (sideways ? a.height : a.width), stage.height / (sideways ? a.width : a.height)) * 0.94);
    },
    [a, stage.width, stage.height],
  );
  const initialAlignment = useCallback(() => {
    if (!a || !b) return null;
    const sp = (img: PatientImage) => img.dicom?.pixelSpacing?.[0] ?? null;
    return defaultAlignment(sizeA, sizeB, sp(before), sp(after), orientation(after).rotation - orientation(before).rotation);
  }, [a, b, sizeA, sizeB, before, after]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!a || !b) return;
    setWin((w) => w ?? { before: a.window, after: b.window });
    setAlignment((al) => al ?? parseAlignmentParam(params.get('align')) ?? initialAlignment());
  }, [a, b]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (a && !view && stage.width > 0) {
      const o = orientation(before);
      fitted.current = true;
      setView({ zoom: fitZoom(o.rotation), panX: 0, panY: 0, rotation: o.rotation, flip: o.flip });
    }
  }, [a, view, stage.width, fitZoom]); // eslint-disable-line react-hooks/exhaustive-deps
  // A fitted view stays fitted when the stage changes size (side by side has half-width panes, the other modes one
  // stage); once the dentist zooms or moves, the view is theirs.
  useEffect(() => {
    if (fitted.current && stage.width > 0) setView((v) => (v ? { ...v, zoom: fitZoom(v.rotation), panX: 0, panY: 0 } : v));
  }, [stage.width, stage.height]); // eslint-disable-line react-hooks/exhaustive-deps
  // Difference needs two greyscale films; photos fall back to the overlay.
  useEffect(() => {
    if (ready && mode === 'difference' && !bothGrey) setMode('overlay');
  }, [ready, mode, bothGrey, setMode]);

  const exposure = useMemo(() => {
    if (!a || !b || !alignment || !win || !bothGrey) return { gain: 1, offset: 0, overlap: 0 };
    const fit = matchBrightness(a, b, alignment, win.before, win.after);
    return matchExposure ? fit : { gain: 1, offset: 0, overlap: fit.overlap };
  }, [a, b, alignment, win, bothGrey, matchExposure]);

  // The difference renderer holds both films; it lives only while the difference is shown.
  useEffect(() => {
    if (!diffCanvas || !a || !b || mode !== 'difference') return;
    const r = createDifferenceRenderer(diffCanvas, a, b, forceCpu ? 'canvas2d' : 'webgl2');
    diff.current = r;
    setDiffKind(r?.kind ?? null);
    return () => {
      r?.dispose();
      if (diff.current === r) diff.current = null;
    };
  }, [diffCanvas, a, b, mode, forceCpu]);
  useEffect(() => {
    const r = diff.current;
    if (!r || !alignment || !win || mode !== 'difference') return;
    const frame = requestAnimationFrame(() => setDiffMs(r.draw({ before: win.before, after: win.after, alignment, gain: exposure.gain, offset: exposure.offset, threshold })));
    return () => cancelAnimationFrame(frame);
  }, [diffKind, diffCanvas, alignment, win, exposure, threshold, mode]);

  const set = (patch: Partial<ViewGeometry> | ((v: ViewGeometry) => Partial<ViewGeometry>)) => setView((v) => (v ? { ...v, ...(typeof patch === 'function' ? patch(v) : patch) } : v));
  const fit = () => {
    if (!view) return;
    fitted.current = true;
    set({ zoom: fitZoom(view.rotation), panX: 0, panY: 0 });
  };
  const zoomAt = (factor: number, px = 0, py = 0) => {
    fitted.current = false;
    set((v) => {
      const zoom = clampZoom(v.zoom * factor);
      const k = zoom / v.zoom;
      return { zoom, panX: px - (px - v.panX) * k, panY: py - (py - v.panY) * k };
    });
  };

  /** The earlier film's pixel under a pointer in a pane (both panes show the earlier film's frame). */
  const framePoint = (node: HTMLElement, clientX: number, clientY: number): Pt | null => {
    if (!view) return null;
    const rect = node.getBoundingClientRect();
    return screenToImage([clientX - rect.left, clientY - rect.top], view, sizeA, { width: rect.width, height: rect.height });
  };

  const placeLandmark = (pane: Which, p: Pt) => {
    if (!landmarks || !alignment) return;
    const point = pane === 'before' ? p : invertAlignment(alignment, p);
    const size = pane === 'before' ? sizeA : sizeB;
    if (point[0] < 0 || point[1] < 0 || point[0] > size.width || point[1] > size.height) return;
    const next = { ...landmarks, error: undefined, [pane]: landmarks[pane].length >= 2 ? landmarks[pane] : [...landmarks[pane], point] };
    if (next.before.length === 2 && next.after.length === 2) {
      const result = alignFromLandmarks(next.before[0]!, next.before[1]!, next.after[0]!, next.after[1]!);
      if ('error' in result) {
        setLandmarks({ before: [], after: [], error: result.error });
        return;
      }
      setAlignment(result.alignment);
      setLandmarks(null);
      setParams(
        (prm) => {
          const n = new URLSearchParams(prm);
          n.set('align', alignmentParam(result.alignment));
          n.set('mode', 'overlay');
          return n;
        },
        { replace: true },
      );
      setModeState('overlay');
      return;
    }
    setLandmarks(next);
  };

  const range = (img: DecodedImage | null) => (img ? Math.max(1, img.max - img.min) : 1);
  const onPointerDown = (pane: Which | null) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!view) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // Two fingers: pinch to zoom both films about the fingers' midpoint (never a landmark click).
      const [p, q] = [...pointers.current.values()];
      drag.current = { x: (p!.x + q!.x) / 2, y: (p!.y + q!.y) / 2, mode: 'pan', pane, moved: 99, pinch: Math.hypot(p!.x - q!.x, p!.y - q!.y) };
      return;
    }
    const mode: Tool = landmarks ? 'pan' : e.button === 2 ? 'window' : tool;
    drag.current = { x: e.clientX, y: e.clientY, mode, pane, moved: 0 };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || (pointers.current.size > 0 && !pointers.current.has(e.pointerId))) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && d.pinch) {
      const [p, q] = [...pointers.current.values()];
      const mid = { x: (p!.x + q!.x) / 2, y: (p!.y + q!.y) / 2 };
      const dist = Math.hypot(p!.x - q!.x, p!.y - q!.y);
      const rect = e.currentTarget.getBoundingClientRect();
      zoomAt(dist / d.pinch, mid.x - rect.left - rect.width / 2, mid.y - rect.top - rect.height / 2);
      set((v) => ({ panX: v.panX + mid.x - d.x, panY: v.panY + mid.y - d.y }));
      drag.current = { ...d, x: mid.x, y: mid.y, pinch: dist };
      return;
    }
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    drag.current = { ...d, x: e.clientX, y: e.clientY, moved: d.moved + Math.abs(dx) + Math.abs(dy) };
    if (d.mode === 'swipe') {
      const rect = stageA.node?.getBoundingClientRect();
      if (rect) setSwipe(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
      return;
    }
    if (d.mode === 'window') {
      const target: Which = mode === 'side' && d.pane ? d.pane : active;
      const step = range(target === 'before' ? a : b) / 600;
      setWin((w) => (w ? { ...w, [target]: { width: Math.max(1, w[target].width + dx * step * 2), center: w[target].center + dy * step } } : w));
    } else {
      fitted.current = false;
      set((v) => ({ panX: v.panX + dx, panY: v.panY + dy }));
    }
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    drag.current = null;
    // A click (not a drag) while aligning places a landmark.
    if (d && landmarks && d.moved < 6 && d.pane) {
      const p = framePoint(e.currentTarget, e.clientX, e.clientY);
      if (p) placeLandmark(d.pane, p);
    }
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!view) return;
    const rect = e.currentTarget.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2);
  };
  // Wheel zoom must not scroll the page.
  useEffect(() => {
    const nodes = [stageA.node, stageB.node].filter(Boolean) as HTMLElement[];
    const stop = (ev: globalThis.WheelEvent) => ev.preventDefault();
    nodes.forEach((n) => n.addEventListener('wheel', stop, { passive: false }));
    return () => nodes.forEach((n) => n.removeEventListener('wheel', stop));
  }, [stageA.node, stageB.node]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!view) return;
    const step = 40;
    const actions: Record<string, () => void> = {
      '+': () => zoomAt(1.25),
      '=': () => zoomAt(1.25),
      '-': () => zoomAt(0.8),
      '0': fit,
      ArrowLeft: () => set((v) => ({ panX: v.panX + step })),
      ArrowRight: () => set((v) => ({ panX: v.panX - step })),
      ArrowUp: () => set((v) => ({ panY: v.panY + step })),
      ArrowDown: () => set((v) => ({ panY: v.panY - step })),
      r: () => set((v) => ({ rotation: (((v.rotation + 90) % 360) as ViewGeometry['rotation']) })),
      h: () => set((v) => ({ flip: !v.flip })),
      Escape: () => setLandmarks(null),
    };
    const action = actions[e.key];
    if (action) {
      e.preventDefault();
      if (e.key.startsWith('Arrow')) fitted.current = false;
      action();
    }
  };

  const startAligning = () => {
    setLandmarks({ before: [], after: [] });
    setModeState('side');
  };
  const resetAlignment = () => {
    setAlignment(initialAlignment());
    setLandmarks(null);
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('align');
        return n;
      },
      { replace: true },
    );
  };

  // Saved measurements of each film (read-only here), loaded when first asked for.
  const marksA = useAsync(() => (showMarks ? imagingApi.annotations(before.id) : Promise.resolve(null)), [showMarks, before.id]);
  const marksB = useAsync(() => (showMarks ? imagingApi.annotations(after.id) : Promise.resolve(null)), [showMarks, after.id]);
  const contentOf = (s: typeof marksA): AnnotationContent | null => (s.status === 'success' ? (s.data?.latest?.content ?? null) : null);

  const phase: LoadPhase['step'] = A.phase.step === 'error' || B.phase.step === 'error' ? 'error' : ready ? 'ready' : 'download';
  const shownMode: Mode = landmarks ? 'side' : mode;
  const afterTransform = view && alignment ? alignedCss(view, alignment, sizeA, sizeB) : undefined;
  const beforeTransform = view ? cssTransform(view) : undefined;
  const statusOf = (p: LoadPhase, what: string) =>
    p.step === 'error' ? (
      <Alert tone="error" title={`The ${what} cannot be shown`}>
        {p.message}
      </Alert>
    ) : p.step === 'ready' ? null : (
      <span>{p.step === 'download' ? `Loading the ${what}…` : `Decoding the ${what}…`}</span>
    );
  const loading = !ready && (
    <div className="image-stage__status" role={phase === 'error' ? 'alert' : 'status'}>
      {statusOf(A.phase, 'earlier image')}
      {statusOf(B.phase, 'later image')}
    </div>
  );
  const nextLandmark = landmarks ? (landmarks.before.length <= landmarks.after.length ? 'before' : 'after') : null;
  const landmarkHint = landmarks
    ? landmarks.before.length + landmarks.after.length === 0
      ? 'Click a landmark on the earlier image (a cusp tip, a crown margin, a root apex)'
      : nextLandmark === 'after'
        ? `Click the same point on the later image (${landmarks.after.length + 1} of 2)`
        : 'Click a second landmark on the earlier image, far from the first'
    : null;

  const marker = (pane: Which, p: Pt, i: number) => {
    if (!view) return null;
    const s = imageToScreen(pane === 'before' ? p : applyAlignment(alignment!, p), view, sizeA, pane === 'before' ? stage : { width: stageB.width, height: stageB.height });
    return (
      <g key={`${pane}${i}`} className="compare-landmark" transform={`translate(${s[0]} ${s[1]})`}>
        <circle r={9} />
        <text y={4} textAnchor="middle">
          {i + 1}
        </text>
      </g>
    );
  };

  const paneLabel = (which: Which) => (
    <span className={cx('compare-chip', `compare-chip--${which}`)}>
      {which === 'before' ? 'Earlier' : 'Later'} · {formatDate((which === 'before' ? before : after).takenOn)}
    </span>
  );

  const stageProps = (pane: Which | null) => ({
    tabIndex: 0,
    role: 'application' as const,
    'aria-roledescription': 'image comparison',
    onPointerDown: onPointerDown(pane),
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
    onWheel,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    onKeyDown,
  });

  const marks = (which: Which) => {
    const content = contentOf(which === 'before' ? marksA : marksB);
    if (!showMarks || !content || !view || !alignment) return null;
    const img = which === 'before' ? before : after;
    return (
      <AnnotationLayer
        content={content}
        draft={null}
        hover={null}
        view={view}
        image={sizeA}
        stage={which === 'before' ? stage : { width: stageB.width, height: stageB.height }}
        scale={resolveScale(content, img.dicom?.pixelSpacing ?? null)}
        selected={null}
        readOnly
        onSelect={() => undefined}
        onPointDown={() => undefined}
        place={which === 'after' ? (p) => applyAlignment(alignment, p) : undefined}
      />
    );
  };

  const choices = images.filter((i) => comparable(i) && i.radiograph === before.radiograph);
  const choose = (which: Which, id: string) => {
    const picked = images.find((i) => i.id === id);
    if (!picked) return;
    const other = which === 'before' ? after : before;
    if (picked.id === other.id) return;
    navigate(compareUrl(patientId, picked, other) + (mode !== 'side' ? `&mode=${mode}` : ''));
  };
  const optionLabel = (i: PatientImage) => `${formatDate(i.takenOn)} · ${i.kindLabel}${i.teeth.length ? ` · ${teethLabel(i.teeth)}` : ''}`;
  const spacingA = before.dicom?.pixelSpacing?.[0] ?? null;

  return (
    <div className="image-workbench compare-workbench">
      <div className="image-main">
        <div className="image-toolbar" role="toolbar" aria-label="Comparison tools">
          <Segmented<Mode>
            label="Show"
            value={shownMode}
            onChange={(m) => {
              setLandmarks(null);
              setMode(m);
            }}
            options={[
              { value: 'side', label: 'Side by side' },
              { value: 'overlay', label: 'Overlay' },
              { value: 'swipe', label: 'Swipe' },
              ...(bothGrey || !ready ? [{ value: 'difference' as Mode, label: 'Difference' }] : []),
            ]}
          />
          <span className="image-toolbar__sep" />
          <Segmented<Tool>
            label="Drag to"
            value={tool}
            onChange={setTool}
            options={[
              { value: 'window', label: before.radiograph ? 'Contrast' : 'Brightness' },
              { value: 'pan', label: 'Move' },
            ]}
          />
          <span className="image-toolbar__sep" />
          <Button size="sm" variant="ghost" onClick={() => zoomAt(0.8)} disabled={!view} aria-label="Zoom out" title="Zoom out (−)">
            −
          </Button>
          <span className="image-toolbar__zoom" aria-live="polite">
            {view ? Math.round(view.zoom * 100) : 0}%
          </span>
          <Button size="sm" variant="ghost" onClick={() => zoomAt(1.25)} disabled={!view} aria-label="Zoom in" title="Zoom in (+)">
            +
          </Button>
          <Button size="sm" variant="ghost" onClick={fit} disabled={!view} title="Fit (0)">
            Fit
          </Button>
          <Button size="sm" variant="ghost" icon={<Icon name="rotate" size={16} />} onClick={() => set((v) => ({ rotation: (((v.rotation + 90) % 360) as ViewGeometry['rotation']) }))} disabled={!view} aria-label="Rotate 90°" title="Rotate (R)" />
        </div>
        {shownMode === 'side' ? (
          <div className={cx('compare-panes', landmarks && 'is-aligning')}>
            <div
              ref={stageA.ref}
              className={cx('image-stage', 'compare-stage', landmarks ? 'is-landmark' : `is-${tool}`, nextLandmark === 'before' && 'is-next')}
              aria-label={`Earlier image, ${formatDate(before.takenOn)}. Drag to ${tool === 'window' ? 'change its contrast' : 'move both'}; wheel or pinch to zoom both.`}
              data-testid="compare-pane-before"
              data-phase={phase}
              {...stageProps('before')}
            >
              <canvas key={`a${layerA.key}`} ref={layerA.ref} className="image-canvas" style={{ transform: beforeTransform, visibility: view && ready ? 'visible' : 'hidden' }} aria-hidden="true" />
              {marks('before')}
              {landmarks && (
                <svg className="compare-landmarks" aria-hidden="true">
                  {landmarks.before.map((p, i) => marker('before', p, i))}
                </svg>
              )}
              {paneLabel('before')}
              {loading}
            </div>
            <div
              ref={stageB.ref}
              className={cx('image-stage', 'compare-stage', landmarks ? 'is-landmark' : `is-${tool}`, nextLandmark === 'after' && 'is-next')}
              aria-label={`Later image, ${formatDate(after.takenOn)}, lined up on the earlier one. Drag to ${tool === 'window' ? 'change its contrast' : 'move both'}; wheel or pinch to zoom both.`}
              data-testid="compare-pane-after"
              data-phase={phase}
              {...stageProps('after')}
            >
              <canvas key={`b${layerB.key}`} ref={layerB.ref} className="image-canvas" style={{ transform: afterTransform, visibility: view && ready && alignment ? 'visible' : 'hidden' }} aria-hidden="true" />
              {marks('after')}
              {landmarks && (
                <svg className="compare-landmarks" aria-hidden="true">
                  {landmarks.after.map((p, i) => marker('after', p, i))}
                </svg>
              )}
              {paneLabel('after')}
            </div>
            {landmarkHint && (
              <div className="image-stage__hint compare-hint" role="status" data-testid="landmark-hint">
                {landmarkHint} · Esc cancels
              </div>
            )}
          </div>
        ) : (
          <div
            ref={stageA.ref}
            className={cx('image-stage', 'compare-stage', `is-${tool}`)}
            aria-label={`Earlier and later image ${shownMode === 'difference' ? 'subtracted' : shownMode === 'swipe' ? 'with a divider' : 'overlaid'}. Drag to ${tool === 'window' ? `change the contrast of the ${active === 'before' ? 'earlier' : 'later'} image` : 'move'}; wheel or pinch to zoom.`}
            data-testid="compare-stage"
            data-phase={phase}
            data-mode={shownMode}
            data-alignment={alignment?.source}
            data-render-ms={shownMode === 'difference' && diffMs !== null ? Math.round(diffMs) : undefined}
            data-render-us={shownMode === 'difference' && diffMs !== null ? Math.round(diffMs * 1000) : undefined}
            data-renderer={shownMode === 'difference' ? (diffKind ?? undefined) : (layerA.kind ?? undefined)}
            {...stageProps(null)}
          >
            {shownMode === 'difference' ? (
              <canvas ref={setDiffCanvas} className="image-canvas" style={{ transform: beforeTransform, visibility: view && ready ? 'visible' : 'hidden' }} aria-hidden="true" />
            ) : (
              <>
                <canvas key={`a${layerA.key}`} ref={layerA.ref} className="image-canvas" style={{ transform: beforeTransform, visibility: view && ready ? 'visible' : 'hidden' }} aria-hidden="true" />
                <div className="compare-top" style={shownMode === 'swipe' ? { clipPath: `inset(0 0 0 ${swipe * 100}%)` } : { opacity }}>
                  <canvas key={`b${layerB.key}`} ref={layerB.ref} className="image-canvas" style={{ transform: afterTransform, visibility: view && ready && alignment ? 'visible' : 'hidden' }} aria-hidden="true" />
                </div>
                {shownMode === 'swipe' && (
                  <div
                    className="compare-divider"
                    style={{ left: `${swipe * 100}%` }}
                    role="slider"
                    tabIndex={0}
                    aria-label="Divider between the earlier and later image"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(swipe * 100)}
                    aria-valuetext={`${Math.round(swipe * 100)}% earlier image`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      stageA.node?.setPointerCapture(e.pointerId);
                      drag.current = { x: e.clientX, y: e.clientY, mode: 'swipe', pane: null, moved: 0 };
                    }}
                    onKeyDown={(e) => {
                      const delta = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
                      if (!delta) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setSwipe((s) => Math.min(1, Math.max(0, s + delta)));
                    }}
                  >
                    <span aria-hidden="true">‹ ›</span>
                  </div>
                )}
              </>
            )}
            {shownMode !== 'difference' && (
              <>
                {paneLabel('before')}
                <span className={cx('compare-chip', 'compare-chip--after', 'is-right')}>
                  Later · {formatDate(after.takenOn)}
                </span>
              </>
            )}
            {shownMode === 'difference' && <span className="compare-chip compare-chip--before">Earlier film in grey · changes in colour</span>}
            {loading}
          </div>
        )}
      </div>

      <aside className="image-side compare-side" aria-label="About this comparison">
        <section className="compare-films">
          <h2 className="visually-hidden">The two images</h2>
          <SelectField label="Earlier image" value={before.id} onChange={(e) => choose('before', e.target.value)} options={choices.filter((i) => i.id !== after.id).map((i) => ({ value: i.id, label: optionLabel(i) }))} />
          <SelectField label="Later image" value={after.id} onChange={(e) => choose('after', e.target.value)} options={choices.filter((i) => i.id !== before.id).map((i) => ({ value: i.id, label: optionLabel(i) }))} />
          <div className="row compare-open">
            <Link className="btn btn--ghost btn--sm" to={`/doctor/patients/${patientId}/images/${before.id}`}>
              Open earlier
            </Link>
            <Link className="btn btn--ghost btn--sm" to={`/doctor/patients/${patientId}/images/${after.id}`}>
              Open later
            </Link>
          </div>
        </section>

        <section className="compare-section" aria-labelledby="compare-align">
          <h3 id="compare-align">Lining up</h3>
          {landmarks ? (
            <>
              <p className="field__hint">
                Click the same two points on each image, in the same order. Points far apart (a cusp tip and a root apex) line up best. Dragging still moves both images.
              </p>
              {landmarks.error && <Alert tone="warning">{landmarks.error}</Alert>}
              <Button size="sm" variant="secondary" onClick={() => setLandmarks(null)}>
                Cancel lining up
              </Button>
            </>
          ) : (
            <>
              <p data-testid="alignment-status" className={cx('compare-align', alignment?.source === 'landmarks' ? 'is-aligned' : 'is-rough')}>
                {!alignment
                  ? 'Waiting for the images…'
                  : alignment.source === 'landmarks'
                    ? `Lined up on two landmarks: ${describeAlignment(alignment, sizeA, sizeB, spacingA)}.`
                    : alignment.source === 'spacing'
                      ? 'Not lined up yet: the later image is shown at the same size (from both files’ pixel spacing) and centred.'
                      : 'Not lined up yet: the later image is scaled to the same height and centred.'}
              </p>
              <div className="row">
                <Button size="sm" onClick={startAligning} disabled={!ready}>
                  {alignment?.source === 'landmarks' ? 'Line up again' : 'Line up by two landmarks'}
                </Button>
                {alignment?.source === 'landmarks' && (
                  <Button size="sm" variant="ghost" onClick={resetAlignment}>
                    Undo lining up
                  </Button>
                )}
              </div>
            </>
          )}
        </section>

        {shownMode === 'overlay' && (
          <label className="adjust-slider compare-section">
            <span className="adjust-slider__head">
              <span>Later image</span>
              <output>{Math.round(opacity * 100)}%</output>
            </span>
            <input type="range" aria-label="Later image opacity" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
            <small className="field__hint">0% shows only the earlier image, 100% only the later one.</small>
          </label>
        )}
        {shownMode === 'swipe' && <p className="field__hint compare-section">Drag the divider (or focus it and use the arrow keys): the earlier image is on the left, the later one on the right.</p>}
        {shownMode === 'difference' && (
          <section className="compare-section" aria-labelledby="compare-diff">
            <h3 id="compare-diff">Difference</h3>
            <ul className="compare-legend" aria-label="Colours">
              <li>
                <span className="compare-swatch" style={{ background: rgb(DIFF_LIGHTER) }} /> Lighter in the later image
              </li>
              <li>
                <span className="compare-swatch" style={{ background: rgb(DIFF_DARKER) }} /> Darker in the later image
              </li>
              <li>
                <span className="compare-swatch compare-swatch--dim" /> Not covered by the later image
              </li>
            </ul>
            <label className="adjust-slider">
              <span className="adjust-slider__head">
                <span>Smallest change shown</span>
                <output>{Math.round(threshold * 100)}%</output>
              </span>
              <input type="range" aria-label="Smallest change shown" min={0.03} max={0.3} step={0.01} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
            </label>
            <CheckboxField label="Match the brightness of the two images" checked={matchExposure} onChange={setMatchExposure} />
            <p className="field__hint" data-testid="exposure-info">
              {matchExposure && (exposure.gain !== 1 || exposure.offset !== 0)
                ? `Later image adjusted by × ${exposure.gain.toFixed(2)} ${exposure.offset >= 0 ? '+' : '−'} ${Math.abs(exposure.offset * 100).toFixed(1)}% over the ${Math.round(exposure.overlap * 100)}% of the area both cover.`
                : `The two images share ${Math.round(exposure.overlap * 100)}% of the area.`}
            </p>
            {alignment?.source !== 'landmarks' && (
              <Alert tone="warning" title="Line the images up first">
                Without lining up, the difference mostly shows how the films were placed.
              </Alert>
            )}
            <p className="field__hint" data-testid="diff-info">
              {diffKind === 'webgl2' ? 'Drawn by the graphics card (WebGL2)' : diffKind === 'canvas2d' ? 'Drawn by the processor (Canvas 2D)' : 'Not drawn yet'}
              {diffMs !== null && diffKind ? ` · ${diffMs < 10 ? diffMs.toFixed(1) : Math.round(diffMs)} ms` : ''}
            </p>
          </section>
        )}
        {shownMode !== 'side' && tool === 'window' && (
          <Segmented<Which>
            label="Contrast of"
            value={active}
            onChange={setActive}
            options={[
              { value: 'before', label: 'Earlier' },
              { value: 'after', label: 'Later' },
            ]}
          />
        )}
        {shownMode === 'side' && !landmarks && <CheckboxField label="Show saved measurements" checked={showMarks} onChange={setShowMarks} />}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            if (!a || !b) return;
            setWin({ before: a.window, after: b.window });
            const o = orientation(before);
            fitted.current = true;
            setView({ zoom: fitZoom(o.rotation), panX: 0, panY: 0, rotation: o.rotation, flip: o.flip });
          }}
          disabled={!ready}
        >
          Reset contrast and view
        </Button>
        <p className="field__hint">
          Differences between two films also come from the angle of the beam, the position of the sensor and the exposure, not only from the teeth. The comparison is for the dentist’s review alongside the examination; it is not a diagnosis.
        </p>
      </aside>
    </div>
  );
}
