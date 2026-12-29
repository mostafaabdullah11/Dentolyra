import { known } from '../../i18n/text';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { PatientIdentity } from '../../components/domain/Clinical';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge } from '../../components/ui/Display';
import { SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { useAsync } from '../../lib/useAsync';
import { webglAvailable } from '../odontogram/webgl';
import { downloadScan, formatBytes, formatSize, scanApi, scanFileUrl, type PatientScan } from './scanApi';
import { cutAxis, DEVIATION_STOPS, displayRotation, IDENTITY, projectProfile, type AlignResult, type CutPlane, type Vec3 } from './scanGeometry';
import { ScanScene, type Measurement, type ScanLook, type ScanStats, type ScanViewName } from './scanScene';
import { ScanWorkerClient, type LoadedScan } from './scanWorkerClient';
import { formatInstantDay } from '../../data/clinicClock';
import { comma } from '../../i18n/language';

/**
 * 3D scan viewer (Phase 3e): one scan, or two of the same patient compared. Lazy-loaded with three.js.
 * Parsing, section outlines, alignment and the change map run in a Web Worker; the scene renders on demand.
 */

const OUTLINE_NEWER = '#0b5f63';
const OUTLINE_OLDER = '#7a4fb0';
const RANGES = [0.25, 0.5, 1] as const;
const VIEWS: { value: ScanViewName; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'front', label: 'Front' },
  { value: 'occlusal', label: 'Biting surfaces' },
  { value: 'right', label: 'Right side' },
  { value: 'left', label: 'Left side' },
];
const MAX_MEASUREMENTS = 8;

type Show = 'this' | 'other' | 'split' | 'change';
type Phase = { step: 'download' | 'prepare' | 'ready' | 'error'; loaded?: number; total?: number; message?: string };
interface Change {
  values: Float32Array;
  outward: number;
  inward: number;
  compared: number;
  ms: number;
}

