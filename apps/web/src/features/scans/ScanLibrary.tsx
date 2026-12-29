import { known } from '../../i18n/text';
import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button, cx } from '../../components/ui/Button';
import { Alert, Badge } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { formatDate, todayIso } from '../../data/dates';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { comma } from '../../i18n/language';
import {
  formatBytes,
  formatSize,
  guessKind,
  precheckScanFile,
  SCAN_EXTENSIONS,
  SCAN_KINDS,
  scanApi,
  scanFileUrl,
  type PatientScan,
  type ScanKind,
} from './scanApi';

/**
 * The patient's 3D scans (Phase 3e): intraoral or model scans exported from any scanner as STL, PLY or OBJ.
 * Add one (checked on the server before it is stored), open it in 3D, compare it with an earlier one of the same jaw,
 * download it, or remove it with a reason (it stays in the audit trail).
 */
export function ScanLibrary({ patientId, visits, dateOfBirth }: { patientId: string; visits: { id: string; date: string; status: string }[]; dateOfBirth: string | null }) {
  const list = useAsync(() => scanApi.list(patientId), [patientId], { keepPrevious: true });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PatientScan | null>(null);

  return (
    <div className="scan-library" data-testid="scan-library">
      <Async state={list} loadingLabel="Loading scans" rows={2}>
        {({ scans, removed }) => (
          <>
            <div className="scan-library__head">
              <p className="muted">
                {scans.length ? `${scans.length} scan${scans.length === 1 ? '' : 's'}` : 'No scans yet'}
                {removed > 0 && ` · ${removed} removed (kept in the audit trail)`}
              </p>
              <Button icon={<Icon name="upload" size={16} />} onClick={() => setAdding(true)}>
                Add scan
              </Button>
            </div>
            {scans.length === 0 ? (
              <EmptyState
                compact
                bare
                icon="cube"
                title="No 3D scans yet"
                body="Add an STL, PLY or OBJ export from an intraoral scanner or a model scanner. You can then turn it in 3D, measure, cut through it and compare visits."
              />
            ) : (
              <ul className="scan-cards">
                {scans.map((s) => {
                  const earlier = scans.find((x) => x.id !== s.id && x.kind === s.kind && (x.capturedOn < s.capturedOn || (x.capturedOn === s.capturedOn && x.uploadedAt < s.uploadedAt)));
                  return <ScanCard key={s.id} scan={s} earlier={earlier ?? null} onRemove={() => setRemoving(s)} />;
                })}
              </ul>
            )}
          </>
        )}
      </Async>
      <AddScanDialog
        open={adding}
        patientId={patientId}
        visits={visits}
        dateOfBirth={dateOfBirth}
        onClose={() => setAdding(false)}
        onAdded={() => {
          setAdding(false);
          list.reload();
        }}
      />
      <RemoveScanDialog
        scan={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => {
          setRemoving(null);
          list.reload();
        }}
      />
    </div>
  );
}

function ArchGlyph({ kind }: { kind: ScanKind }) {
  // A small drawing of what the scan shows: the U of a lower arch, the ∩ of an upper one, both for a bite.
  const lower = 'M6 10c0 10 6 16 12 16s12-6 12-16';
  const upper = 'M6 26c0-10 6-16 12-16s12 6 12 16';
  return (
    <svg className="scan-card__glyph" viewBox="0 0 36 36" aria-hidden="true">
      {kind === 'other' ? (
        <path d="M18 5l11 6v14l-11 6-11-6V11zM18 31V18M29 11l-11 7-11-7" />
      ) : (
        <>
          {(kind === 'upper' || kind === 'bite' || kind === 'both') && <path d={kind === 'upper' ? upper : 'M6 17c0-6 6-10 12-10s12 4 12 10'} />}
          {(kind === 'lower' || kind === 'bite' || kind === 'both') && <path d={kind === 'lower' ? lower : 'M6 19c0 6 6 10 12 10s12-4 12-10'} />}
        </>
      )}
    </svg>
  );
}

