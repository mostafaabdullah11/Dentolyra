import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PatientIdentity } from '../../components/domain/Clinical';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge } from '../../components/ui/Display';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { autoWindow, decodeDicom, DicomError, parseDicom, renderWindow, type DecodedImage } from './dicom';
import { FormatGlyph, PatientCheckBadge } from './ImageLibrary';
import { formatBytes, imageFileUrl, imageThumbUrl, imagingApi, teethLabel, type PatientImage } from './imagingApi';

/**
 * Image viewer (Phase 4): one radiograph or photo at a time, decoded in the browser (DICOM included). Contrast
 * (window) and brightness, zoom and pan (mouse, wheel, touch, keyboard), rotation, mirroring and negative. A scale bar
 * appears when the file gives its pixel spacing. The file is fetched without caching and never leaves the browser.
 */

type Phase = { step: 'download' | 'decode' | 'ready' | 'error'; loaded?: number; total?: number; message?: string; ms?: number };
type Tool = 'pan' | 'window';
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

/** EXIF orientation → rotation (clockwise) and mirroring applied before it. */
const ORIENTATION: Record<number, { rotation: View['rotation']; flip: boolean }> = {
  1: { rotation: 0, flip: false },
  2: { rotation: 0, flip: true },
  3: { rotation: 180, flip: false },
  4: { rotation: 180, flip: true },
  5: { rotation: 90, flip: true },
  6: { rotation: 90, flip: false },
  7: { rotation: 270, flip: true },
  8: { rotation: 270, flip: false },
};
/** A moment (UTC from the server) in the reader's locale, like the scan viewer. */
const stamp = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 16;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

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
              <div className="scan-head">
                <PatientIdentity patient={patient} />
                <h1 className="scan-head__title">
                  {image.kindLabel}
                  {teeth && ` · teeth ${teeth}`} · {formatDate(image.takenOn)}
                </h1>
              </div>
              <ImageWorkbench key={image.id} image={image} images={images} patientId={patientId} />
            </>
          );
        }}
      </Async>
    </>
  );
}

async function decodeFile(image: PatientImage, buffer: ArrayBuffer): Promise<DecodedImage> {
  if (image.format === 'dicom') return decodeDicom(buffer, parseDicom(buffer));
  if (typeof createImageBitmap !== 'function') throw new Error('This browser cannot show images.');
  const bitmap = await createImageBitmap(new Blob([buffer], { type: image.mediaType }));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser cannot draw the image.');
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    return { width: bitmap.width, height: bitmap.height, grey: null, rgba, min: 0, max: 255, window: { center: 127.5, width: 256 }, fullWindow: { center: 127.5, width: 256 }, invert: false };
  } finally {
    bitmap.close();
  }
}

function useStageSize<T extends HTMLElement>() {
  const [node, setNode] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [node]);
  return { ref: setNode, node, ...size };
}

