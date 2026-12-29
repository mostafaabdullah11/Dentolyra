import { known } from '../../i18n/text';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PatientIdentity } from '../../components/domain/Clinical';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge } from '../../components/ui/Display';
import { TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { LeaveGuard } from '../../components/ui/LeaveGuard';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { formatDate } from '../../data/dates';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { AnnotationLayer, draftHint, type Draft, type DraftTool, type PointRef } from './AnnotationLayer';
import { EMPTY_CONTENT, mergeOnto, newId, POINTS, resolveScale, sameContent, type AnnotationContent, type AnnotationItem } from './annotations';
import { decodeFile } from './decode';
import { compareCandidate, compareUrl } from './mount';
import { ORIENTATION, useStageSize } from './stage';
import { autoWindow, DicomError, type DecodedImage } from './dicom';
import { FormatGlyph, PatientCheckBadge } from './ImageLibrary';
import { AdjustPanel, MeasurePanel, type SaveState } from './ImagePanels';
import { ImageShares, ShareDialog } from './ImageShare';
import { formatBytes, imageFileUrl, imageThumbUrl, imagingApi, teethLabel, type AnnotationVersion, type PatientImage } from './imagingApi';
import { createRenderer, type Renderer, type RendererKind } from './renderer';
import { cssTransform, insideImage, screenToImage, type Pt } from './viewTransform';
import { formatInstant } from '../../data/clinicClock';
import { comma } from '../../i18n/language';

/**
 * Image viewer (Phase 4): one radiograph or photo at a time, decoded in the browser (DICOM included). Contrast
 * (window) and brightness, sharpening and gamma (drawn by WebGL2, Canvas 2D as the fallback), zoom and pan (mouse,
 * wheel, touch, keyboard), rotation, mirroring and negative. Measurements (length, angle, bone level), notes and a
 * calibration are drawn over the image and saved as numbered versions (4b). The file is fetched without caching and
 * never leaves the browser.
 */

type Phase = { step: 'download' | 'decode' | 'ready' | 'error'; loaded?: number; total?: number; message?: string; ms?: number };
type Tool = 'pan' | 'window' | 'measure';
type Panel = 'details' | 'measure' | 'adjust';
interface View {
  zoom: number;
  panX: number;
  panY: number;
  rotation: 0 | 90 | 180 | 270;
  flip: boolean;
  invert: boolean;
  center: number;
  width: number;
}
/** A finished shape that still needs words (a note) or a true length (calibration). */
type Prompt = { tool: 'arrow' | 'note' | 'calibrate'; points: Pt[] };

/** A moment (UTC from the server) in the reader's locale, like the scan viewer. */
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 16;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const SHARPEN_STEPS = [0, 0.35, 0.7];

export default function ImageViewerPage() {
  const { patientId = '', imageId = '' } = useParams();
  const list = useAsync(() => imagingApi.list(patientId), [patientId]);
  const back = `/doctor/patients/${patientId}?view=images`;
  return (
    <>
      <Link to={back} className="back-link">
        <Icon name="back" size={16} /> Patient record
      </Link>
      <Async state={list} loadingLabel="Loading the image" rows={3}>
        {({ patient, images }) => {
          const image = images.find((i) => i.id === imageId);
          if (!image)
            return (
              <EmptyState
                icon="image"
                title="This image is not in the record"
                body="It may have been removed, or the link is wrong. The patient's images are listed in the record."
                action={
                  <Link className="btn btn--secondary" to={back}>
                    Back to the images
                  </Link>
                }
              />
            );
          const teeth = teethLabel(image.teeth);
          return (
            <>
              <ImageWorkbench
                key={image.id}
                image={image}
                images={images}
                patientId={patientId}
                heading={
                  <>
                    <PatientIdentity patient={patient} />
                    <h1 className="scan-head__title">
                      {image.kindLabel}
                      {teeth && <> <span className="scan-head__teeth">{`· teeth ${teeth}`}</span></>} · <span className="nowrap">{formatDate(image.takenOn)}</span>
                    </h1>
                  </>
                }
              />
            </>
          );
        }}
      </Async>
    </>
  );
}

/** The measurements of an image: the newest saved version, the working copy and an earlier version being looked at. */
function useAnnotations(image: PatientImage) {
  const toast = useToast();
  const editable = image.format !== 'pdf';
  const history = useAsync(() => (editable ? imagingApi.annotations(image.id) : Promise.resolve(null)), [image.id]);
  const [base, setBase] = useState<AnnotationVersion | null>(null);
  const [marks, setMarks] = useState<AnnotationContent>(EMPTY_CONTENT);
  const [viewing, setViewing] = useState<AnnotationVersion | null>(null);
  const [save, setSave] = useState<SaveState>({ step: 'idle' });
  const loaded = useRef(false);

  useEffect(() => {
    if (history.status !== 'success' || loaded.current) return;
    loaded.current = true;
    const latest = history.data?.latest ?? null;
    setBase(latest);
    setMarks(latest?.content ?? EMPTY_CONTENT);
  }, [history]);

  const saved = base?.content ?? EMPTY_CONTENT;
  const dirty = !sameContent(marks, saved);

  const doSave = async (): Promise<boolean> => {
    setSave({ step: 'saving' });
    try {
      const v = await imagingApi.saveAnnotations(image.id, base?.version ?? 0, marks);
      setBase(v);
      setMarks(v.content);
      setSave({ step: 'idle' });
      history.reload();
      toast(`Measurements saved as version ${v.version}`);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.isConflict && typeof e.body?.latestVersion === 'number') {
        // Someone saved in between: show their newest version with this user's additions on top, to check and save.
        try {
          const latest = await imagingApi.annotationVersion(image.id, e.body.latestVersion);
          setMarks(mergeOnto(latest.content, saved, marks));
          setBase(latest);
          setSave({ step: 'merged', version: latest.version, author: latest.author });
          history.reload();
        } catch (inner) {
          setSave({ step: 'error', message: errorMessage(inner) });
        }
        return false;
      }
      setSave({ step: 'error', message: errorMessage(e) });
      return false;
    }
  };

  const view = async (version: number | null) => {
    if (version === null) return setViewing(null);
    try {
      setViewing(await imagingApi.annotationVersion(image.id, version));
    } catch (e) {
      toast(errorMessage(e));
    }
  };

  return {
    history: history.status === 'success' ? history.data : null,
    base,
    marks,
    setMarks: (next: AnnotationContent | ((c: AnnotationContent) => AnnotationContent)) => {
      setSave((s) => (s.step === 'error' ? { step: 'idle' } : s));
      setMarks(next);
    },
    dirty,
    save,
    doSave,
    discard: () => {
      setMarks(saved);
      setSave({ step: 'idle' });
    },
    viewing,
    view,
    restore: () => {
      if (!viewing) return;
      setMarks(viewing.content);
      setViewing(null);
    },
    shown: viewing?.content ?? marks,
  };
}

