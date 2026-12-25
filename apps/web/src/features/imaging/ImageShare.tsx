import { known } from '../../i18n/text';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { useToast } from '../../components/ui/Toast';
import { formatDate } from '../../data/dates';
import { ApiError, errorMessage } from '../../lib/api';
import { imagingApi, SHARE_NOTE_MAX, SHARE_NOTE_MIN, teethLabel, type ImageShareRecord, type PatientImage } from './imagingApi';
import { locale } from '../../i18n/language';

/**
 * Sharing chosen images with the patient (Phase 4d), doctor side: the share dialog with a wording check, and the list
 * of shares of an image with their state (shown, opened, withdrawn) and a withdrawal that asks for a reason.
 */

/* ---------------- Wording check (a fixed word list, not AI) ---------------- */

/** Clinical words a patient may not know, with everyday wording. Matched as whole words, any case. i18n: as is (it checks the English note). */
const PLAIN_WORDS: [RegExp, string, string][] = [
  [/\bcari(?:es|ous)\b/i, 'caries', 'decay'],
  [/\bradiolucen(?:cy|cies|t)\b/i, 'radiolucency', 'darker area on the X-ray'],
  [/\bradiopa(?:que|city|cities)\b/i, 'radiopacity', 'brighter area on the X-ray'],
  [/\bperiapical\b/i, 'periapical', 'around the tip of the root'],
  [/\bperiodontitis\b/i, 'periodontitis', 'gum disease'],
  [/\bperiodontal\b/i, 'periodontal', 'gum and bone'],
  [/\bgingiv(?:a|al)\b/i, 'gingiva', 'gum'],
  [/\balveolar\b/i, 'alveolar', 'jaw bone'],
  [/\bcrestal\b/i, 'crestal', 'at the top of the bone'],
  [/\bmesial\b/i, 'mesial', 'the side towards the front'],
  [/\bdistal\b/i, 'distal', 'the side towards the back'],
  [/\bocclusal\b/i, 'occlusal', 'biting surface'],
  [/\bbuccal\b/i, 'buccal', 'cheek side'],
  [/\blingual\b/i, 'lingual', 'tongue side'],
  [/\bpalatal\b/i, 'palatal', 'roof-of-the-mouth side'],
  [/\brestorations?\b/i, 'restoration', 'filling'],
  [/\bamalgam\b/i, 'amalgam', 'silver filling'],
  [/\bcomposite\b/i, 'composite', 'tooth-coloured filling'],
  [/\bendodontic(?:s)?\b/i, 'endodontic', 'root canal'],
  [/\bRCT\b/, 'RCT', 'root canal treatment'],
  [/\bpulpectomy\b/i, 'pulpectomy', 'root canal treatment'],
  [/\bpulpitis\b/i, 'pulpitis', 'inflamed nerve of the tooth'],
  [/\blesions?\b/i, 'lesion', 'area of change'],
  [/\bresorption\b/i, 'resorption', 'loss of bone or root'],
  [/\bcalculus\b/i, 'calculus', 'hardened tartar'],
  [/\bimpacted\b/i, 'impacted', 'stuck below the gum'],
  [/\bprognosis\b/i, 'prognosis', 'expected outcome'],
  [/\bpathology\b/i, 'pathology', 'disease'],
  [/\bextraction\b/i, 'extraction', 'taking the tooth out'],
  [/\b(?:PA|BW|OPG|IOPA)\b/, 'PA / BW / OPG', 'X-ray'],
];

export interface WordingHint {
  /** The text found in the note. */
  found: string;
  suggestion: string;
  pattern: RegExp;
}

/** Clinical terms in a note for the patient, with everyday words to use instead; long sentences are flagged too. */
export function wordingHints(note: string): { words: WordingHint[]; longSentence: boolean } {
  const words: WordingHint[] = [];
  for (const [pattern, , suggestion] of PLAIN_WORDS) {
    const m = pattern.exec(note);
    if (m && !words.some((w) => w.found.toLowerCase() === m[0].toLowerCase())) words.push({ found: m[0], suggestion, pattern });
  }
  const longSentence = note.split(/[.!?]+/).some((s) => s.trim().split(/\s+/).filter(Boolean).length > 28);
  return { words, longSentence };
}

/** Replaces the first occurrence of a hint, keeping a capital letter at the start of a sentence. */
export function applyHint(note: string, hint: WordingHint) {
  return note.replace(hint.pattern, (m) => (m[0] === m[0]!.toUpperCase() && m[0] !== m[0]!.toLowerCase() ? hint.suggestion[0]!.toUpperCase() + hint.suggestion.slice(1) : hint.suggestion));
}

