import { known } from '../../i18n/text';
import { useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { formatDate, todayIso } from '../../data/dates';
import type { PatientSummary } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { checkPatient, dicomDate, DicomError, parseDicom, readableDicomName, syntaxName, type DicomInfo } from './dicom';
import {
  formatBytes,
  guessImageKind,
  IMAGE_ACCEPT,
  IMAGE_KINDS,
  imageFileUrl,
  imageThumbUrl,
  imagingApi,
  kindGroup,
  makePreview,
  parseTeeth,
  precheckImage,
  sniffFormat,
  teethLabel,
  type ImageFormat,
  type ImageKind,
  type PatientImage,
} from './imagingApi';
import { ImageMount } from './ImageMount';
import { compareCandidate, compareUrl } from './mount';
import { comma } from '../../i18n/language';

type Visit = { id: string; date: string; status: string };
type Filter = 'all' | 'xray' | 'photo' | 'document';
type Layout = 'list' | 'mount';

/**
 * The patient's radiographs, photos and documents (Phase 4). Files are recognised by their bytes, photos lose their
 * location data before storage, DICOM files are checked against the patient on screen, and everything is stored
 * encrypted. Add several at once, open one in the viewer, correct how it is filed, download it, or remove it with a
 * reason (it stays in the audit trail).
 */
export function ImageLibrary({ patient, visits }: { patient: PatientSummary; visits: Visit[] }) {
  const list = useAsync(() => imagingApi.list(patient.id), [patient.id], { keepPrevious: true });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PatientImage | null>(null);
  const [removing, setRemoving] = useState<PatientImage | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [layout, setLayout] = useState<Layout>('list');

  return (
    <div className="image-library" data-testid="image-library">
      <Async state={list} loadingLabel="Loading images" rows={2}>
        {({ images, removed }) => {
          const counts = { xray: 0, photo: 0, document: 0 };
          for (const i of images) counts[kindGroup(i.kind)]++;
          const shown = filter === 'all' ? images : images.filter((i) => kindGroup(i.kind) === filter);
          const groups = groupByDate(shown);
          const mountable = images.some((i) => ['periapical', 'bitewing', 'panoramic'].includes(i.kind));
          const asMount = layout === 'mount' && mountable;
          return (
            <>
              <div className="image-library__head">
                <p className="muted">
                  {images.length ? `${images.length} image${images.length === 1 ? '' : 's'}` : 'No images yet'}
                  {removed > 0 && ` · ${removed} removed (kept in the audit trail)`}
                </p>
                <div className="image-library__tools">
                  {mountable && (
                    <Segmented<Layout>
                      label="Layout"
                      value={asMount ? 'mount' : 'list'}
                      onChange={setLayout}
                      options={[
                        { value: 'list', label: 'By date' },
                        { value: 'mount', label: 'Full-mouth mount' },
                      ]}
                    />
                  )}
                  {images.length > 0 && !asMount && (
                    <Segmented<Filter>
                      label="Show"
                      value={filter}
                      onChange={setFilter}
                      options={[
                        { value: 'all', label: `All ${images.length}` },
                        ...(counts.xray ? [{ value: 'xray' as const, label: `X-rays ${counts.xray}` }] : []),
                        ...(counts.photo ? [{ value: 'photo' as const, label: `Photos ${counts.photo}` }] : []),
                        ...(counts.document ? [{ value: 'document' as const, label: `Documents ${counts.document}` }] : []),
                      ]}
                    />
                  )}
                  <Button icon={<Icon name="upload" size={16} />} onClick={() => setAdding(true)}>
                    Add images
                  </Button>
                </div>
              </div>
              {asMount ? (
                <ImageMount images={images} patientId={patient.id} />
              ) : images.length === 0 ? (
                <EmptyState
                  compact
                  bare
                  icon="image"
                  title="No X-rays or photos yet"
                  body="Add radiographs (DICOM, PNG or JPEG exports), intra-oral and face photos, or documents such as referral letters. Several files can be added at once."
                />
              ) : shown.length === 0 ? (
                <EmptyState compact bare icon="image" title="Nothing of this kind" />
              ) : (
                groups.map((g) => (
                  <section key={g.date} className="image-group" aria-label={`Taken ${formatDate(g.date)}`}>
                    <h3 className="image-group__title">
                      {formatDate(g.date)}
                      {g.visitLabel && <span className="muted"> · visit of {g.visitLabel}</span>}
                    </h3>
                    <ul className="image-grid">
                      {g.images.map((i) => (
                        <ImageTile key={i.id} image={i} compareWith={compareCandidate(i, images)} patientId={patient.id} onEdit={() => setEditing(i)} onRemove={() => setRemoving(i)} />
                      ))}
                    </ul>
                  </section>
                ))
              )}
            </>
          );
        }}
      </Async>
      <AddImagesDialog
        open={adding}
        patient={patient}
        visits={visits}
        onClose={() => setAdding(false)}
        onAdded={() => list.reload()}
      />
      <CorrectImageDialog
        image={editing}
        patient={patient}
        visits={visits}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          list.reload();
        }}
      />
      <RemoveImageDialog
        image={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => {
          setRemoving(null);
          list.reload();
        }}
      />
    </div>
  );
}