function ImageWorkbench({ image, images, patientId, heading }: { image: PatientImage; images: PatientImage[]; patientId: string; heading: ReactNode }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const stage = useStageSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const [rendererKind, setRendererKind] = useState<RendererKind | null>(null);
  // ?renderer=canvas2d forces the fallback (support and comparison); a lost GPU context also falls back.
  const [prefer, setPrefer] = useState<RendererKind>(params.get('renderer') === 'canvas2d' ? 'canvas2d' : 'webgl2');
  const [canvasKey, setCanvasKey] = useState(0);
  const [phase, setPhase] = useState<Phase>({ step: image.format === 'pdf' ? 'ready' : 'download' });
  const [decoded, setDecoded] = useState<DecodedImage | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [adjust, setAdjust] = useState({ sharpen: 0, gamma: 1 });
  const [tool, setTool] = useState<Tool>(image.radiograph ? 'window' : 'pan');
  const [panel, setPanel] = useState<Panel>('details');
  const [measureTool, setMeasureTool] = useState<DraftTool>(image.radiograph ? 'length' : 'arrow');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [renderMs, setRenderMs] = useState<number | null>(null);
  const detail = useAsync(() => imagingApi.detail(image.id), [image.id, image.version]);
  const ann = useAnnotations(image);
  // Shares of this patient's images with the portal (Phase 4d), refreshed after sharing or withdrawing.
  const shares = useAsync(() => imagingApi.shares(patientId), [patientId], { keepPrevious: true });
  const [sharing, setSharing] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; mode: Tool; pinch?: number } | null>(null);
  const dragPoint = useRef<PointRef | null>(null);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const readOnly = ann.viewing !== null;
  const sideRef = useRef<HTMLElement>(null);
  // Opening or leaving an earlier version: show the panel from the top, where the read-only notice is.
  useEffect(() => {
    sideRef.current?.scrollTo?.({ top: 0 });
  }, [ann.viewing?.version]);

  // Download and decode.
  useEffect(() => {
    if (image.format === 'pdf') return;
    if (!image.viewable) {
      setPhase({ step: 'error', message: 'The browser viewer cannot show this file (its compression is not supported). Download it to open it in the imaging software.' });
      return;
    }
    const ctl = new AbortController();
    (async () => {
      try {
        const buffer = await imagingApi.download(image.id, (loaded, total) => setPhase({ step: 'download', loaded, total }), ctl.signal);
        setPhase({ step: 'decode' });
        const t0 = performance.now();
        const img = await decodeFile(image, buffer);
        if (ctl.signal.aborted) return;
        setDecoded(img);
        setPhase({ step: 'ready', ms: Math.round(performance.now() - t0) });
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setPhase({ step: 'error', message: e instanceof DicomError ? e.message : errorMessage(e) });
      }
    })();
    return () => ctl.abort();
  }, [image]);

  const fitZoom = useCallback(
    (rotation: View['rotation'], img: DecodedImage) => {
      const sideways = rotation === 90 || rotation === 270;
      const w = sideways ? img.height : img.width;
      const h = sideways ? img.width : img.height;
      if (!stage.width || !stage.height) return 1;
      return clampZoom(Math.min(stage.width / w, stage.height / h) * 0.96);
    },
    [stage.width, stage.height],
  );

  const initialView = useCallback(
    (img: DecodedImage): View => {
      const o = ORIENTATION[image.orientation] ?? ORIENTATION[1]!;
      return { zoom: fitZoom(o.rotation, img), panX: 0, panY: 0, rotation: o.rotation, flip: o.flip, invert: img.invert, center: img.window.center, width: img.window.width };
    },
    [fitZoom, image.orientation],
  );

  // First view once the image and the stage size are known.
  useEffect(() => {
    if (decoded && !view && stage.width > 0) setView(initialView(decoded));
  }, [decoded, view, stage.width, initialView]);

  // One renderer per decoded image: the pixels go to the GPU (or into an ImageData) once.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded) return;
    const r = createRenderer(canvas, decoded, prefer);
    if (!r) {
      // A canvas that tried WebGL2 cannot give a 2D context: retry on a fresh canvas.
      if (prefer === 'webgl2') {
        setPrefer('canvas2d');
        setCanvasKey((k) => k + 1);
      } else setPhase({ step: 'error', message: 'This browser cannot draw the image.' });
      return;
    }
    renderer.current = r;
    setRendererKind(r.kind);
    const lost = (e: Event) => {
      e.preventDefault();
      renderer.current = null;
      setRendererKind(null);
      setPrefer('canvas2d');
      setCanvasKey((k) => k + 1);
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      r.dispose();
      if (renderer.current === r) renderer.current = null;
    };
  }, [decoded, prefer, canvasKey]);

  // Draw the adjustments; the transform is CSS, so zoom and pan never redraw.
  useEffect(() => {
    const r = renderer.current;
    if (!r || !view) return;
    const frame = requestAnimationFrame(() => {
      const ms = r.draw({ center: view.center, width: view.width, invert: view.invert, sharpen: adjust.sharpen, gamma: adjust.gamma });
      setRenderMs(ms);
    });
    return () => cancelAnimationFrame(frame);
  }, [rendererKind, canvasKey, view?.center, view?.width, view?.invert, adjust.sharpen, adjust.gamma]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<View> | ((v: View) => Partial<View>)) => setView((v) => (v ? { ...v, ...(typeof patch === 'function' ? patch(v) : patch) } : v));

  /** Zoom by a factor around a point given relative to the stage centre (keeps that point still). */
  const zoomAt = (factor: number, px = 0, py = 0) =>
    set((v) => {
      const zoom = clampZoom(v.zoom * factor);
      const k = zoom / v.zoom;
      return { zoom, panX: px - (px - v.panX) * k, panY: py - (py - v.panY) * k };
    });

  const size = decoded ? { width: decoded.width, height: decoded.height } : { width: 0, height: 0 };
  const stageSize = { width: stage.width, height: stage.height };
  /** The image pixel under a pointer. */
  const imagePoint = (clientX: number, clientY: number): Pt | null => {
    if (!view || !decoded || !stage.node) return null;
    const rect = stage.node.getBoundingClientRect();
    return screenToImage([clientX - rect.left, clientY - rect.top], view, size, stageSize);
  };
  const clampToImage = (p: Pt): Pt => [Math.min(size.width, Math.max(0, p[0])), Math.min(size.height, Math.max(0, p[1]))];

  const finishShape = (tool: DraftTool, points: Pt[]) => {
    setDraft(null);
    setHover(null);
    if (tool === 'arrow' || tool === 'note' || tool === 'calibrate') {
      setPrompt({ tool, points });
      return;
    }
    const item: AnnotationItem = { id: newId(), type: tool, points, tooth: tool === 'boneLevel' && image.teeth.length === 1 ? image.teeth[0]! : null };
    ann.setMarks((c) => ({ ...c, items: [...c.items, item] }));
    setSelected(item.id);
  };

  const addDraftPoint = (p: Pt) => {
    const points = [...(draft?.tool === measureTool ? draft.points : []), p];
    if (points.length >= POINTS[measureTool]) finishShape(measureTool, points);
    else setDraft({ tool: measureTool, points });
  };

  const range = decoded ? Math.max(1, decoded.max - decoded.min) : 1;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!view) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (tool === 'measure' && e.button === 0 && pointers.current.size === 1 && !readOnly) {
      const p = imagePoint(e.clientX, e.clientY);
      if (p && insideImage(p, size)) {
        setSelected(null);
        addDraftPoint(p);
        downAt.current = { x: e.clientX, y: e.clientY };
        drag.current = null;
        return;
      }
    }
    if (e.button === 0 && tool !== 'measure') setSelected(null);
    const mode: Tool = e.button === 2 ? 'window' : tool === 'measure' ? 'pan' : tool;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      setDraft(null);
      drag.current = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, mode: 'pan', pinch: Math.hypot(a!.x - b!.x, a!.y - b!.y) };
    } else drag.current = { x: e.clientX, y: e.clientY, mode };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragPoint.current) {
      const p = imagePoint(e.clientX, e.clientY);
      if (!p) return;
      const { id, index } = dragPoint.current;
      const q = clampToImage(p);
      ann.setMarks((c) =>
        id === 'calibration'
          ? c.calibration
            ? { ...c, calibration: { ...c.calibration, line: c.calibration.line.map((x, i) => (i === index ? q : x)) as [Pt, Pt], mmPerPixel: undefined } }
            : c
          : { ...c, items: c.items.map((it) => (it.id === id ? { ...it, points: it.points.map((x, i) => (i === index ? q : x)) } : it)) },
      );
      return;
    }
    if (tool === 'measure' && draft) {
      const p = imagePoint(e.clientX, e.clientY);
      setHover(p ? clampToImage(p) : null);
    }
    if (!drag.current || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (pointers.current.size === 2 && d.pinch) {
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const rect = e.currentTarget.getBoundingClientRect();
      zoomAt(dist / d.pinch, mid.x - rect.left - rect.width / 2, mid.y - rect.top - rect.height / 2);
      set((v) => ({ panX: v.panX + mid.x - d.x, panY: v.panY + mid.y - d.y }));
      drag.current = { ...d, x: mid.x, y: mid.y, pinch: dist };
      return;
    }
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    drag.current = { ...d, x: e.clientX, y: e.clientY };
    if (d.mode === 'window') {
      // Right: wider window (less contrast); down: higher centre (darker). Speed follows the data range.
      const step = range / 600;
      set((v) => ({ width: Math.max(1, v.width + dx * step * 2), center: v.center + dy * step }));
    } else set((v) => ({ panX: v.panX + dx, panY: v.panY + dy }));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Press, drag and release draws a two-point shape in one gesture.
    if (tool === 'measure' && downAt.current && draft?.points.length === 1 && POINTS[draft.tool] === 2 && Math.hypot(e.clientX - downAt.current.x, e.clientY - downAt.current.y) > 8) {
      const p = imagePoint(e.clientX, e.clientY);
      if (p) finishShape(draft.tool, [draft.points[0]!, clampToImage(p)]);
    }
    downAt.current = null;
    dragPoint.current = null;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) drag.current = null;
    else {
      const [p] = [...pointers.current.values()];
      drag.current = { x: p!.x, y: p!.y, mode: tool === 'measure' ? 'pan' : tool };
    }
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!view) return;
    const rect = e.currentTarget.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2);
  };
  const onPointDown = (ref: PointRef, e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    stage.node?.setPointerCapture(e.pointerId);
    dragPoint.current = ref;
    setSelected(ref.id);
  };

  // Wheel zoom must not scroll the page: a non-passive listener.
  useEffect(() => {
    const node = stage.node;
    if (!node) return;
    const stop = (e: globalThis.WheelEvent) => e.preventDefault();
    node.addEventListener('wheel', stop, { passive: false });
    return () => node.removeEventListener('wheel', stop);
  }, [stage.node]);

  const index = images.findIndex((i) => i.id === image.id);
  const go = (delta: number) => {
    const next = images[index + delta];
    if (next) navigate(`/doctor/patients/${patientId}/images/${next.id}`);
  };

  const presets = decoded?.grey
    ? [
        { key: 'file', label: 'From the file', window: decoded.window },
        { key: 'auto', label: 'Auto contrast', window: autoWindow(decoded) ?? decoded.window },
        { key: 'full', label: 'Full range', window: decoded.fullWindow },
      ]
    : decoded
      ? [{ key: 'file', label: 'Original', window: decoded.window }]
      : [];

  const chooseTool = (t: Tool) => {
    setTool(t);
    setDraft(null);
    if (t === 'measure') setPanel('measure');
  };
  const chooseMeasureTool = (t: DraftTool) => {
    setMeasureTool(t);
    setDraft(null);
    setTool('measure');
  };
  const removeItem = (id: string) => {
    if (id === 'calibration') ann.setMarks((c) => ({ ...c, calibration: null }));
    else ann.setMarks((c) => ({ ...c, items: c.items.filter((i) => i.id !== id) }));
    setSelected(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!view || !decoded) return;
    const step = 40;
    const actions: Record<string, () => void> = {
      '+': () => zoomAt(1.25),
      '=': () => zoomAt(1.25),
      '-': () => zoomAt(0.8),
      '0': () => set({ zoom: fitZoom(view.rotation, decoded), panX: 0, panY: 0 }),
      '1': () => set({ zoom: 1 }),
      ArrowLeft: () => set((v) => ({ panX: v.panX + step })),
      ArrowRight: () => set((v) => ({ panX: v.panX - step })),
      ArrowUp: () => set((v) => ({ panY: v.panY + step })),
      ArrowDown: () => set((v) => ({ panY: v.panY - step })),
      i: () => set((v) => ({ invert: !v.invert })),
      r: () => set((v) => ({ rotation: (((v.rotation + 90) % 360) as View['rotation']) })),
      h: () => set((v) => ({ flip: !v.flip })),
      w: () => chooseTool(tool === 'window' ? 'pan' : 'window'),
      m: () => chooseTool(tool === 'measure' ? (image.radiograph ? 'window' : 'pan') : 'measure'),
      s: () => setAdjust((a) => ({ ...a, sharpen: SHARPEN_STEPS[(SHARPEN_STEPS.findIndex((x) => x >= a.sharpen - 0.01) + 1) % SHARPEN_STEPS.length]! })),
      Escape: () => (draft ? setDraft(null) : setSelected(null)),
      Delete: () => selected && !readOnly && removeItem(selected),
      Backspace: () => selected && !readOnly && removeItem(selected),
      PageDown: () => go(1),
      PageUp: () => go(-1),
      Home: () => setView(initialView(decoded)),
    };
    const action = actions[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  };

  const spacing = image.dicom?.pixelSpacing ?? null;
  const scale = resolveScale(ann.shown, spacing);
  const zoomPct = view ? Math.round(view.zoom * 100) : 0;
  const transform = view ? cssTransform(view) : undefined;
  const measurable = image.format !== 'pdf' && phase.step !== 'error';
  const roundMs = renderMs === null ? null : Math.round(renderMs);
  const compareWith = useMemo(() => compareCandidate(image, images), [image, images]);

  return (
    <div className="image-workbench">
      <LeaveGuard when={ann.dirty} what="the measurements on this image" onSave={ann.doSave} />
      {/* What is done with the image sits beside its name; the bar on the image only changes how it is seen. */}
      <div className="scan-head">
        {heading}
        {image.format !== 'pdf' && (
          <div className="scan-head__actions">
            {compareWith && (
              <Link
                className="btn btn--secondary btn--sm"
                to={compareUrl(patientId, image, compareWith)}
                aria-label={`Compare with the ${known(compareWith.kindLabel).toLowerCase()} of ${formatDate(compareWith.takenOn)}`}
                title={`Compare with ${formatDate(compareWith.takenOn)}`}
              >
                <Icon name="compare" size={16} /> Compare
              </Link>
            )}
            <a className="btn btn--secondary btn--sm" href={imageFileUrl(image.id, true)} aria-label={`Download ${image.fileName}`}>
              <Icon name="download" size={16} /> Download
            </a>
            {image.shareable && (
              <Button size="sm" variant="secondary" icon={<Icon name="share" size={16} />} onClick={() => setSharing(true)} aria-label="Share with the patient" title="Share with the patient">
                Share
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="image-main">
        {image.format === 'pdf' ? (
          <div className="image-pdf">
            <FormatGlyph format="pdf" />
            <p>PDF documents open in the browser’s own reader.</p>
            <div className="row">
              <a className="btn btn--primary" href={imageFileUrl(image.id)} target="_blank" rel="noopener noreferrer">
                <Icon name="expand" size={16} /> Open the document
              </a>
              <a className="btn btn--secondary" href={imageFileUrl(image.id, true)}>
                <Icon name="download" size={16} /> Download
              </a>
            </div>
          </div>
        ) : (
          <>
            <div className="image-toolbar" role="toolbar" aria-label="Image tools">
              <Segmented<Tool>
                label="Drag to"
                value={tool}
                onChange={chooseTool}
                options={[
                  { value: 'window', label: image.radiograph || image.format === 'dicom' ? 'Contrast' : 'Brightness' },
                  { value: 'pan', label: 'Move' },
                  { value: 'measure', label: 'Measure' },
                ]}
              />
              <span className="image-toolbar__sep" />
              <Button size="sm" variant="ghost" onClick={() => zoomAt(0.8)} disabled={!view} aria-label="Zoom out" title="Zoom out (−)">
                −
              </Button>
              <span className="image-toolbar__zoom" aria-live="polite">
                {zoomPct}%
              </span>
              <Button size="sm" variant="ghost" onClick={() => zoomAt(1.25)} disabled={!view} aria-label="Zoom in" title="Zoom in (+)">
                +
              </Button>
              <Button size="sm" variant="ghost" onClick={() => view && decoded && set({ zoom: fitZoom(view.rotation, decoded), panX: 0, panY: 0 })} disabled={!view} title="Fit (0)">
                Fit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => set({ zoom: 1 })} disabled={!view} title="Actual pixels (1)">
                1:1
              </Button>
              <span className="image-toolbar__sep" />
              <Button size="sm" variant="ghost" icon={<Icon name="rotate" size={16} />} onClick={() => set((v) => ({ rotation: (((v.rotation + 90) % 360) as View['rotation']) }))} disabled={!view} aria-label="Rotate 90°" title="Rotate (R)" />
              <Button size="sm" variant="ghost" icon={<Icon name="flip" size={16} />} onClick={() => set((v) => ({ flip: !v.flip }))} disabled={!view} aria-label="Mirror" aria-pressed={view?.flip ?? false} title="Mirror (H)" />
              <Button size="sm" variant={view?.invert ? 'secondary' : 'ghost'} onClick={() => set((v) => ({ invert: !v.invert }))} disabled={!view} aria-pressed={view?.invert ?? false} title="Negative (I)">
                Negative
              </Button>
              {presets.length > 1 && (
                <label className="image-toolbar__preset">
                  <span className="visually-hidden">Contrast preset</span>
                  <select
                    className="input input--sm"
                    value=""
                    onChange={(e) => {
                      const p = presets.find((x) => x.key === e.target.value);
                      if (p) set({ center: p.window.center, width: p.window.width });
                    }}
                    disabled={!view}
                  >
                    <option value="">Preset…</option>
                    {presets.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <Button
                size="sm"
                variant="ghost"
                icon={<Icon name="reset" size={16} />}
                onClick={() => {
                  if (!decoded) return;
                  setView(initialView(decoded));
                  setAdjust({ sharpen: 0, gamma: 1 });
                }}
                disabled={!view}
                aria-label="Reset"
                title="Reset (Home)"
              />
            </div>
            <div
              ref={stage.ref}
              className={cx('image-stage', `is-${tool}`, view && view.zoom >= 3 && 'is-pixelated')}
              tabIndex={0}
              role="application"
              aria-roledescription="image viewer"
              aria-label={`${image.kindLabel} of ${formatDate(image.takenOn)}. Drag to ${tool === 'window' ? 'change contrast' : tool === 'measure' ? 'measure: click to place points' : 'move'}; wheel or pinch to zoom; keys: plus and minus zoom, 0 fit, R rotate, H mirror, I negative, S sharpen, W and M switch the drag tool, Escape cancels, Delete removes the selected measurement, Page Up and Down other images.`}
              data-testid="image-stage"
              data-phase={phase.step}
              data-decode-ms={phase.ms}
              data-render-ms={roundMs ?? undefined}
              data-render-us={renderMs === null ? undefined : Math.round(renderMs * 1000)}
              data-renderer={rendererKind ?? undefined}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={() => setHover(null)}
              onWheel={onWheel}
              onDoubleClick={() => tool !== 'measure' && view && decoded && set(Math.abs(view.zoom - fitZoom(view.rotation, decoded)) < 0.01 ? { zoom: 1 } : { zoom: fitZoom(view.rotation, decoded), panX: 0, panY: 0 })}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={onKeyDown}
            >
              <canvas key={canvasKey} ref={canvasRef} className="image-canvas" style={{ transform, visibility: view ? 'visible' : 'hidden' }} aria-hidden="true" />
              {view && decoded && (
                <AnnotationLayer
                  content={ann.shown}
                  draft={draft}
                  hover={hover}
                  view={view}
                  image={size}
                  stage={stageSize}
                  scale={scale}
                  selected={selected}
                  readOnly={readOnly}
                  onSelect={(id) => {
                    setSelected(id);
                    if (id) setPanel('measure');
                  }}
                  onPointDown={onPointDown}
                />
              )}
              {phase.step !== 'ready' && (
                <div className="image-stage__status" role={phase.step === 'error' ? 'alert' : 'status'}>
                  {phase.step === 'error' ? (
                    <Alert tone="error" title="The image cannot be shown">
                      {phase.message}
                    </Alert>
                  ) : phase.step === 'download' ? (
                    <>
                      <progress max={phase.total || 1} value={phase.loaded ?? 0} aria-label="Download progress" />
                      <span>{phase.total ? `Loading ${formatBytes(phase.loaded ?? 0)} of ${formatBytes(phase.total)}` : 'Loading…'}</span>
                    </>
                  ) : (
                    <span>Decoding…</span>
                  )}
                </div>
              )}
              {view && decoded && tool === 'measure' && !readOnly && (
                <div className="image-stage__hint" role="status" data-testid="measure-hint">
                  {draftHint(draft, draft?.tool ?? measureTool)} · Esc cancels
                </div>
              )}
              {readOnly && ann.viewing && <div className="image-stage__hint is-readonly">Version {ann.viewing.version}, read-only</div>}
              {view && decoded && scale && <ScaleBar mmPerPixel={(view.rotation === 90 || view.rotation === 270 ? scale.mmY : scale.mmX) / view.zoom} />}
              {view && decoded && (
                <div className="image-stage__readout" aria-hidden="true">
                  {decoded.grey ? `W ${Math.round(view.width)} · C ${Math.round(view.center)}` : `Contrast ${Math.round((256 / view.width) * 100)}%`}
                  {view.invert && ' · negative'}
                  {adjust.sharpen > 0 && ' · sharpened'}
                  {adjust.gamma !== 1 && ` · γ ${adjust.gamma.toFixed(2)}`}
                </div>
              )}
            </div>
          </>
        )}
        {images.length > 1 && (
          <nav className="image-strip" aria-label="Other images of this patient">
            {images.map((i) => (
              <Link key={i.id} to={`/doctor/patients/${patientId}/images/${i.id}`} className={cx('image-strip__item', i.id === image.id && 'is-current')} aria-current={i.id === image.id ? 'page' : undefined} title={`${i.kindLabel}, ${formatDate(i.takenOn)}`}>
                {i.hasThumb ? <img src={imageThumbUrl(i.id)} alt={`${i.kindLabel}${comma()}${formatDate(i.takenOn)}`} loading="lazy" /> : <FormatGlyph format={i.format} />}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <aside ref={sideRef} className="image-side" aria-label="About this image">
        {measurable && (
          <div className="image-tabs" role="tablist" aria-label="Image panels">
            {(
              [
                ['details', 'Details'],
                ['measure', `Measure${ann.shown.items.length ? ` (${ann.shown.items.length})` : ''}`],
                ['adjust', 'Adjust'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" role="tab" id={`image-tab-${key}`} aria-controls={`image-panel-${key}`} aria-selected={panel === key} className={cx('image-tab', panel === key && 'is-active')} onClick={() => setPanel(key)}>
                {label}
                {key === 'measure' && ann.dirty && <span className="image-tab__dot" aria-label="(not saved)" />}
              </button>
            ))}
          </div>
        )}
        <div role={measurable ? 'tabpanel' : undefined} id={`image-panel-${panel}`} aria-labelledby={measurable ? `image-tab-${panel}` : undefined}>
          {panel === 'measure' && measurable ? (
            <MeasurePanel
              content={ann.shown}
              scale={scale}
              tool={measureTool}
              onTool={chooseMeasureTool}
              measuring={tool === 'measure'}
              selected={selected}
              onSelect={setSelected}
              onRemove={removeItem}
              onTooth={(id, tooth) => ann.setMarks((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, tooth } : i)) }))}
              onClearCalibration={() => removeItem('calibration')}
              teeth={image.teeth}
              history={ann.history}
              base={ann.base}
              dirty={ann.dirty}
              save={ann.save}
              onSave={() => void ann.doSave()}
              onDiscard={ann.discard}
              viewing={ann.viewing}
              onView={(v) => void ann.view(v)}
              onRestore={ann.restore}
              canEdit
            />
          ) : panel === 'adjust' && measurable ? (
            <AdjustPanel
              sharpen={adjust.sharpen}
              gamma={adjust.gamma}
              onSharpen={(sharpen) => setAdjust((a) => ({ ...a, sharpen }))}
              onGamma={(gamma) => setAdjust((a) => ({ ...a, gamma }))}
              onReset={() => setAdjust({ sharpen: 0, gamma: 1 })}
              renderer={rendererKind}
              renderMs={renderMs}
              colour={!decoded?.grey}
            />
          ) : (
            <>
              <ImageInfo image={image} detail={detail.status === 'success' ? detail.data : null} phase={phase} renderMs={roundMs} decoded={decoded} />
              <ImageShares image={image} images={images} shares={shares.status === 'success' ? shares.data : null} canShare={image.shareable} onShare={() => setSharing(true)} onChanged={shares.reload} />
            </>
          )}
        </div>
      </aside>
      <ShareDialog
        open={sharing}
        onClose={() => setSharing(false)}
        image={image}
        images={images}
        measurementVersion={ann.base?.version ?? 0}
        unsavedMeasurements={ann.dirty}
        onShared={() => {
          setSharing(false);
          setPanel('details');
          shares.reload();
        }}
      />
      <ShapePrompt
        prompt={prompt}
        onCancel={() => setPrompt(null)}
        onDone={(value) => {
          if (!prompt) return;
          if (prompt.tool === 'calibrate') ann.setMarks((c) => ({ ...c, calibration: { line: [prompt.points[0]!, prompt.points[1]!], knownMm: Number(value) } }));
          else {
            const item: AnnotationItem = { id: newId(), type: prompt.tool, points: prompt.points, text: value };
            ann.setMarks((c) => ({ ...c, items: [...c.items, item] }));
            setSelected(item.id);
          }
          setPrompt(null);
          setPanel('measure');
        }}
      />
    </div>
  );
}

/** Asks for the words of a note or the true length of a calibration line. */
function ShapePrompt({ prompt, onCancel, onDone }: { prompt: Prompt | null; onCancel: () => void; onDone: (value: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setValue('');
    setError(null);
  }, [prompt]);
  const calibrate = prompt?.tool === 'calibrate';
  const submit = () => {
    const v = value.trim();
    if (calibrate) {
      const mm = Number(v.replace(',', '.'));
      if (!Number.isFinite(mm) || mm < 0.1 || mm > 300) return setError('Give the true length in millimetres, between 0.1 and 300.');
      return onDone(String(mm));
    }
    if (!v) return setError('Write the note.');
    if (v.length > 120) return setError('Keep the note under 120 characters.');
    onDone(v);
  };
  return (
    <Dialog
      open={prompt !== null}
      onClose={onCancel}
      title={calibrate ? 'Calibrate the image' : 'Add a note'}
      description={calibrate ? 'How long is the object you drew the line along? Lengths on this image will then be in millimetres.' : 'The note is shown on the image and saved with the measurements.'}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={submit}>{calibrate ? 'Calibrate' : 'Add note'}</Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextField
          label={calibrate ? 'True length (mm)' : 'Note'}
          inputMode={calibrate ? 'decimal' : 'text'}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          error={error ?? undefined}
          hint={calibrate ? 'For example 10 for a 10 mm implant, or the length of a file.' : 'Up to 120 characters.'}
          maxLength={calibrate ? 8 : 120}
          autoComplete="off"
        />
      </form>
    </Dialog>
  );
}


/** A bar of a round length (1, 2, 5, 10… mm) between about 60 and 160 screen pixels. */
function ScaleBar({ mmPerPixel }: { mmPerPixel: number }) {
  const choice = useMemo(() => {
    for (const mm of [0.5, 1, 2, 5, 10, 20, 50, 100]) {
      const px = mm / mmPerPixel;
      if (px >= 60) return { mm, px };
    }
    return { mm: 100, px: 100 / mmPerPixel };
  }, [mmPerPixel]);
  if (!Number.isFinite(choice.px) || choice.px > 400) return null;
  return (
    <div className="image-scale" aria-label={`Scale: the bar is ${choice.mm} millimetres`}>
      <span style={{ width: `${choice.px}px` }} />
      <small>{choice.mm} mm</small>
    </div>
  );
}

function ImageInfo({
  image,
  detail,
  phase,
  renderMs,
  decoded,
}: {
  image: PatientImage;
  detail: { corrections: { id: string; changedAt: string; changedBy: string; changes: string[] }[] } | null;
  phase: Phase;
  renderMs: number | null;
  decoded: DecodedImage | null;
}) {
  const teeth = teethLabel(image.teeth);
  return (
    <div className="image-info">
      <dl className="image-info__list">
        <dt>Taken</dt>
        <dd>
          {formatDate(image.takenOn)}
          {image.visitLabel && <span className="muted"> · visit of {image.visitLabel}</span>}
        </dd>
        <dt>Teeth</dt>
        <dd>{teeth || <span className="muted">Not recorded</span>}</dd>
        {image.note && (
          <>
            <dt>Note</dt>
            <dd>{image.note}</dd>
          </>
        )}
        {image.format === 'dicom' && (
          <>
            <dt>Patient in file</dt>
            <dd>
              {image.patientCheck === 'match' ? (
                <Badge tone="success">Matches this patient</Badge>
              ) : (
                <PatientCheckBadge image={image} />
              )}
              {image.patientCheck === 'confirmed' && image.mismatchReason && <p className="field__hint">Reason given: {image.mismatchReason}</p>}
            </dd>
          </>
        )}
        <dt>File</dt>
        <dd>
          <span className="image-info__file">{image.fileName}</span>
          <span className="field__hint">
            {image.format === 'dicom' ? `DICOM${image.dicom?.syntaxName ? ` · ${image.dicom.syntaxName}` : ''}` : image.format.toUpperCase()} · {formatBytes(image.sizeBytes)}
            {image.width && image.height ? ` · ${image.width} × ${image.height} px` : ''}
            {image.dicom?.bitsStored ? ` · ${image.dicom.bitsStored}-bit` : ''}
          </span>
          {image.dicom?.pixelSpacing && (
            <span className="field__hint">
              Pixel spacing {image.dicom.pixelSpacing[0]} × {image.dicom.pixelSpacing[1]} mm (from the file, at the detector)
            </span>
          )}
          {image.metadataRemoved && <span className="field__hint">Location and camera details were removed before storing.</span>}
        </dd>
        <dt>Added</dt>
        <dd>
          {image.uploadedBy} · {formatInstant(image.uploadedAt)}
        </dd>
      </dl>
      {phase.step === 'ready' && decoded && (
        <p className="field__hint" data-testid="image-perf">
          Decoded in {phase.ms} ms{renderMs !== null ? ` · drawn in ${renderMs} ms` : ''} · {decoded.width} × {decoded.height} px
        </p>
      )}
      {detail && detail.corrections.length > 0 && (
        <section className="image-info__history">
          <h3>Corrections</h3>
          <ol>
            {detail.corrections.map((c) => (
              <li key={c.id}>
                <span className="field__hint">
                  {formatInstant(c.changedAt)} · {c.changedBy}
                </span>
                <ul>
                  {c.changes.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
      <p className="field__hint">Viewing is recorded in the audit trail. The picture is for review alongside the clinical examination; it is not a diagnosis.</p>
    </div>
  );
}