const describe = (i: PatientImage) => `${i.kindLabel} · ${formatDate(i.takenOn)}${i.teeth.length ? ` · teeth ${teethLabel(i.teeth)}` : ''}`;

/* ---------------- Share dialog ---------------- */

export function ShareDialog({
  open,
  onClose,
  image,
  images,
  compareWith = null,
  measurementVersion,
  unsavedMeasurements = false,
  onShared,
}: {
  open: boolean;
  onClose: () => void;
  image: PatientImage;
  /** All images of the patient, for the "show it with" choice. */
  images: readonly PatientImage[];
  /** Preselected "before" image (the comparison page shares the pair). */
  compareWith?: PatientImage | null;
  /** Newest saved measurement version (0: none). */
  measurementVersion: number;
  unsavedMeasurements?: boolean;
  onShared: (id: string) => void;
}) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [compareId, setCompareId] = useState(compareWith?.id ?? '');
  const [withMeasurements, setWithMeasurements] = useState(false);
  const [errors, setErrors] = useState<{ note?: string; compareWithId?: string; annotationVersion?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setNote('');
    setCompareId(compareWith?.id ?? '');
    setWithMeasurements(false);
    setErrors({});
  }, [open, compareWith?.id]);

  const choices = useMemo(
    () => images.filter((i) => i.id !== image.id && i.shareable && i.radiograph === image.radiograph).sort((a, b) => b.takenOn.localeCompare(a.takenOn)),
    [images, image],
  );
  const hints = useMemo(() => wordingHints(note), [note]);
  const trimmed = note.trim().length;

  const submit = async () => {
    if (trimmed < SHARE_NOTE_MIN) return setErrors({ note: `Write at least ${SHARE_NOTE_MIN} characters for the patient.` });
    setBusy(true);
    setErrors({});
    try {
      const res = await imagingApi.share(image.id, { note: note.trim(), compareWithId: compareId || null, annotationVersion: withMeasurements && measurementVersion > 0 ? measurementVersion : null });
      toast('Shared with the patient. It is in their portal now.');
      onShared(res.id);
    } catch (e) {
      if (e instanceof ApiError && e.body?.errors) setErrors({ note: e.field('note'), compareWithId: e.field('compareWithId'), annotationVersion: e.field('annotationVersion') });
      else setErrors({ form: e instanceof ApiError && e.isConflict ? (e.body?.title ?? e.message) : errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Share with the patient"
      description="The patient sees the image in their portal with your note. You can withdraw it at any time; the sharing stays in the record."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} icon={<Icon name="share" size={16} />}>
            Share
          </Button>
        </>
      }
    >
      <form
        className="share-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {errors.form && (
          <Alert tone="error" title="Not shared">
            {errors.form}
          </Alert>
        )}
        <p className="share-form__what">
          <Icon name="image" size={16} /> {describe(image)}
        </p>
        <TextareaField
          label="Note for the patient"
          hint="What the image shows and what happens next, in everyday words."
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setErrors((x) => ({ ...x, note: undefined }));
          }}
          maxLength={SHARE_NOTE_MAX}
          rows={4}
          error={errors.note}
          required
        />
        {(hints.words.length > 0 || hints.longSentence) && (
          <div className="share-hints" aria-live="polite" data-testid="wording-check">
            <p className="share-hints__title">Wording check · a fixed word list, not AI</p>
            <ul>
              {hints.words.map((h) => (
                <li key={h.found}>
                  <span>
                    “{h.found}” → <strong>{h.suggestion}</strong>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setNote((n) => applyHint(n, h))} aria-label={`Use “${h.suggestion}” instead of “${h.found}”`}>
                    Use
                  </Button>
                </li>
              ))}
              {hints.longSentence && <li>A sentence is long; shorter sentences are easier to read.</li>}
            </ul>
          </div>
        )}
        <SelectField
          label="Show it with"
          hint={choices.length ? 'An earlier image of the same teeth, shown as “before” with a divider the patient can move.' : 'No other image of this kind to show with it.'}
          value={compareId}
          onChange={(e) => {
            setCompareId(e.target.value);
            setErrors((x) => ({ ...x, compareWithId: undefined }));
          }}
          error={errors.compareWithId}
          disabled={!choices.length}
          options={[{ value: '', label: 'This image alone' }, ...choices.map((i) => ({ value: i.id, label: `Before: ${describe(i)}` }))]}
        />
        {measurementVersion > 0 ? (
          <>
            <CheckboxField label={`Include the saved measurements (version ${measurementVersion})`} checked={withMeasurements} onChange={setWithMeasurements} />
            <p className="field__hint">
              {unsavedMeasurements ? 'Changes not saved yet are not included. ' : ''}The patient can show or hide them; later versions are not shared automatically.
            </p>
            {errors.annotationVersion && <p className="field__error">{errors.annotationVersion}</p>}
          </>
        ) : null}
      </form>
    </Dialog>
  );
}