function ScanCard({ scan, earlier, onRemove }: { scan: PatientScan; earlier: PatientScan | null; onRemove: () => void }) {
  return (
    <li className="scan-card">
      <ArchGlyph kind={scan.kind} />
      <div className="scan-card__body">
        <div className="scan-card__title">
          <strong>{scan.kindLabel}</strong>
          <span>{formatDate(scan.capturedOn)}</span>
          {scan.hasColor && (
            <Badge tone="accent" dot={false}>
              Colour
            </Badge>
          )}
        </div>
        <p className="scan-card__meta">
          {scan.format.toUpperCase()} · {scan.triangles.toLocaleString('en-US')} triangles · {formatSize(scan.size)} · {formatBytes(scan.sizeBytes)}
        </p>
        {scan.note && <p className="scan-card__note">{scan.note}</p>}
        <p className="field__hint">
          Added by {scan.uploadedBy} · {scan.fileName}
        </p>
        <div className="scan-card__actions">
          <Link className="btn btn--primary btn--sm" to={`scans/${scan.id}`} aria-label={`Open in 3D: ${known(scan.kindLabel).toLowerCase()} scan of ${formatDate(scan.capturedOn)}`}>
            <Icon name="cube" size={16} /> Open in 3D
          </Link>
          {earlier && (
            <Link className="btn btn--secondary btn--sm" to={`scans/${scan.id}?compare=${earlier.id}`}>
              <Icon name="compare" size={16} /> Compare with {formatDate(earlier.capturedOn)}
            </Link>
          )}
          <a className="btn btn--ghost btn--sm" href={scanFileUrl(scan.id, true)} aria-label={`Download ${scan.fileName}`}>
            <Icon name="download" size={16} /> Download
          </a>
          {scan.canRemove && (
            <Button size="sm" variant="ghost" icon={<Icon name="trash" size={16} />} onClick={onRemove} aria-label={`Remove the ${known(scan.kindLabel).toLowerCase()} scan of ${formatDate(scan.capturedOn)}`}>
              Remove
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function AddScanDialog({
  open,
  patientId,
  visits,
  dateOfBirth,
  onClose,
  onAdded,
}: {
  open: boolean;
  patientId: string;
  visits: { id: string; date: string; status: string }[];
  dateOfBirth: string | null;
  onClose: () => void;
  onAdded: (scan: PatientScan) => void;
}) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [kind, setKind] = useState<ScanKind | ''>('');
  const [capturedOn, setCapturedOn] = useState(todayIso());
  const [visitId, setVisitId] = useState('');
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setFileError(null);
    setKind('');
    setCapturedOn(todayIso());
    setVisitId('');
    setNote('');
    setProgress(null);
    setError(null);
    setTried(false);
  };
  const close = () => {
    abortRef.current?.abort();
    reset();
    onClose();
  };

  const choose = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setError(null);
    setFileError(precheckScanFile(f));
    const guess = guessKind(f.name);
    if (guess && !kind) setKind(guess);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    choose(e.dataTransfer.files[0]);
  };

  const dateError = !capturedOn
    ? 'Enter the date the scan was taken.'
    : capturedOn > todayIso()
      ? 'The scan date cannot be in the future.'
      : dateOfBirth && capturedOn < dateOfBirth
        ? 'The scan date is before the patient’s date of birth.'
        : null;
  const kindError = !kind ? 'Choose what the scan shows.' : null;
  const missingFile = !file ? 'Choose a scan file (STL, PLY or OBJ).' : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (missingFile || fileError || dateError || kindError || !file || !kind) return;
    setError(null);
    setProgress(0);
    const ctl = new AbortController();
    abortRef.current = ctl;
    try {
      const scan = await scanApi.upload(patientId, { file, kind, capturedOn, note: note.trim() || undefined, visitId: visitId || undefined }, setProgress, ctl.signal);
      toast(`${scan.kindLabel} scan added`);
      reset();
      onAdded(scan);
    } catch (err) {
      setProgress(null);
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(errorMessage(err));
    } finally {
      abortRef.current = null;
    }
  }

  const busy = progress !== null;
  const signedVisits = visits.filter((v) => v.status === 'Signed');
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Add a 3D scan"
      description="An STL, PLY or OBJ export from an intraoral or model scanner, up to 100 MB. The file is checked before it is stored."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {busy ? 'Cancel upload' : 'Cancel'}
          </Button>
          <Button type="submit" form="add-scan-form" loading={busy} loadingLabel="Uploading">
            Add scan
          </Button>
        </>
      }
    >
      <form id="add-scan-form" className="stack" onSubmit={submit} noValidate>
        <label
          className={cx('scan-drop', dragOver && 'is-over', (fileError || (tried && missingFile)) && 'is-invalid')}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <input
            ref={inputRef}
            type="file"
            className="visually-hidden"
            accept={SCAN_EXTENSIONS.join(',')}
            disabled={busy}
            aria-describedby="scan-drop-help"
            onChange={(e) => choose(e.target.files?.[0])}
          />
          <Icon name="upload" />
          {file ? (
            <span className="scan-drop__file">
              <strong>{file.name}</strong> · {formatBytes(file.size)}
            </span>
          ) : (
            <strong>Choose a scan file or drop it here</strong>
          )}
          <span id="scan-drop-help" className="field__hint">
            STL, PLY or OBJ · up to 100 MB
          </span>
        </label>
        {(fileError || (tried && missingFile)) && (
          <p className="field__error" role="alert">
            {fileError ?? missingFile}
          </p>
        )}
        <div className="form-grid">
          <SelectField
            label="What it shows"
            required
            value={kind}
            onChange={(e) => setKind(e.target.value as ScanKind | '')}
            placeholder="Choose…"
            options={SCAN_KINDS}
            error={tried ? (kindError ?? undefined) : undefined}
            disabled={busy}
          />
          <TextField
            label="Date taken"
            type="date"
            required
            max={todayIso()}
            value={capturedOn}
            onChange={(e) => setCapturedOn(e.target.value)}
            error={tried || capturedOn > todayIso() ? (dateError ?? undefined) : undefined}
            disabled={busy}
          />
        </div>
        {signedVisits.length > 0 && (
          <SelectField
            label="From visit (optional)"
            value={visitId}
            onChange={(e) => {
              setVisitId(e.target.value);
              const v = signedVisits.find((x) => x.id === e.target.value);
              if (v) setCapturedOn(v.date);
            }}
            options={[{ value: '', label: 'Not linked to a visit' }, ...signedVisits.map((v) => ({ value: v.id, label: `Visit of ${formatDate(v.date)}` }))]}
            disabled={busy}
          />
        )}
        <TextareaField label="Note (optional)" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. before orthodontic treatment" disabled={busy} />
        {busy && (
          <div className="scan-upload" role="status">
            <progress max={1} value={progress ?? 0} aria-label="Upload progress" />
            <span>{progress !== null && progress >= 1 ? 'Checking the file…' : `Uploading ${Math.round((progress ?? 0) * 100)}%`}</span>
          </div>
        )}
        {error && (
          <Alert tone="error" title="The scan was not added">
            {error}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}

function RemoveScanDialog({ scan, onClose, onRemoved }: { scan: PatientScan | null; onClose: () => void; onRemoved: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const close = () => {
    setReason('');
    setError(null);
    setTried(false);
    onClose();
  };
  const reasonError = reason.trim().length < 5 ? 'Give a reason of at least 5 characters.' : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!scan || reasonError) return;
    setBusy(true);
    setError(null);
    try {
      await scanApi.remove(scan.id, reason.trim());
      toast('Scan removed from the record');
      setReason('');
      setTried(false);
      onRemoved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={!!scan}
      onClose={close}
      title="Remove this scan?"
      description={scan ? `${scan.kindLabel}${comma()}${formatDate(scan.capturedOn)} (${scan.fileName})` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Keep scan
          </Button>
          <Button variant="danger" type="submit" form="remove-scan-form" loading={busy}>
            Remove scan
          </Button>
        </>
      }
    >
      <form id="remove-scan-form" className="stack" onSubmit={submit} noValidate>
        <p>The scan leaves the record and can no longer be opened. It is kept, with your reason, for the audit trail.</p>
        <TextareaField
          label="Reason"
          required
          rows={2}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. uploaded to the wrong patient"
          error={tried ? (reasonError ?? undefined) : undefined}
        />
        {error && (
          <Alert tone="error" title="The scan was not removed">
            {error}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}