function ImageWorkbench({ image, images, patientId }: { image: PatientImage; images: PatientImage[]; patientId: string }) {
  const navigate = useNavigate();
  const stage = useStageSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>({ step: image.format === 'pdf' ? 'ready' : 'download' });
  const [decoded, setDecoded] = useState<DecodedImage | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [tool, setTool] = useState<Tool>(image.radiograph ? 'window' : 'pan');
  const [renderMs, setRenderMs] = useState<number | null>(null);
  const detail = useAsync(() => imagingApi.detail(image.id), [image.id, image.version]);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; mode: Tool; pinch?: number } | null>(null);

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

  // Draw (window, invert) into the canvas; the transform is CSS (GPU), so zoom and pan never redraw.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded || !view) return;
    const frame = requestAnimationFrame(() => {
      const t0 = performance.now();
      if (canvas.width !== decoded.width) canvas.width = decoded.width;
      if (canvas.height !== decoded.height) canvas.height = decoded.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const data = ctx.createImageData(decoded.width, decoded.height);
      renderWindow(decoded, view.center, view.width, view.invert, data.data);
      ctx.putImageData(data, 0, 0);
      setRenderMs(Math.round(performance.now() - t0));
    });
    return () => cancelAnimationFrame(frame);
  }, [decoded, view?.center, view?.width, view?.invert]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<View> | ((v: View) => Partial<View>)) => setView((v) => (v ? { ...v, ...(typeof patch === 'function' ? patch(v) : patch) } : v));

  /** Zoom by a factor around a point given relative to the stage centre (keeps that point still). */
  const zoomAt = (factor: number, px = 0, py = 0) =>
    set((v) => {
      const zoom = clampZoom(v.zoom * factor);
      const k = zoom / v.zoom;
      return { zoom, panX: px - (px - v.panX) * k, panY: py - (py - v.panY) * k };
    });

  const range = decoded ? Math.max(1, decoded.max - decoded.min) : 1;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!view) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const mode: Tool = e.button === 2 ? 'window' : tool;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, mode: 'pan', pinch: Math.hypot(a!.x - b!.x, a!.y - b!.y) };
    } else drag.current = { x: e.clientX, y: e.clientY, mode };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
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
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) drag.current = null;
    else {
      const [p] = [...pointers.current.values()];
      drag.current = { x: p!.x, y: p!.y, mode: tool };
    }
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!view) return;
    const rect = e.currentTarget.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2);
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
      w: () => setTool((t) => (t === 'window' ? 'pan' : 'window')),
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
  const zoomPct = view ? Math.round(view.zoom * 100) : 0;
  const transform = view ? `translate(-50%, -50%) translate(${view.panX}px, ${view.panY}px) rotate(${view.rotation}deg) scale(${view.flip ? -view.zoom : view.zoom}, ${view.zoom})` : undefined;

  return (
    <div className="image-workbench">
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
                onChange={setTool}
                options={[
                  { value: 'window', label: image.radiograph || image.format === 'dicom' ? 'Contrast' : 'Brightness' },
                  { value: 'pan', label: 'Move' },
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
              <Button size="sm" variant="ghost" icon={<Icon name="compare" size={16} />} onClick={() => set((v) => ({ flip: !v.flip }))} disabled={!view} aria-label="Mirror" aria-pressed={view?.flip ?? false} title="Mirror (H)" />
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
              <Button size="sm" variant="ghost" onClick={() => decoded && setView(initialView(decoded))} disabled={!view} title="Reset (Home)">
                Reset
              </Button>
              <a className="btn btn--ghost btn--sm image-toolbar__end" href={imageFileUrl(image.id, true)} aria-label={`Download ${image.fileName}`}>
                <Icon name="download" size={16} /> <span className="image-toolbar__label">Download</span>
              </a>
            </div>
            <div
              ref={stage.ref}
              className={cx('image-stage', tool === 'window' ? 'is-window' : 'is-pan', view && view.zoom >= 3 && 'is-pixelated')}
              tabIndex={0}
              role="application"
              aria-roledescription="image viewer"
              aria-label={`${image.kindLabel} of ${formatDate(image.takenOn)}. Drag to ${tool === 'window' ? 'change contrast' : 'move'}; wheel or pinch to zoom; keys: plus and minus zoom, 0 fit, R rotate, H mirror, I negative, W switches the drag tool, Page Up and Down other images.`}
              data-testid="image-stage"
              data-phase={phase.step}
              data-decode-ms={phase.ms}
              data-render-ms={renderMs ?? undefined}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={onWheel}
              onDoubleClick={() => view && decoded && set(Math.abs(view.zoom - fitZoom(view.rotation, decoded)) < 0.01 ? { zoom: 1 } : { zoom: fitZoom(view.rotation, decoded), panX: 0, panY: 0 })}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={onKeyDown}
            >
              <canvas ref={canvasRef} className="image-canvas" style={{ transform, visibility: view ? 'visible' : 'hidden' }} aria-hidden="true" />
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
              {view && decoded && spacing && <ScaleBar mmPerPixel={(view.rotation === 90 || view.rotation === 270 ? spacing[0] : spacing[1]) / view.zoom} />}
              {view && decoded && (
                <div className="image-stage__readout" aria-hidden="true">
                  {decoded.grey ? `W ${Math.round(view.width)} · C ${Math.round(view.center)}` : `Contrast ${Math.round((256 / view.width) * 100)}%`}
                  {view.invert && ' · negative'}
                </div>
              )}
            </div>
          </>
        )}
        {images.length > 1 && (
          <nav className="image-strip" aria-label="Other images of this patient">
            {images.map((i) => (
              <Link key={i.id} to={`/doctor/patients/${patientId}/images/${i.id}`} className={cx('image-strip__item', i.id === image.id && 'is-current')} aria-current={i.id === image.id ? 'page' : undefined} title={`${i.kindLabel}, ${formatDate(i.takenOn)}`}>
                {i.hasThumb ? <img src={imageThumbUrl(i.id)} alt={`${i.kindLabel}, ${formatDate(i.takenOn)}`} loading="lazy" /> : <FormatGlyph format={i.format} />}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <ImageInfo image={image} detail={detail.status === 'success' ? detail.data : null} phase={phase} renderMs={renderMs} decoded={decoded} />
    </div>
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
    <aside className="image-info" aria-label="About this image">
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
          {image.uploadedBy} · {stamp(image.uploadedAt)}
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
                  {stamp(c.changedAt)} · {c.changedBy}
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
    </aside>
  );
}