const dateLabel = (s: PatientScan) => formatDate(s.capturedOn);
const isNewer = (a: PatientScan, b: PatientScan) => a.capturedOn > b.capturedOn || (a.capturedOn === b.capturedOn && a.uploadedAt >= b.uploadedAt);
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(2)} mm`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function ScanViewerPage() {
  const { patientId = '', scanId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const list = useAsync(() => scanApi.list(patientId), [patientId]);
  const compareId = params.get('compare');
  const back = `/doctor/patients/${patientId}?view=scans`;

  return (
    <>
      <Link to={back} className="back-link">
        <Icon name="back" size={16} /> Patient record
      </Link>
      <Async state={list} loadingLabel="Loading the scan" rows={3}>
        {({ patient, scans }) => {
          const scan = scans.find((s) => s.id === scanId);
          if (!scan)
            return (
              <EmptyState
                icon="cube"
                title="This scan is not in the record"
                body="It may have been removed, or the link is wrong. The patient's scans are listed in the record."
                action={
                  <Link className="btn btn--secondary" to={back}>
                    Back to the scans
                  </Link>
                }
              />
            );
          const other = compareId ? (scans.find((s) => s.id === compareId && s.id !== scan.id) ?? null) : null;
          return (
            <>
              <div className="scan-head">
                <PatientIdentity patient={patient} />
                <h1 className="scan-head__title">
                  3D scan · {known(scan.kindLabel).toLowerCase()} · {dateLabel(scan)}
                  {other && <span className="scan-head__vs"> compared with {dateLabel(other)}</span>}
                </h1>
              </div>
              <ScanWorkbench
                key={scan.id}
                scan={scan}
                other={other}
                scans={scans}
                onCompare={(id) => {
                  const next = new URLSearchParams(params);
                  if (id) next.set('compare', id);
                  else next.delete('compare');
                  setParams(next, { replace: true });
                }}
              />
            </>
          );
        }}
      </Async>
    </>
  );
}

function ScanWorkbench({ scan, other, scans, onCompare }: { scan: PatientScan; other: PatientScan | null; scans: PatientScan[]; onCompare: (id: string | null) => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ScanScene | null>(null);
  const workerRef = useRef<ScanWorkerClient | null>(null);
  const loadedRef = useRef(new Map<string, LoadedScan>());
  const [canGl] = useState(webglAvailable);
  const [phase, setPhase] = useState<Phase>({ step: 'download' });
  const [otherPhase, setOtherPhase] = useState<Phase | null>(null);
  const [loadedKeys, setLoadedKeys] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [look, setLook] = useState<ScanLook>('natural');
  const [turned, setTurned] = useState(false);
  const [tool, setTool] = useState<'look' | 'measure'>('look');
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [probe, setProbe] = useState<{ point: Vec3; text: string } | null>(null);
  const [cut, setCut] = useState<{ plane: CutPlane; t: number; keepBelow: boolean } | null>(null);
  const [outlines, setOutlines] = useState<{ key: string; segments: Float32Array }[]>([]);
  const [show, setShow] = useState<Show>('this');
  const [alignment, setAlignment] = useState<(AlignResult & { ms: number }) | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [range, setRange] = useState<(typeof RANGES)[number]>(0.5);
  const [spin, setSpin] = useState(false);
  const [full, setFull] = useState(false);
  const [timings, setTimings] = useState<Record<string, number>>({});
  const [sections, setSections] = useState(0);
  const [announce, setAnnounce] = useState('');
  const [stats, setStats] = useState<ScanStats | null>(null);
  const statsRef = useRef<ScanStats | null>(null);
  const pickRef = useRef<(p: { key: string; point: Vec3; vertex: number }) => void>(() => undefined);

  const newer = other ? (isNewer(scan, other) ? scan : other) : scan;
  const older = other ? (newer === scan ? other : scan) : null;
  const comparing = !!other && loadedKeys.includes(other.id);
  /** The frame everything is drawn in: the earlier scan's when comparing (the newer one is aligned onto it). */
  const frameScan = comparing && older ? older : scan;
  const matrixOf = useCallback((key: string) => (alignment && key === newer.id && other ? alignment.matrix : IDENTITY), [alignment, newer.id, other]);

  /* ---------- scene + worker lifetime ---------- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !canGl) return;
    let scene: ScanScene;
    try {
      scene = new ScanScene(host, {
        onError: (m) => setError(m),
        // Every frame reports; only a new first-frame time re-renders the page (orbiting must not re-render React).
        onStats: (s) => {
          if (s.firstFrameMs !== statsRef.current?.firstFrameMs) setStats(s);
          statsRef.current = s;
        },
        onPick: (p) => pickRef.current(p),
      });
    } catch {
      setError('The 3D view could not start on this device. You can still download the file.');
      return;
    }
    const worker = new ScanWorkerClient();
    sceneRef.current = scene;
    workerRef.current = worker;
    const onSpinStop = () => setSpin(false);
    host.addEventListener('scan-spin-stopped', onSpinStop);
    const loaded = loadedRef.current;
    return () => {
      host.removeEventListener('scan-spin-stopped', onSpinStop);
      scene.dispose();
      worker.dispose();
      sceneRef.current = null;
      workerRef.current = null;
      loaded.clear();
    };
  }, [canGl]);

  /** Downloads a scan and parses it in the worker; returns false if it failed (the phase says why). */
  const load = useCallback(async (s: PatientScan, set: (p: Phase) => void, signal: AbortSignal) => {
    const worker = workerRef.current;
    const scene = sceneRef.current;
    if (!worker || !scene) return false;
    try {
      set({ step: 'download', loaded: 0, total: s.sizeBytes });
      const t0 = performance.now();
      const buffer = await downloadScan(s.id, (loaded, total) => set({ step: 'download', loaded, total }), signal);
      const downloadMs = performance.now() - t0;
      set({ step: 'prepare' });
      const { result, ms } = await worker.load(s.id, buffer, s.format);
      if (signal.aborted) return false;
      loadedRef.current.set(s.id, result);
      scene.addScan(s.id, result);
      setTimings((t) => ({ ...t, [`${s.id === scan.id ? '' : 'other-'}download`]: Math.round(downloadMs), [`${s.id === scan.id ? '' : 'other-'}parse`]: Math.round(ms) }));
      setLoadedKeys((k) => [...k.filter((x) => x !== s.id), s.id]);
      set({ step: 'ready' });
      return true;
    } catch (e) {
      if (signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return false;
      set({ step: 'error', message: e instanceof Error ? e.message : 'The scan could not be shown.' });
      return false;
    }
  }, [scan.id]);

  // The opened scan.
  useEffect(() => {
    if (!canGl) return;
    const ctl = new AbortController();
    void load(scan, setPhase, ctl.signal);
    return () => ctl.abort();
  }, [canGl, load, scan]);

  // The scan to compare with (loaded once the first one is in).
  useEffect(() => {
    setAlignment(null);
    setChange(null);
    if (!other || !canGl || phase.step !== 'ready') {
      setOtherPhase(null);
      setShow('this');
      return;
    }
    if (loadedKeys.includes(other.id)) return;
    const ctl = new AbortController();
    void load(other, setOtherPhase, ctl.signal);
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [other?.id, canGl, phase.step]);

  // Drop a scan no longer compared, so memory stays bounded.
  useEffect(() => {
    const keep = new Set([scan.id, ...(other ? [other.id] : [])]);
    for (const key of loadedKeys)
      if (!keep.has(key)) {
        sceneRef.current?.removeScan(key);
        void workerRef.current?.drop(key).catch(() => undefined);
        loadedRef.current.delete(key);
        setLoadedKeys((k) => k.filter((x) => x !== key));
      }
  }, [other, scan.id, loadedKeys]);

  // Align the two scans, then measure the change of the newer one against the earlier one.
  useEffect(() => {
    if (!comparing || !older) return;
    const worker = workerRef.current;
    if (!worker) return;
    let active = true;
    (async () => {
      try {
        const a = await worker.align(newer.id, older.id);
        if (!active) return;
        const aligned = { ...a.result, ms: Math.round(a.ms) };
        setAlignment(aligned);
        setTimings((t) => ({ ...t, align: Math.round(a.ms) }));
        const d = await worker.deviation(newer.id, older.id, a.result.matrix);
        if (!active) return;
        setChange({ ...d.result, ms: Math.round(d.ms) });
        setTimings((t) => ({ ...t, change: Math.round(d.ms) }));
        setShow(a.result.overlap >= 0.5 ? 'change' : 'split');
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'The scans could not be compared.');
      }
    })();
    return () => {
      active = false;
    };
  }, [comparing, newer.id, older]);

  /* ---------- scene state ---------- */
  const frame = loadedKeys.includes(frameScan.id) ? loadedRef.current.get(frameScan.id) : undefined;
  const rotation = useMemo(() => (frame ? displayRotation(frame.orientation, frameScan.kind === 'upper', turned) : null), [frame, frameScan.kind, turned]);

  useEffect(() => {
    if (!frame || !rotation) return;
    sceneRef.current?.setOrientation(rotation, frameScan.kind === 'upper', frame);
  }, [frame, rotation, frameScan.kind]);

  useEffect(() => {
    for (const key of loadedKeys) sceneRef.current?.setMatrix(key, matrixOf(key));
  }, [loadedKeys, matrixOf]);

  useEffect(() => sceneRef.current?.setLook(look), [look]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    if (!comparing || !other) return s.setDisplay({ solid: loadedKeys.includes(scan.id) ? [scan.id] : [] });
    if (show === 'this') s.setDisplay({ solid: [scan.id] });
    else if (show === 'other') s.setDisplay({ solid: [other.id] });
    else if (show === 'split' && older) s.setDisplay({ solid: [], split: { left: older.id, right: newer.id, labels: [dateLabel(older), dateLabel(newer)] } });
    else s.setDisplay({ solid: [newer.id], change: change ? { key: newer.id, values: change.values, range } : null });
  }, [comparing, other, older, newer, show, change, range, scan.id, loadedKeys]);

  // Side by side halves the width: frame the scans again when switching in or out of it.
  const splitOn = comparing && show === 'split';
  useEffect(() => {
    if (ready) sceneRef.current?.view('overview');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitOn]);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.tool = tool;
  }, [tool]);

  useEffect(() => sceneRef.current?.setMeasurements(measurements, probe?.point ?? null), [measurements, probe]);
  useEffect(() => sceneRef.current?.setSpin(spin), [spin]);

  /* ---------- cut ---------- */
  const cutKeys = useMemo(() => loadedKeys.filter((k) => k === scan.id || (comparing && k === other?.id)), [loadedKeys, scan.id, comparing, other?.id]);
  const cutSpec = useMemo(() => {
    if (!cut || !frame) return null;
    const axis = cutAxis(frame.orientation, cut.plane);
    const value = frame.min[axis] + (frame.max[axis] - frame.min[axis]) * cut.t;
    return { axis, value, keepBelow: cut.keepBelow };
  }, [cut, frame]);
  const cutJob = useRef({ running: false, next: null as null | (() => Promise<void>) });
  const runCut = useCallback((job: () => Promise<void>) => {
    const r = cutJob.current;
    if (r.running) {
      r.next = job;
      return;
    }
    r.running = true;
    void job().finally(() => {
      r.running = false;
      const n = r.next;
      r.next = null;
      if (n) runCut(n);
    });
  }, []);

  useEffect(() => {
    const worker = workerRef.current;
    if (!cutSpec) {
      setOutlines([]);
      sceneRef.current?.setCut(null);
      return;
    }
    if (!worker) return;
    runCut(async () => {
      try {
        const t0 = performance.now();
        const parts = await Promise.all(
          cutKeys.map(async (key) => {
            const m = matrixOf(key);
            const { result } = await worker.section(key, cutSpec.axis, cutSpec.value, m === IDENTITY ? undefined : m);
            return { key, segments: result };
          }),
        );
        setTimings((t) => ({ ...t, section: Math.round(performance.now() - t0) }));
        setOutlines(parts);
        setSections((n) => n + 1);
        sceneRef.current?.setCut({
          ...cutSpec,
          outlines: [...parts]
            .sort((a, b) => Number(a.key === newer.id) - Number(b.key === newer.id))
            .map((p) => ({ ...p, color: !comparing ? OUTLINE_NEWER : p.key === newer.id ? OUTLINE_NEWER : OUTLINE_OLDER })),
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The cut could not be computed.');
      }
    });
  }, [cutSpec, cutKeys, matrixOf, runCut, comparing, newer.id]);

  /* ---------- picking ---------- */
  pickRef.current = (p) => {
    if (tool === 'measure') {
      setProbe(null);
      setMeasurements((list) => {
        const last = list[list.length - 1];
        if (last && !last.b) {
          const d = Math.hypot(p.point[0] - last.a[0], p.point[1] - last.a[1], p.point[2] - last.a[2]);
          setAnnounce(`Measurement ${list.length}: ${d.toFixed(2)} millimetres.`);
          return [...list.slice(0, -1), { ...last, b: p.point }];
        }
        setAnnounce('First point placed. Click the second point.');
        const next = [...list, { id: (last?.id ?? 0) + 1, a: p.point, b: null }];
        return next.slice(-MAX_MEASUREMENTS);
      });
      return;
    }
    if (show === 'change' && change && p.key === newer.id) {
      const v = change.values[p.vertex];
      const text =
        v === undefined || Number.isNaN(v)
          ? 'No matching surface on the earlier scan here.'
          : Math.abs(v) < 0.05
            ? `${signed(v)}: no measurable change here.`
            : `${signed(v)}: ${v > 0 ? 'outward' : 'inward'} since ${older ? dateLabel(older) : 'the earlier scan'}.`;
      setProbe({ point: p.point, text });
      setAnnounce(`At this point ${text}`);
    }
  };

  /* ---------- fullscreen ---------- */
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFull = async () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) return void (await document.exitFullscreen().catch(() => undefined));
    if (el.requestFullscreen && document.fullscreenEnabled) await el.requestFullscreen().catch(() => setFull((f) => !f));
    else setFull((f) => !f);
  };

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
      Home: () => s.view('overview'),
    };
    const f = map[e.key];
    if (f) {
      e.preventDefault();
      setSpin(false);
      f();
    }
  }

  function saveImage() {
    const s = sceneRef.current;
    if (!s) return;
    const a = document.createElement('a');
    a.href = s.snapshot();
    a.download = `3d-scan-${scan.kind}-${scan.capturedOn}.png`;
    a.click();
  }

  const otherChoices = scans.filter((s) => s.id !== scan.id);
  const sameKind = otherChoices.filter((s) => s.kind === scan.kind);
  const ready = phase.step === 'ready';
  const hasColor = (comparing && show === 'other' ? other?.hasColor : scan.hasColor) ?? false;
  const profile = useMemo(() => {
    if (!cut || !rotation || !outlines.length) return null;
    // The earlier scan first (dashed), the newer one drawn over it.
    const ordered = [...outlines].sort((a, b) => Number(a.key === newer.id) - Number(b.key === newer.id));
    return ordered.map((o) => ({
      key: o.key,
      label: other && comparing ? (o.key === scan.id ? dateLabel(scan) : dateLabel(other)) : dateLabel(scan),
      color: !comparing ? OUTLINE_NEWER : o.key === newer.id ? OUTLINE_NEWER : OUTLINE_OLDER,
      dashed: comparing && o.key !== newer.id,
      points: projectProfile(o.segments, rotation, cut.plane),
    }));
  }, [cut, rotation, outlines, other, comparing, scan, newer.id]);

  if (!canGl)
    return (
      <Alert tone="warning" title="3D is not available on this device">
        This browser cannot show 3D graphics (WebGL is off or unsupported). You can{' '}
        <a href={scanFileUrl(scan.id, true)}>download the file</a> and open it in a 3D program.
      </Alert>
    );

  return (
    <div
      className="scan-viewer"
      data-testid="scan-viewer"
      data-phase={phase.step}
      data-compare={comparing ? 'ready' : other ? 'loading' : 'off'}
      data-download-ms={timings.download}
      data-parse-ms={timings.parse}
      data-align-ms={timings.align}
      data-align-rms={alignment ? alignment.rmsAfter.toFixed(3) : undefined}
      data-align-overlap={alignment ? alignment.overlap.toFixed(3) : undefined}
      data-change-ms={timings.change}
      data-section-ms={timings.section}
      data-sections={sections}
    >
      <div ref={wrapRef} className={cx('scan-viewer__stage-wrap', full && 'is-full')}>
        <div className="scan-toolbar" role="toolbar" aria-label="3D view">
          <div className="segmented scan-toolbar__views" role="group" aria-label="Viewpoint">
            {VIEWS.map((v) => (
              <button
                key={v.value}
                type="button"
                disabled={!ready}
                onClick={() => {
                  setSpin(false);
                  sceneRef.current?.view(v.value);
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div className="scan-toolbar__end">
            <Button size="sm" variant="ghost" icon={<Icon name="rotate" size={16} />} aria-pressed={spin} aria-label="Turntable" title="Turntable" onClick={() => setSpin((s) => !s)} disabled={!ready}>
              <span className="scan-toolbar__label">Turntable</span>
            </Button>
            <Button size="sm" variant="ghost" icon={<Icon name="image" size={16} />} aria-label="Save image" title="Save image" onClick={saveImage} disabled={!ready}>
              <span className="scan-toolbar__label">Save image</span>
            </Button>
            <Button size="sm" variant="ghost" icon={<Icon name={full ? 'shrink' : 'expand'} size={16} />} aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen' : 'Full screen'} onClick={() => void toggleFull()}>
              <span className="scan-toolbar__label">{full ? 'Exit full screen' : 'Full screen'}</span>
            </Button>
          </div>
        </div>
        <div className={cx('scan-stage', tool === 'measure' && 'is-measuring', profile && cut && 'has-profile')}>
          <div
            ref={hostRef}
            className="scan-stage__gl"
            role="img"
            tabIndex={0}
            aria-label={`3D scan of the ${known(scan.kindLabel).toLowerCase()}, captured ${dateLabel(scan)}: ${formatSize(scan.size)}, ${scan.triangles.toLocaleString('en-US')} triangles. Arrow keys turn it, plus and minus zoom, Home returns to the overview.`}
            onKeyDown={onKey}
            data-testid="scan-stage"
          />
          {phase.step !== 'ready' && (
            <div className="scan-stage__status" role="status">
              {phase.step === 'error' ? (
                <>
                  <Icon name="alert" />
                  <strong>The scan could not be shown</strong>
                  <span>{phase.message}</span>
                  <a href={scanFileUrl(scan.id, true)}>Download the file instead</a>
                </>
              ) : (
                <>
                  <span className="scan-stage__spinner" aria-hidden="true" />
                  <strong>{phase.step === 'download' ? 'Downloading the scan' : 'Preparing the 3D view'}</strong>
                  {phase.step === 'download' && phase.total ? (
                    <>
                      <progress max={phase.total} value={phase.loaded ?? 0} aria-label="Download progress" />
                      <span>
                        {formatBytes(phase.loaded ?? 0)} of {formatBytes(phase.total)}
                      </span>
                    </>
                  ) : (
                    <span>{scan.triangles.toLocaleString('en-US')} triangles</span>
                  )}
                </>
              )}
            </div>
          )}
          {ready && show === 'change' && change && <ChangeLegend range={range} since={older ? dateLabel(older) : ''} />}
          {profile && cut && <ScanProfile plane={cut.plane} lines={profile} />}
          {ready && !profile && (
            <p className="scan-stage__hint" aria-hidden="true">
              {tool === 'measure' ? 'Click two points to measure · drag to turn' : 'Drag to turn · right-drag to move · scroll to zoom'}
            </p>
          )}
        </div>
      </div>

      <aside className="scan-panel" aria-label="Scan tools">
        <p className="visually-hidden" aria-live="polite">
          {announce}
        </p>
        {error && (
          <Alert tone="error" title="Something went wrong">
            {error}
          </Alert>
        )}

        <PanelSection title="Look">
          <Segmented<ScanLook>
            label="Surface look"
            value={look}
            onChange={setLook}
            options={[
              { value: 'natural', label: hasColor ? 'Scan colour' : 'Natural' },
              { value: 'stone', label: 'Stone' },
              { value: 'shaded', label: 'Detail' },
            ]}
          />
          <Button size="sm" variant="secondary" icon={<Icon name="rotate" size={16} />} aria-pressed={turned} onClick={() => setTurned((t) => !t)} disabled={!ready}>
            Turn over
          </Button>
        </PanelSection>

        <PanelSection title="Measure">
          <Segmented<'look' | 'measure'>
            label="Click action"
            value={tool}
            onChange={(t) => {
              setTool(t);
              if (t === 'measure') setAnnounce('Measuring: click the first point on the surface.');
            }}
            options={[
              { value: 'look', label: show === 'change' ? 'Read change' : 'Turn only' },
              { value: 'measure', label: 'Measure distance' },
            ]}
          />
          {measurements.length > 0 ? (
            <ol className="scan-measures" aria-label="Measurements">
              {measurements.map((m, i) => (
                <li key={m.id}>
                  <span>
                    {i + 1}. {m.b ? <strong>{Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]).toFixed(2)} mm</strong> : <em>click the second point</em>}
                  </span>
                  <button type="button" className="scan-measures__remove" aria-label={`Remove measurement ${i + 1}`} onClick={() => setMeasurements((l) => l.filter((x) => x.id !== m.id))}>
                    <Icon name="close" size={14} />
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="scan-panel__note">{tool === 'measure' ? 'Click two points on the surface.' : 'Straight-line distance between two points, in millimetres.'}</p>
          )}
          {measurements.length > 1 && (
            <Button size="sm" variant="link" onClick={() => setMeasurements([])}>
              Clear measurements
            </Button>
          )}
          {probe && <p className="scan-panel__probe">{probe.text}</p>}
        </PanelSection>

        <PanelSection title="Cut through">
          <label className="scan-switch">
            <input
              type="checkbox"
              checked={!!cut}
              disabled={!ready}
              onChange={(e) => setCut(e.target.checked ? { plane: 'across', t: 0.5, keepBelow: true } : null)}
            />
            Show a cut and its profile
          </label>
          {cut && (
            <>
              <Segmented<CutPlane>
                label="Cut direction"
                value={cut.plane}
                onChange={(plane) => setCut({ ...cut, plane })}
                options={[
                  { value: 'across', label: 'Side to side' },
                  { value: 'frontal', label: 'Front to back' },
                  { value: 'level', label: 'Level' },
                ]}
              />
              <label className="scan-slider">
                <span>Position</span>
                <input type="range" min={0} max={1000} value={Math.round(cut.t * 1000)} onChange={(e) => setCut({ ...cut, t: Number(e.target.value) / 1000 })} aria-valuetext={`${Math.round(cut.t * 100)}% across`} />
              </label>
              <Button size="sm" variant="secondary" onClick={() => setCut({ ...cut, keepBelow: !cut.keepBelow })}>
                Show the other side
              </Button>
            </>
          )}
        </PanelSection>

        <PanelSection title="Compare">
          {otherChoices.length === 0 ? (
            <p className="scan-panel__note">Add another scan of this patient to compare visits.</p>
          ) : (
            <SelectField
              label="Compare with"
              value={other?.id ?? ''}
              onChange={(e) => onCompare(e.target.value || null)}
              options={[
                { value: '', label: 'No comparison' },
                ...(sameKind.length ? sameKind : otherChoices).map((s) => ({ value: s.id, label: `${s.kindLabel} · ${dateLabel(s)}` })),
                ...(sameKind.length ? otherChoices.filter((s) => s.kind !== scan.kind).map((s) => ({ value: s.id, label: `${s.kindLabel} · ${dateLabel(s)} (different kind)` })) : []),
              ]}
            />
          )}
          {other && !comparing && otherPhase && (
            <p className="scan-panel__note" role="status">
              {otherPhase.step === 'error'
                ? `The other scan could not be loaded: ${otherPhase.message}`
                : otherPhase.step === 'download' && otherPhase.total
                  ? `Downloading ${formatBytes(otherPhase.loaded ?? 0)} of ${formatBytes(otherPhase.total)}…`
                  : 'Preparing the other scan…'}
            </p>
          )}
          {comparing && other && (
            <>
              <Segmented<Show>
                label="Show"
                value={show}
                onChange={setShow}
                options={[
                  { value: 'this', label: dateLabel(scan) },
                  { value: 'other', label: dateLabel(other) },
                  { value: 'split', label: 'Side by side' },
                  { value: 'change', label: 'Change map' },
                ]}
              />
              {alignment ? (
                <p className="scan-panel__note" data-testid="alignment">
                  {alignment.rmsBefore - alignment.rmsAfter > 0.02 ? 'Lined up automatically' : 'Lined up automatically (they were already in place)'}: the surfaces sit{' '}
                  {alignment.rmsAfter.toFixed(2)} mm apart on average over {pct(alignment.overlap)} of the scan
                  {alignment.rmsBefore - alignment.rmsAfter > 0.02 && alignment.rmsBefore < 50 ? `, down from ${alignment.rmsBefore.toFixed(2)} mm` : ''}.
                  {alignment.overlap < 0.5 && <strong> The scans overlap poorly; they may show different areas or jaws.</strong>}
                </p>
              ) : (
                <p className="scan-panel__note" role="status">
                  Lining up the scans…
                </p>
              )}
              {change && (
                <div className="scan-change" data-testid="change-summary">
                  <p>
                    Compared {change.compared.toLocaleString('en-US')} points of the {dateLabel(newer)} scan with the {older ? dateLabel(older) : ''} scan.
                  </p>
                  <ul>
                    <li>
                      <span className="scan-swatch" style={{ background: DEVIATION_STOPS.outward }} /> {pct(change.outward)} lies more than 0.2 mm further out
                    </li>
                    <li>
                      <span className="scan-swatch" style={{ background: DEVIATION_STOPS.inward }} /> {pct(change.inward)} lies more than 0.2 mm further in
                    </li>
                  </ul>
                  <Segmented<string>
                    label="Colour scale"
                    value={String(range)}
                    onChange={(v) => setRange(Number(v) as (typeof RANGES)[number])}
                    options={RANGES.map((r) => ({ value: String(r), label: `±${r} mm` }))}
                  />
                </div>
              )}
              <p className="scan-panel__caution">
                <Icon name="info" size={14} /> A visual comparison of two scans, not a diagnosis. Scanner accuracy and alignment limit what small differences mean; judge them with the clinical examination.
              </p>
            </>
          )}
        </PanelSection>

        <PanelSection title="Details">
          <dl className="scan-facts">
            <div>
              <dt>Shows</dt>
              <dd>{scan.kindLabel}</dd>
            </div>
            <div>
              <dt>Captured</dt>
              <dd>{dateLabel(scan)}</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd>{formatSize(scan.size)}</dd>
            </div>
            <div>
              <dt>Surface</dt>
              <dd>
                {scan.triangles.toLocaleString('en-US')} triangles{scan.hasColor ? ', with colour' : ''}
              </dd>
            </div>
            <div>
              <dt>File</dt>
              <dd className="scan-facts__file">
                {scan.fileName} <Badge dot={false}>{scan.format.toUpperCase()}</Badge> {formatBytes(scan.sizeBytes)}
              </dd>
            </div>
            <div>
              <dt>Added</dt>
              <dd>
                {scan.uploadedBy}{comma()}{formatInstantDay(scan.uploadedAt)}
              </dd>
            </div>
            {scan.note && (
              <div>
                <dt>Note</dt>
                <dd>{scan.note}</dd>
              </div>
            )}
            <div>
              <dt>Fingerprint</dt>
              <dd title="SHA-256 of the stored file: the same file always gives the same fingerprint.">
                <code>{scan.sha256.slice(0, 16)}…</code>
              </dd>
            </div>
          </dl>
          <a className="btn btn--secondary btn--sm" href={scanFileUrl(scan.id, true)}>
            <Icon name="download" size={16} /> Download the file
          </a>
          {stats && ready && (
            <p className="scan-panel__perf">
              Downloaded in {timings.download ?? '—'} ms · prepared in {timings.parse ?? '—'} ms · first frame {stats.firstFrameMs} ms
            </p>
          )}
        </PanelSection>
      </aside>

    </div>
  );
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="scan-panel__section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function ChangeLegend({ range, since }: { range: number; since: string }) {
  return (
    <div className="scan-legend" aria-hidden="true">
      <span className="scan-legend__title">Change since {since}</span>
      <span
        className="scan-legend__bar"
        style={{ background: `linear-gradient(90deg, ${DEVIATION_STOPS.inward}, ${DEVIATION_STOPS.neutral} 50%, ${DEVIATION_STOPS.outward})` }}
      />
      <span className="scan-legend__ends">
        <span>−{range} mm in</span>
        <span>0</span>
        <span>+{range} mm out</span>
      </span>
      <span className="scan-legend__none">
        <span className="scan-swatch" style={{ background: DEVIATION_STOPS.none }} /> no matching surface
      </span>
    </div>
  );
}

const PLANE_TEXT: Record<CutPlane, [string, string]> = {
  across: ['Side-to-side cut', 'Seen from the patient’s right, front to the right'],
  frontal: ['Front-to-back cut', 'Seen from the front, patient’s left on the right'],
  level: ['Level slice', 'Seen from above, front at the bottom'],
};

/** The cut's profile as a 2D drawing in millimetres, both scans overlaid when comparing. */
function ScanProfile({ plane, lines }: { plane: CutPlane; lines: { key: string; label: string; color: string; dashed: boolean; points: Float32Array }[] }) {
  let minH = Infinity, maxH = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const l of lines)
    for (let i = 0; i < l.points.length; i += 2) {
      minH = Math.min(minH, l.points[i]!);
      maxH = Math.max(maxH, l.points[i]!);
      minV = Math.min(minV, l.points[i + 1]!);
      maxV = Math.max(maxV, l.points[i + 1]!);
    }
  const empty = !Number.isFinite(minH);
  const pad = 2;
  const w = empty ? 10 : maxH - minH + pad * 2;
  const h = empty ? 4 : maxV - minV + pad * 2;
  const bar = w > 40 ? 10 : w > 12 ? 5 : 1;
  // The drawing is in millimetres; the scale label is sized in screen pixels (12 px) from the measured box,
  // and sits in its own strip under the drawing so it never crosses a line.
  const box = useBoxSize<SVGSVGElement>();
  const roughPx = box.width > 0 && box.height > 0 ? Math.min(box.width / w, box.height / h) : 0;
  const unitPx = roughPx > 0 ? Math.min(box.width / w, box.height / (h + 24 / roughPx)) : 0;
  const fs = unitPx > 0 ? 12 / unitPx : Math.max(w, h) / 22;
  const strip = fs * 2;
  const barY = -minV + pad + strip - fs * 0.5;
  return (
    <figure className="scan-profile" data-testid="scan-profile">
      <figcaption>
        <span className="scan-profile__title">
          <strong>Profile: {PLANE_TEXT[plane][0].toLowerCase()}</strong>
          <span>{PLANE_TEXT[plane][1]}</span>
        </span>
        <span className="scan-profile__keys">
          {lines.map((l) => (
            <span key={l.key}>
              <svg width="22" height="8" aria-hidden="true">
                <line x1="1" y1="4" x2="21" y2="4" stroke={l.color} strokeWidth="2" strokeDasharray={l.dashed ? '4 3' : undefined} />
              </svg>
              {l.label}
            </span>
          ))}
        </span>
      </figcaption>
      {empty ? (
        <p className="scan-panel__note">The cut is beside the scan. Move it with the position slider.</p>
      ) : (
        <svg ref={box.ref} className="scan-profile__svg" viewBox={`${minH - pad} ${-maxV - pad} ${w} ${h + strip}`} role="img" aria-label={`Profile of the cut, ${lines.map((l) => l.label).join(' and ')}; scale bar ${bar} mm.`}>
          {lines.map((l) => {
            let d = '';
            for (let i = 0; i < l.points.length; i += 4) d += `M${l.points[i]!.toFixed(2)} ${(-l.points[i + 1]!).toFixed(2)}L${l.points[i + 2]!.toFixed(2)} ${(-l.points[i + 3]!).toFixed(2)}`;
            return <path key={l.key} d={d} fill="none" stroke={l.color} strokeWidth={1.6} strokeDasharray={l.dashed ? '5 4' : undefined} vectorEffect="non-scaling-stroke" strokeLinecap="round" />;
          })}
          <g className="scan-profile__scale">
            <line x1={maxH - bar} x2={maxH} y1={barY} y2={barY} vectorEffect="non-scaling-stroke" />
            <text x={maxH - bar / 2} y={barY - fs * 0.45} fontSize={fs} textAnchor="middle">
              {bar} mm
            </text>
          </g>
        </svg>
      )}
    </figure>
  );
}

/** The rendered size of an element, kept current with a ResizeObserver (zero until measured or where unsupported). */
function useBoxSize<T extends Element>() {
  const [node, setNode] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize((s) => (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height }));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, ...size };
}