function groupByDate(images: PatientImage[]) {
  const groups: { date: string; visitLabel: string | null; images: PatientImage[] }[] = [];
  for (const i of images) {
    const g = groups.find((x) => x.date === i.takenOn);
    if (g) {
      g.images.push(i);
      g.visitLabel ??= i.visitLabel;
    } else groups.push({ date: i.takenOn, visitLabel: i.visitLabel, images: [i] });
  }
  return groups;
}

export function FormatGlyph({ format }: { format: ImageFormat }) {
  return (
    <span className="image-glyph" aria-hidden="true">
      <Icon name={format === 'pdf' ? 'file' : 'image'} size={28} />
      <span>{format === 'dicom' ? 'DICOM' : format.toUpperCase()}</span>
    </span>
  );
}

export function PatientCheckBadge({ image }: { image: Pick<PatientImage, 'patientCheck' | 'mismatchReason'> }) {
  if (image.patientCheck === 'confirmed')
    return (
      <span title={image.mismatchReason ?? undefined}>
        <Badge tone="warning">Name in file differed · confirmed</Badge>
      </span>
    );
  if (image.patientCheck === 'absent')
    return (
      <Badge tone="neutral" dot={false}>
        No name in file
      </Badge>
    );
  return null;
}

function ImageTile({
  image,
  compareWith,
  patientId,
  onEdit,
  onRemove,
}: {
  image: PatientImage;
  compareWith: PatientImage | null;
  patientId: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const teeth = teethLabel(image.teeth);
  const label = `${image.kindLabel}${teeth ? `, teeth ${teeth}` : ''}, ${formatDate(image.takenOn)}`;
  return (
    <li className={cx('image-tile', image.radiograph && 'is-xray')}>
      <Link className="image-tile__preview" to={`images/${image.id}`} aria-label={`Open ${label}${image.format === 'dicom' || !image.hasThumb || broken ? `, ${image.format.toUpperCase()}` : ''}`}>
        {image.hasThumb && !broken ? (
          <img src={imageThumbUrl(image.id)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
        ) : (
          <FormatGlyph format={image.format} />
        )}
        {image.format === 'dicom' && <span className="image-tile__format" aria-hidden="true">DICOM</span>}
      </Link>
      <div className="image-tile__body">
        <div className="image-tile__title">
          <strong>{image.kindLabel}</strong>
          {teeth && <span className="image-tile__teeth">{teeth}</span>}
        </div>
        {image.note && <p className="image-tile__note">{image.note}</p>}
        <div className="image-tile__badges">
          <PatientCheckBadge image={image} />
          {image.metadataRemoved && (
            <span title="Location and camera details were removed from the photo before it was stored.">
              <Badge tone="accent" dot={false}>
                Location removed
              </Badge>
            </span>
          )}
          {image.measurements > 0 && (
            <span title={`Saved measurements, version ${image.annotationVersion}`}>
              <Badge tone="neutral" dot={false}>
                {image.measurements} measurement{image.measurements === 1 ? '' : 's'}
              </Badge>
            </span>
          )}
          {image.sharedWithPatient > 0 && (
            <span title="Shown in the patient portal with a note from the dentist">
              <Badge tone="sky" dot={false}>
                Shared with patient
              </Badge>
            </span>
          )}
          {image.format === 'dicom' && !image.viewable && (
            <Badge tone="neutral" dot={false}>
              Download to view
            </Badge>
          )}
        </div>
        <div className="image-tile__actions">
          {compareWith && (
            <Link className="btn btn--ghost btn--sm image-tile__compare" to={compareUrl(patientId, image, compareWith)} aria-label={`Compare ${label} with the ${known(compareWith.kindLabel).toLowerCase()} of ${formatDate(compareWith.takenOn)}`} title={`Compare with ${formatDate(compareWith.takenOn)}`}>
              <Icon name="compare" size={16} /> Compare
            </Link>
          )}
          <a className="btn btn--ghost btn--sm" href={imageFileUrl(image.id, true)} aria-label={`Download ${image.fileName}`} title="Download">
            <Icon name="download" size={16} />
          </a>
          <Button size="sm" variant="ghost" icon={<Icon name="edit" size={16} />} onClick={onEdit} aria-label={`Correct how ${label} is filed`} title="Correct details" />
          {image.canRemove && <Button size="sm" variant="ghost" icon={<Icon name="trash" size={16} />} onClick={onRemove} aria-label={`Remove ${label}`} title="Remove" />}
        </div>
      </div>
    </li>
  );
}

/* ---------------- Adding several files ---------------- */

interface Pending {
  key: string;
  file: File;
  format: ImageFormat | null;
  error: string | null;
  kind: ImageKind | '';
  teeth: string;
  takenOn: string;
  dicom: DicomInfo | null;
  /** DICOM patient check done in the browser (the server repeats it). */
  check: 'match' | 'absent' | 'mismatch' | null;
  mismatchReason: string;
  status: 'ready' | 'uploading' | 'done' | 'failed';
  progress: number;
  message: string | null;
}

let keySeq = 0;

async function inspect(file: File, patient: PatientSummary): Promise<Pending> {
  const format = await sniffFormat(file).catch(() => null);
  const base: Pending = {
    key: `f${++keySeq}`,
    file,
    format,
    error: precheckImage(file, format),
    kind: '',
    teeth: '',
    takenOn: todayIso(),
    dicom: null,
    check: null,
    mismatchReason: '',
    status: 'ready',
    progress: 0,
    message: null,
  };
  if (format === 'dicom' && !base.error) {
    try {
      // The header is near the start; read only what is needed for large files.
      const buffer = await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer();
      base.dicom = parseDicomHeader(buffer, file.size);
      base.check = checkPatient(base.dicom, patient.fullName, patient.dateOfBirth);
      const study = dicomDate(base.dicom.studyDate);
      if (study && study <= todayIso() && (!patient.dateOfBirth || study >= patient.dateOfBirth)) base.takenOn = study;
    } catch (e) {
      base.error = e instanceof DicomError ? e.message : 'The DICOM file could not be read.';
    }
  }
  base.kind = guessImageKind(file.name, format, base.dicom?.modality) ?? '';
  return base;
}

/** Header from the first part of a file: the pixel data may lie beyond it, which is fine for the header. */
function parseDicomHeader(buffer: ArrayBuffer, fullSize: number): DicomInfo {
  try {
    return parseDicom(buffer);
  } catch (e) {
    if (buffer.byteLength < fullSize && e instanceof DicomError && /ends|no image data/.test(e.message))
      throw new DicomError('The DICOM header is unusually large; add the file and the server will check it.');
    throw e;
  }
}

function AddImagesDialog({ open, patient, visits, onClose, onAdded }: { open: boolean; patient: PatientSummary; visits: Visit[]; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Pending[]>([]);
  const [visitId, setVisitId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const signedVisits = visits.filter((v) => v.status === 'Signed');

  const update = (key: string, patch: Partial<Pending>) => setItems((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const reset = () => {
    setItems([]);
    setVisitId('');
    setNote('');
    setTried(false);
  };
  const close = () => {
    abortRef.current?.abort();
    const added = items.some((p) => p.status === 'done');
    reset();
    onClose();
    if (added) onAdded();
  };

  async function choose(files: FileList | File[] | null | undefined) {
    if (!files?.length) return;
    const next = await Promise.all([...files].slice(0, 30).map((f) => inspect(f, patient)));
    const visit = signedVisits.find((v) => v.id === visitId);
    setItems((list) => [...list.filter((p) => p.status !== 'done'), ...next.map((p) => (visit && !p.dicom?.studyDate ? { ...p, takenOn: visit.date } : p))]);
  }

  const problems = (p: Pending) => {
    const teeth = parseTeeth(p.teeth);
    return {
      file: p.error,
      kind: !p.kind ? 'Choose what it is.' : p.format === 'pdf' && p.kind !== 'document' && p.kind !== 'other' ? 'A PDF is filed as a document.' : null,
      takenOn: !p.takenOn
        ? 'Enter the date.'
        : p.takenOn > todayIso()
          ? 'The date cannot be in the future.'
          : patient.dateOfBirth && p.takenOn < patient.dateOfBirth
            ? 'Before the date of birth.'
            : null,
      teeth: teeth.error,
      mismatch: p.check === 'mismatch' && p.mismatchReason.trim().length < 10 ? 'Explain why this file belongs to this patient (at least 10 characters), or remove it from the list.' : null,
    };
  };
  const waiting = items.filter((p) => p.status === 'ready' || p.status === 'failed');
  const invalid = waiting.some((p) => Object.values(problems(p)).some(Boolean));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!waiting.length || invalid) return;
    setBusy(true);
    const ctl = new AbortController();
    abortRef.current = ctl;
    let added = 0;
    for (const p of waiting) {
      if (ctl.signal.aborted) break;
      update(p.key, { status: 'uploading', progress: 0, message: null });
      try {
        let dicom: { buffer: ArrayBuffer; info: DicomInfo } | undefined;
        if (p.format === 'dicom') {
          const buffer = await p.file.arrayBuffer();
          dicom = { buffer, info: parseDicom(buffer) };
        }
        // The preview is optional: if the browser cannot make one, the file is still added.
        const thumbnail = p.format ? await makePreview(p.file, p.format, dicom).catch(() => null) : null;
        const image = await imagingApi.upload(
          patient.id,
          {
            file: p.file,
            kind: p.kind as ImageKind,
            takenOn: p.takenOn,
            teeth: parseTeeth(p.teeth).teeth,
            note: note.trim() || undefined,
            visitId: visitId || undefined,
            thumbnail,
            mismatchReason: p.check === 'mismatch' ? p.mismatchReason.trim() : undefined,
          },
          (f) => update(p.key, { progress: f }),
          ctl.signal,
        );
        added++;
        update(p.key, { status: 'done', progress: 1, message: `Added as ${known(image.kindLabel).toLowerCase()}` });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          update(p.key, { status: 'ready', progress: 0 });
          break;
        }
        const body = err instanceof ApiError ? err.body : undefined;
        if (body?.code === 'patient-mismatch') {
          // The server found a different patient than the browser did (or the browser could not read the name):
          // show what the server read from the file.
          const serverName = typeof body.fileName === 'string' && body.fileName ? body.fileName : null;
          const serverBirth = typeof body.fileBirthDate === 'string' && body.fileBirthDate ? body.fileBirthDate.replace(/-/g, '') : null;
          update(p.key, {
            status: 'failed',
            check: 'mismatch',
            dicom: { ...(p.dicom ?? ({} as DicomInfo)), patientName: serverName ?? p.dicom?.patientName ?? null, birthDate: serverBirth ?? p.dicom?.birthDate ?? null },
            message: 'The file names a different patient. Explain why it belongs here, or remove it from the list.',
          });
        } else update(p.key, { status: 'failed', message: errorMessage(err) });
      }
    }
    abortRef.current = null;
    setBusy(false);
    if (added) {
      toast(`${added} image${added === 1 ? '' : 's'} added`);
      onAdded();
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void choose(e.dataTransfer.files);
  };
  const allDone = items.length > 0 && items.every((p) => p.status === 'done');

  return (
    <Dialog
      open={open}
      onClose={close}
      wide
      title="Add X-rays, photos or documents"
      description="JPEG, PNG, WebP, PDF or DICOM, up to 60 MB each. Each file is checked before it is stored; photo location data is removed."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {busy ? 'Stop' : allDone ? 'Done' : 'Cancel'}
          </Button>
          {!allDone && (
            <Button type="submit" form="add-images-form" loading={busy} loadingLabel="Adding" disabled={!waiting.length}>
              {waiting.length > 1 ? `Add ${waiting.length} files` : 'Add file'}
            </Button>
          )}
        </>
      }
    >
      <form id="add-images-form" className="stack" onSubmit={submit} noValidate>
        <label
          className={cx('scan-drop', dragOver && 'is-over', tried && !items.length && 'is-invalid')}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <input
            type="file"
            multiple
            className="visually-hidden"
            accept={IMAGE_ACCEPT}
            disabled={busy}
            aria-describedby="image-drop-help"
            onChange={(e) => {
              void choose(e.target.files);
              e.target.value = '';
            }}
          />
          <Icon name="upload" />
          <strong>{items.length ? 'Add more files' : 'Choose files or drop them here'}</strong>
          <span id="image-drop-help" className="field__hint">
            Several at once · DICOM files without an extension are fine
          </span>
        </label>
        {tried && !items.length && (
          <p className="field__error" role="alert">
            Choose at least one file.
          </p>
        )}

        {items.length > 0 && (
          <ul className="upload-list" aria-label="Files to add">
            {items.map((p) => (
              <PendingRow key={p.key} p={p} patient={patient} problems={tried ? problems(p) : null} busy={busy} onChange={(patch) => update(p.key, patch)} onRemove={() => setItems((l) => l.filter((x) => x.key !== p.key))} />
            ))}
          </ul>
        )}

        <div className="form-grid">
          {signedVisits.length > 0 && (
            <SelectField
              label="From visit (optional)"
              value={visitId}
              onChange={(e) => {
                setVisitId(e.target.value);
                const v = signedVisits.find((x) => x.id === e.target.value);
                if (v) setItems((list) => list.map((p) => (p.status === 'done' || dicomDate(p.dicom?.studyDate ?? null) ? p : { ...p, takenOn: v.date })));
              }}
              options={[{ value: '', label: 'Not linked to a visit' }, ...signedVisits.map((v) => ({ value: v.id, label: `Visit of ${formatDate(v.date)}` }))]}
              disabled={busy}
            />
          )}
          <TextareaField label="Note for these files (optional)" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. before root canal treatment" disabled={busy} />
        </div>
      </form>
    </Dialog>
  );
}

function PendingRow({
  p,
  patient,
  problems,
  busy,
  onChange,
  onRemove,
}: {
  p: Pending;
  patient: PatientSummary;
  problems: Record<string, string | null> | null;
  busy: boolean;
  onChange: (patch: Partial<Pending>) => void;
  onRemove: () => void;
}) {
  const locked = busy || p.status === 'uploading' || p.status === 'done';
  const name = p.file.name || 'Unnamed file';
  const fileName = readableDicomName(p.dicom?.patientName ?? null);
  const fileBirth = dicomDate(p.dicom?.birthDate ?? null);
  return (
    <li className={cx('upload-row', `is-${p.status}`)} aria-label={name}>
      <div className="upload-row__head">
        <Icon name={p.format === 'pdf' ? 'file' : 'image'} size={18} />
        <strong className="upload-row__name">{name}</strong>
        <span className="field__hint">
          {formatBytes(p.file.size)}
          {p.format && ` · ${p.format === 'dicom' ? `DICOM${p.dicom ? `, ${syntaxName(p.dicom.transferSyntax)}` : ''}` : p.format.toUpperCase()}`}
        </span>
        {p.status === 'done' ? (
          <Badge tone="success">Added</Badge>
        ) : (
          <Button size="sm" variant="ghost" icon={<Icon name="close" size={16} />} onClick={onRemove} disabled={locked} aria-label={`Remove ${name} from the list`} />
        )}
      </div>
      {p.error ? (
        <p className="field__error" role="alert">
          {p.error}
        </p>
      ) : p.status !== 'done' ? (
        <>
          <div className="upload-row__fields">
            <SelectField
              label="What it is"
              required
              value={p.kind}
              onChange={(e) => onChange({ kind: e.target.value as ImageKind | '' })}
              placeholder="Choose…"
              options={IMAGE_KINDS.filter((k) => p.format !== 'pdf' || k.group === 'document').map((k) => ({ value: k.value, label: k.label }))}
              error={problems?.kind ?? undefined}
              disabled={locked}
            />
            <TextField
              label="Teeth (FDI)"
              value={p.teeth}
              onChange={(e) => onChange({ teeth: e.target.value })}
              placeholder="e.g. 16 17"
              error={problems?.teeth ?? undefined}
              disabled={locked}
              inputMode="numeric"
            />
            <TextField
              label="Date taken"
              type="date"
              required
              max={todayIso()}
              value={p.takenOn}
              onChange={(e) => onChange({ takenOn: e.target.value })}
              error={problems?.takenOn ?? undefined}
              disabled={locked}
            />
          </div>
          {p.check === 'match' && (
            <p className="upload-row__check is-ok">
              <Icon name="check" size={16} /> The file names this patient ({fileName}
              {fileBirth ? `, born ${formatDate(fileBirth)}` : ''}).
            </p>
          )}
          {p.check === 'absent' && (
            <p className="upload-row__check">
              <Icon name="info" size={16} /> The file has no patient name (it may be anonymised). Make sure it belongs to {patient.fullName}.
            </p>
          )}
          {p.check === 'mismatch' && (
            <div className="upload-row__mismatch" role="alert">
              <p>
                <Icon name="alert" size={16} /> <strong>Different patient in the file:</strong> {fileName || 'another name'}
                {fileBirth ? `, born ${formatDate(fileBirth)}` : ''} — this record is {patient.fullName}
                {patient.dateOfBirth ? `, born ${formatDate(patient.dateOfBirth)}` : ''}. Check you chose the right patient and file.
              </p>
              <TextField
                label="Why does it belong to this patient?"
                value={p.mismatchReason}
                onChange={(e) => onChange({ mismatchReason: e.target.value })}
                placeholder="e.g. name typed wrongly on the X-ray unit"
                maxLength={300}
                error={problems?.mismatch ?? undefined}
                disabled={locked}
              />
            </div>
          )}
        </>
      ) : null}
      {p.status === 'uploading' && (
        <div className="scan-upload" role="status">
          <progress max={1} value={p.progress} aria-label={`Upload progress of ${name}`} />
          <span>{p.progress >= 1 ? 'Checking and encrypting…' : `Uploading ${Math.round(p.progress * 100)}%`}</span>
        </div>
      )}
      {p.message && (p.status === 'failed' ? <p className="field__error" role="alert">{p.message}</p> : <p className="field__hint">{p.message}</p>)}
    </li>
  );
}

/* ---------------- Correcting and removing ---------------- */

function CorrectImageDialog({ image, patient, visits, onClose, onSaved }: { image: PatientImage | null; patient: PatientSummary; visits: Visit[]; onClose: () => void; onSaved: () => void }) {
  return image ? <CorrectImageForm key={image.id} image={image} patient={patient} visits={visits} onClose={onClose} onSaved={onSaved} /> : null;
}

function CorrectImageForm({ image, patient, visits, onClose, onSaved }: { image: PatientImage; patient: PatientSummary; visits: Visit[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<ImageKind>(image.kind);
  const [teeth, setTeeth] = useState(image.teeth.join(' '));
  const [takenOn, setTakenOn] = useState(image.takenOn);
  const [visitId, setVisitId] = useState(image.visitId ?? '');
  const [note, setNote] = useState(image.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = useMemo(() => parseTeeth(teeth), [teeth]);
  const dateError = !takenOn ? 'Enter the date.' : takenOn > todayIso() ? 'The date cannot be in the future.' : patient.dateOfBirth && takenOn < patient.dateOfBirth ? 'The date is before the patient’s date of birth.' : null;
  const signedVisits = visits.filter((v) => v.status === 'Signed');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (parsed.error || dateError) return;
    setBusy(true);
    setError(null);
    try {
      const res = await imagingApi.correct(image.id, { kind, teeth: parsed.teeth, takenOn, visitId: visitId || null, note: note.trim() || null, version: image.version });
      toast(res.changed ? 'Image details corrected' : 'Nothing changed');
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Correct how this image is filed"
      description={`${image.fileName} · the file itself never changes; each correction is kept with your name.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="correct-image-form" loading={busy}>
            Save correction
          </Button>
        </>
      }
    >
      <form id="correct-image-form" className="stack" onSubmit={submit} noValidate>
        <div className="form-grid">
          <SelectField
            label="What it is"
            required
            value={kind}
            onChange={(e) => setKind(e.target.value as ImageKind)}
            options={IMAGE_KINDS.filter((k) => image.format !== 'pdf' || k.group === 'document').map((k) => ({ value: k.value, label: k.label }))}
          />
          <TextField label="Date taken" type="date" required max={todayIso()} value={takenOn} onChange={(e) => setTakenOn(e.target.value)} error={dateError ?? undefined} />
        </div>
        <TextField label="Teeth (FDI)" value={teeth} onChange={(e) => setTeeth(e.target.value)} placeholder="e.g. 16 17" error={parsed.error ?? undefined} hint={parsed.teeth.length ? `Teeth ${teethLabel(parsed.teeth)}` : 'No teeth'} />
        {signedVisits.length > 0 && (
          <SelectField
            label="From visit"
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            options={[{ value: '', label: 'Not linked to a visit' }, ...signedVisits.map((v) => ({ value: v.id, label: `Visit of ${formatDate(v.date)}` }))]}
          />
        )}
        <TextareaField label="Note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        {error && (
          <Alert tone="error" title="Not saved">
            {error}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}

function RemoveImageDialog({ image, onClose, onRemoved }: { image: PatientImage | null; onClose: () => void; onRemoved: () => void }) {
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
    if (!image || reasonError) return;
    setBusy(true);
    setError(null);
    try {
      await imagingApi.remove(image.id, reason.trim());
      toast('Image removed from the record');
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
      open={!!image}
      onClose={close}
      title="Remove this image?"
      description={image ? `${image.kindLabel}${comma()}${formatDate(image.takenOn)} (${image.fileName})` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Keep image
          </Button>
          <Button variant="danger" type="submit" form="remove-image-form" loading={busy}>
            Remove image
          </Button>
        </>
      }
    >
      <form id="remove-image-form" className="stack" onSubmit={submit} noValidate>
        <p className="muted">It disappears from the record and the viewer but stays in the audit trail with your reason. It cannot be undone.</p>
        <TextareaField label="Reason" required rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} error={tried ? (reasonError ?? undefined) : undefined} placeholder="e.g. wrong patient" />
        {error && (
          <Alert tone="error" title="Not removed">
            {error}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}