/* ---------------- Shares of one image ---------------- */

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });

export function ShareStatus({ share }: { share: ImageShareRecord }) {
  if (share.withdrawnAt) return <Badge tone="neutral">Withdrawn</Badge>;
  if (!share.visible) return <Badge tone="neutral">Not shown (image removed)</Badge>;
  if (share.firstViewedAt) return <Badge tone="success">Opened {shortDate(share.firstViewedAt)}</Badge>;
  return <Badge tone="teal">In the portal · not opened yet</Badge>;
}

/** The shares that show this image, newest first, with a withdrawal that asks why. */
export function ImageShares({
  image,
  images,
  shares,
  onShare,
  onChanged,
  canShare,
}: {
  image: PatientImage;
  images: readonly PatientImage[];
  shares: readonly ImageShareRecord[] | null;
  onShare: () => void;
  onChanged: () => void;
  canShare: boolean;
}) {
  const mine = (shares ?? []).filter((s) => s.imageId === image.id || s.compareImageId === image.id);
  const [withdrawing, setWithdrawing] = useState<ImageShareRecord | null>(null);
  const other = (s: ImageShareRecord) => images.find((i) => i.id === (s.imageId === image.id ? s.compareImageId : s.imageId));
  return (
    <section className="image-shares" aria-label="Shared with the patient">
      <div className="image-shares__head">
        <h3>Shared with the patient</h3>
        {canShare && (
          <Button size="sm" variant="secondary" icon={<Icon name="share" size={16} />} onClick={onShare}>
            Share
          </Button>
        )}
      </div>
      {shares === null ? (
        <p className="field__hint">Loading…</p>
      ) : mine.length === 0 ? (
        <p className="field__hint">{canShare ? 'Not shared. Share it to show it in the patient’s portal with a note.' : 'Only X-rays and photos that the browser can show are shared with patients.'}</p>
      ) : (
        <ol className="image-shares__list">
          {mine.map((s) => {
            const pair = other(s);
            return (
              <li key={s.id} className={s.withdrawnAt ? 'is-withdrawn' : undefined}>
                <div className="image-shares__row">
                  <ShareStatus share={s} />
                  {!s.withdrawnAt && (
                    <Button size="sm" variant="ghost" onClick={() => setWithdrawing(s)} aria-label={`Withdraw the share of ${shortDate(s.sharedAt)}`}>
                      Withdraw
                    </Button>
                  )}
                </div>
                <blockquote className="image-shares__note">{s.note}</blockquote>
                <p className="field__hint">
                  {s.sharedBy} · {shortDate(s.sharedAt)}
                  {s.compareImageId && (s.imageId === image.id ? ` · shown with the ${pair ? `${known(pair.kindLabel).toLowerCase()} of ${formatDate(pair.takenOn)}` : 'earlier image'} as before` : ` · shown as “before” for the ${pair ? `${known(pair.kindLabel).toLowerCase()} of ${formatDate(pair.takenOn)}` : 'later image'}`)}
                  {s.annotationVersion ? ` · measurements version ${s.annotationVersion}` : ''}
                </p>
                {s.withdrawnAt && (
                  <p className="field__hint">
                    Withdrawn by {s.withdrawnBy} · {shortDate(s.withdrawnAt)} · {s.withdrawnReason}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <WithdrawDialog
        share={withdrawing}
        onClose={() => setWithdrawing(null)}
        onDone={() => {
          setWithdrawing(null);
          onChanged();
        }}
      />
    </section>
  );
}

function WithdrawDialog({ share, onClose, onDone }: { share: ImageShareRecord | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setReason('');
    setError(null);
  }, [share]);
  const submit = async () => {
    if (!share) return;
    if (reason.trim().length < 5) return setError('Give a reason (at least 5 characters).');
    setBusy(true);
    try {
      await imagingApi.withdrawShare(share.id, reason.trim());
      toast('Withdrawn. The patient no longer sees it.');
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.isConflict) {
        toast('It was already withdrawn.');
        onDone();
      } else setError(e instanceof ApiError ? (e.field('reason') ?? errorMessage(e)) : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={share !== null}
      onClose={onClose}
      title="Withdraw from the portal"
      description="The patient stops seeing it at once. The sharing and your reason stay in the record."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void submit()} loading={busy}>
            Withdraw
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField
          label="Reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError(null);
          }}
          error={error ?? undefined}
          maxLength={300}
          hint="For example: shared the wrong image, or a newer X-ray replaces it."
          autoComplete="off"
        />
      </form>
    </Dialog>
  );
}
