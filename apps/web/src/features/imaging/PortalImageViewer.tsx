import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Button, buttonClass, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert } from '../../components/ui/Display';
import { CheckboxField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { portalApi } from '../../data/endpoints';
import { DicomError, type DecodedImage } from './dicom';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { useLinkedPatient } from '../../pages/patient/PatientPages';
import { AnnotationLayer } from './AnnotationLayer';
import { resolveScale } from './annotations';
import { decodeFile, type LoadPhase } from './decode';
import { KIND_EXPLAINED, portalImagesApi, shareTitle, teethInWords, type PortalImage, type PortalShare, type Which } from './portalImages';
import { ORIENTATION, useStageSize } from './stage';
import { useLayer } from './useLayer';
import { cssTransform, type Size, type ViewGeometry } from './viewTransform';

/**
 * The patient's view of an image their dentist shared (Phase 4d): zoom and move (mouse, wheel, touch, keys), brightness
 * and contrast, the dentist's measurements on or off, and "before and now" with a divider or side by side. Decoded in
 * the browser like the dentist's viewer; files come only through an active share and every opening is recorded.
 */

type Mode = 'divider' | 'side';
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 12;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function PortalImageViewerPage() {
  const { shareId = '' } = useParams();
  const me = useAsync(() => portalApi.me(), []);
  const { link } = useLinkedPatient(me.data);
  const list = useAsync(() => (link ? portalImagesApi.list(link.patientId) : Promise.resolve([] as PortalShare[])), [link?.patientId]);
  const back = `/patient/images${link ? `?patient=${link.patientId}` : ''}`;
  return (
    <>
      <Link to={back} className="back-link">
        <Icon name="back" size={16} /> My images
      </Link>
      <Async state={me}>
        {() => (
          <Async state={list} loadingLabel="Loading the image" rows={3}>
            {(shares) => {
              const share = shares.find((s) => s.id === shareId);
              if (!share)
                return (
                  <EmptyState
                    icon="image"
                    title="This image is no longer shared"
                    body="Your dentist may have replaced it with a newer one. The images shared with you are listed under My images."
                    action={
                      <Link className={buttonClass('secondary')} to={back}>
                        My images
                      </Link>
                    }
                  />
                );
              return <PortalViewer key={share.id} share={share} />;
            }}
          </Async>
        )}
      </Async>
    </>
  );
}

/** Downloads (no caching, recorded by the clinic) and decodes one image of a share. */
function usePortalImage(shareId: string, which: Which, meta: PortalImage | null) {
  const [phase, setPhase] = useState<LoadPhase>({ step: 'download' });
  const [decoded, setDecoded] = useState<DecodedImage | null>(null);
  useEffect(() => {
    if (!meta) return;
    setDecoded(null);
    setPhase({ step: 'download' });
    const ctl = new AbortController();
    (async () => {
      try {
        const buffer = await portalImagesApi.download(shareId, which, (loaded, total) => setPhase({ step: 'download', loaded, total }), ctl.signal);
        setPhase({ step: 'decode' });
        const t0 = performance.now();
        const img = await decodeFile(meta, buffer);
        if (ctl.signal.aborted) return;
        setDecoded(img);
        setPhase({ step: 'ready', ms: Math.round(performance.now() - t0) });
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setPhase({ step: 'error', message: e instanceof DicomError ? e.message : errorMessage(e) });
      }
    })();
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareId, which, meta?.format]);
  return { phase, decoded };
}

/** Fits an image (turned as its orientation says) into a stage, then applies the patient's zoom and move. */
function viewFor(img: DecodedImage | null, meta: PortalImage | null, stage: Size, zoom: number, pan: { x: number; y: number }): ViewGeometry | null {
  if (!img || !meta || !stage.width || !stage.height) return null;
  const o = ORIENTATION[meta.orientation] ?? ORIENTATION[1]!;
  const sideways = o.rotation === 90 || o.rotation === 270;
  const fit = Math.min(stage.width / (sideways ? img.height : img.width), stage.height / (sideways ? img.width : img.height)) * 0.94;
  return { zoom: fit * zoom, panX: pan.x, panY: pan.y, rotation: o.rotation, flip: o.flip };
}

function PortalViewer({ share }: { share: PortalShare }) {
  const pair = share.compare !== null;
  const now = usePortalImage(share.id, 'image', share.image);
  const before = usePortalImage(share.id, 'compare', share.compare);
  const marks = useAsync(() => (share.hasMeasurements ? portalImagesApi.measurements(share.id) : Promise.resolve(null)), [share.id]);
  const [mode, setMode] = useState<Mode>('divider');
  const [divider, setDivider] = useState(0.5);
  // The patient's zoom (1: fitted) and move, shared by both images.
  const [{ zoom, x: panX, y: panY }, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const pan = { x: panX, y: panY };
  const setPan = (f: (p: { x: number; y: number }) => { x: number; y: number }) => setView((v) => ({ ...v, ...f(v) }));
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(100);
  const [showMarks, setShowMarks] = useState(true);
  const main = useStageSize<HTMLDivElement>();
  const second = useStageSize<HTMLDivElement>();
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; pinch?: number; divider?: boolean } | null>(null);

  const ready = now.phase.step === 'ready' && (!pair || before.phase.step === 'ready');
  const failed = now.phase.step === 'error' ? now.phase : pair && before.phase.step === 'error' ? before.phase : null;
  const windowOf = (img: DecodedImage | null) =>
    img ? { center: img.window.center - (brightness / 100) * img.window.width * 0.5, width: Math.max(1, (img.window.width * 100) / contrast) } : null;
  const layerNow = useLayer(now.decoded, windowOf(now.decoded), false);
  const layerBefore = useLayer(before.decoded, windowOf(before.decoded), false);

  const side = pair && mode === 'side';
  const nowStage = side ? second : main;
  const viewNow = viewFor(now.decoded, share.image, nowStage, zoom, pan);
  const viewBefore = viewFor(before.decoded, share.compare, main, zoom, pan);

  const zoomAt = (factor: number, px = 0, py = 0) => {
    setView((v) => {
      const next = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      const k = next / v.zoom;
      return { zoom: next, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  };
  const reset = () => setView({ zoom: 1, x: 0, y: 0 });
  const fromCenter = (node: HTMLElement, clientX: number, clientY: number) => {
    const r = node.getBoundingClientRect();
    return [clientX - r.left - r.width / 2, clientY - r.top - r.height / 2] as const;
  };
  const setDividerAt = (node: HTMLElement, clientX: number) => {
    const r = node.getBoundingClientRect();
    setDivider(clamp((clientX - r.left) / r.width, 0, 1));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, pinch: Math.hypot(a!.x - b!.x, a!.y - b!.y) };
    } else if (!drag.current?.divider) drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (!d) return;
    if (d.divider) return setDividerAt(e.currentTarget, e.clientX);
    if (d.pinch !== undefined && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const mid = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
      const [px, py] = fromCenter(e.currentTarget, mid.x, mid.y);
      if (d.pinch > 0) zoomAt(dist / d.pinch, px, py);
      setPan((p) => ({ x: p.x + mid.x - d.x, y: p.y + mid.y - d.y }));
      drag.current = { x: mid.x, y: mid.y, pinch: dist };
      return;
    }
    setPan((p) => ({ x: p.x + e.clientX - d.x, y: p.y + e.clientY - d.y }));
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) drag.current = null;
    else {
      const [a] = [...pointers.current.values()];
      drag.current = { x: a!.x, y: a!.y };
    }
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const [px, py] = fromCenter(e.currentTarget, e.clientX, e.clientY);
    zoomAt(Math.exp(-e.deltaY * 0.0015), px, py);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 40;
    const keys: Record<string, () => void> = {
      '+': () => zoomAt(1.25),
      '=': () => zoomAt(1.25),
      '-': () => zoomAt(0.8),
      '0': reset,
      ArrowLeft: () => setPan((p) => ({ ...p, x: p.x + step })),
      ArrowRight: () => setPan((p) => ({ ...p, x: p.x - step })),
      ArrowUp: () => setPan((p) => ({ ...p, y: p.y + step })),
      ArrowDown: () => setPan((p) => ({ ...p, y: p.y - step })),
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };
  const stageProps = {
    tabIndex: 0,
    role: 'application' as const,
    'aria-roledescription': 'image viewer',
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
    onWheel,
    onKeyDown,
    onDoubleClick: reset,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  };

  const canvas = (layer: ReturnType<typeof useLayer>, view: ViewGeometry | null, which: string) => (
    <canvas key={`${which}${layer.key}`} ref={layer.ref} className="image-canvas" style={{ transform: view ? cssTransform(view) : undefined, visibility: view && ready ? 'visible' : 'hidden' }} aria-hidden="true" />
  );
  const content = marks.status === 'success' ? marks.data?.content : null;
  const overlay =
    showMarks && content && viewNow && now.decoded ? (
      <AnnotationLayer
        content={content}
        draft={null}
        hover={null}
        view={viewNow}
        image={{ width: now.decoded.width, height: now.decoded.height }}
        stage={{ width: nowStage.width, height: nowStage.height }}
        scale={resolveScale(content, share.image.pixelSpacing)}
        selected={null}
        readOnly
        onSelect={() => undefined}
        onPointDown={() => undefined}
      />
    ) : null;
  const status = !ready && (
    <div className="image-stage__status" role={failed ? 'alert' : 'status'}>
      {failed ? (
        <Alert tone="error" title="The image cannot be shown">
          {failed.message}
        </Alert>
      ) : (
        <span>{now.phase.step === 'decode' || before.phase.step === 'decode' ? 'Preparing the image…' : 'Loading the image…'}</span>
      )}
    </div>
  );
  const chip = (text: string, where: 'left' | 'right') => <span className={cx('portal-chip', `portal-chip--${where}`)}>{text}</span>;
  const title = shareTitle(share.image);
  const label = `${title}, taken ${formatDate(share.image.takenOn)}. Drag to move, wheel or pinch to zoom, double-click to fit; keys: plus and minus zoom, 0 fit, arrows move.`;

  return (
    <div className="portal-viewer">
      <div className="portal-viewer__main">
        <h1 className="portal-viewer__title">{title}</h1>
        <p className="portal-viewer__sub">
          {share.image.kindLabel} · taken {formatDate(share.image.takenOn)}
          {share.compare ? ` · before: ${formatDate(share.compare.takenOn)}` : ''}
        </p>
        <div className="image-toolbar portal-viewer__tools" role="toolbar" aria-label="Viewing tools">
          {pair && (
            <Segmented<Mode>
              label="Show"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'divider', label: 'With a divider' },
                { value: 'side', label: 'Side by side' },
              ]}
            />
          )}
          <Button size="sm" variant="ghost" onClick={() => zoomAt(0.8)} aria-label="Zoom out" title="Zoom out (−)">
            −
          </Button>
          <output className="image-toolbar__zoom" aria-label="Zoom">
            {Math.round(zoom * 100)}%
          </output>
          <Button size="sm" variant="ghost" onClick={() => zoomAt(1.25)} aria-label="Zoom in" title="Zoom in (+)">
            +
          </Button>
          <Button size="sm" variant="ghost" onClick={reset} title="Fit (0)">
            Fit
          </Button>
        </div>
        {side ? (
          <div className="portal-panes">
            <div ref={main.ref} className="image-stage portal-stage" {...stageProps} aria-label={`Before: ${label}`} data-testid="portal-stage-before" data-phase={before.phase.step}>
              {canvas(layerBefore, viewBefore, 'b')}
              {chip(`Before · ${formatDate(share.compare!.takenOn)}`, 'left')}
              {status}
            </div>
            <div ref={second.ref} className="image-stage portal-stage" {...stageProps} aria-label={`Now: ${label}`} data-testid="portal-stage" data-phase={now.phase.step}>
              {canvas(layerNow, viewNow, 'n')}
              {overlay}
              {chip(`Now · ${formatDate(share.image.takenOn)}`, 'left')}
            </div>
          </div>
        ) : (
          <div ref={main.ref} className="image-stage portal-stage" {...stageProps} aria-label={label} data-testid="portal-stage" data-phase={ready ? 'ready' : failed ? 'error' : now.phase.step}>
            {pair && canvas(layerBefore, viewBefore, 'b')}
            <div className="compare-top" style={pair ? { clipPath: `inset(0 0 0 ${divider * 100}%)` } : undefined}>
              {canvas(layerNow, viewNow, 'n')}
              {overlay}
            </div>
            {pair && (
              <>
                {chip(`Before · ${formatDate(share.compare!.takenOn)}`, 'left')}
                {chip(`Now · ${formatDate(share.image.takenOn)}`, 'right')}
                <div
                  className="compare-divider"
                  style={{ left: `${divider * 100}%` }}
                  role="slider"
                  tabIndex={0}
                  aria-label="Divider between before and now"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(divider * 100)}
                  aria-valuetext={`${Math.round(divider * 100)}% before`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    main.node?.setPointerCapture?.(e.pointerId);
                    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                    drag.current = { x: e.clientX, y: e.clientY, divider: true };
                  }}
                  onKeyDown={(e) => {
                    const delta = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
                    if (!delta) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDivider((s) => clamp(s + delta, 0, 1));
                  }}
                >
                  <span aria-hidden="true">‹ ›</span>
                </div>
              </>
            )}
            {status}
          </div>
        )}
      </div>
      <aside className="portal-viewer__side" aria-label="About this image">
        <blockquote className="portal-image__note portal-viewer__note">
          <p>{share.note}</p>
          <footer>
            {share.dentist} · shared {formatDate(share.sharedOn)}
          </footer>
        </blockquote>
        <section>
          <h2>What you are looking at</h2>
          <p>{KIND_EXPLAINED[share.image.kind]?.text}</p>
          {share.image.teeth.length > 0 && <p>Teeth: {teethInWords(share.image.teeth)}</p>}
          {share.image.radiograph && <p className="field__hint">On an X-ray, bone, enamel and fillings look bright; softer tissue and gaps look darker.</p>}
          {pair && <p className="field__hint">Move the divider to see how it looked on {formatDate(share.compare!.takenOn)} and how it looks now. The two pictures may be taken at slightly different angles.</p>}
        </section>
        {share.hasMeasurements && (
          <section>
            <CheckboxField label="Show my dentist’s measurements" checked={showMarks} onChange={setShowMarks} />
            <p className="field__hint">Lengths and bone levels your dentist measured on this image. Ask them what the numbers mean for you.</p>
            {marks.status === 'error' && <p className="field__error">The measurements could not be loaded.</p>}
          </section>
        )}
        <section className="portal-viewer__adjust">
          <label className="adjust-slider">
            <span className="adjust-slider__head">
              <span>Brightness</span>
              <output>{brightness > 0 ? `+${brightness}` : brightness}</output>
            </span>
            <input type="range" aria-label="Brightness" min={-50} max={50} step={5} value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} />
          </label>
          <label className="adjust-slider">
            <span className="adjust-slider__head">
              <span>Contrast</span>
              <output>{contrast}%</output>
            </span>
            <input type="range" aria-label="Contrast" min={50} max={200} step={10} value={contrast} onChange={(e) => setContrast(Number(e.target.value))} />
          </label>
          <Button
            size="sm"
            variant="secondary"
            disabled={brightness === 0 && contrast === 100}
            onClick={() => {
              setBrightness(0);
              setContrast(100);
            }}
          >
            Reset brightness and contrast
          </Button>
        </section>
        <section className="portal-viewer__ask">
          <h2>Questions about it?</h2>
          <p>Ask your dentist at your next visit; they will explain what it means for you.</p>
          <Link className={buttonClass('primary', 'sm')} to="/patient/book">
            <Icon name="plus" size={16} /> Book a visit
          </Link>
        </section>
        <p className="field__hint">Shared for your information. Only you and accounts linked to your record can see it, and the clinic records when it is opened.</p>
      </aside>
    </div>
  );
}
