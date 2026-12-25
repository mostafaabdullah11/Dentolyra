import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Alert, Badge } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { accessApi, type Relationship } from '../../data/care';
import { formatDate, todayIso } from '../../data/dates';
import { receptionApi } from '../../data/endpoints';
import type { PortalLink } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';

export const RELATIONSHIP_LABEL: Record<string, string> = { Self: 'The patient', Parent: 'Parent', Guardian: 'Guardian', Carer: 'Carer' };

const blank = { email: '', relationship: 'Self' as Relationship, personName: '', until: '', confirmed: false, adult: false };

/** Reception: who may open this record in the portal. Each person is checked in person; a carer's access can end on a day. */
export function PortalAccess({ patientId, age, links, changed }: { patientId: string; age: number | null; links: PortalLink[]; changed: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const other = form.relationship !== 'Self';
  const needsAdult = age !== null && age >= 18 && (form.relationship === 'Parent' || form.relationship === 'Guardian');
  const set = (patch: Partial<typeof blank>) => setForm((f) => ({ ...f, ...patch }));

  async function run(action: () => Promise<unknown>, message: string) {
    try {
      await action();
      toast(message);
      changed();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  async function add() {
    if (!form.confirmed) return setErrors({ form: 'Confirm that you checked this person’s ID.' });
    setBusy(true);
    setErrors({});
    try {
      await accessApi.link(patientId, {
        email: form.email.trim(), relationship: form.relationship, personName: other ? form.personName.trim() : undefined, until: form.until || undefined, identityConfirmed: form.confirmed, adultConfirmed: form.adult,
      });
      toast('Portal access linked');
      setForm(blank);
      changed();
    } catch (err) {
      const keys = ['email', 'relationship', 'personName', 'until', 'adultConfirmed'];
      setErrors(err instanceof ApiError && err.body?.errors ? Object.fromEntries(keys.map((k) => [k, err.field(k)])) : { form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="subcard stack stack--sm">
      <h3>Patient portal access</h3>
      {links.length ? (
        <ul className="list list--boxed">
          {links.map((l) => (
            <li key={l.id} className="list__item">
              <div>
                <div className="list__title">{l.personName ? `${l.personName} · ${l.email}` : l.email}</div>
                <div className="list__meta">
                  {RELATIONSHIP_LABEL[l.relationship] ?? l.relationship} · ID checked {formatDate(l.verifiedAt.slice(0, 10))}
                  {l.until ? ` · until ${formatDate(l.until)}` : ''}
                </div>
                {l.ended && <Badge>Access has ended</Badge>}
                {l.needsReview && !l.ended && (
                  <Alert tone="warning" title="The patient is an adult now">
                    Ask the patient whether this person may still see the record.
                    <div>
                      <Button size="sm" variant="secondary" onClick={() => void run(() => accessApi.keep(patientId, l.id), 'Access kept')}>
                        The patient agrees: keep it
                      </Button>
                    </div>
                  </Alert>
                )}
              </div>
              <Button variant="link" size="sm" aria-label={`Remove access of ${l.email}`} onClick={() => void run(() => receptionApi.unlinkPortal(patientId, l.id), 'Portal access removed')}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No portal account is linked. The patient sees bookings only, not records.</p>
      )}
      <div className="form-grid">
        <TextField label="Portal email" type="email" value={form.email} error={errors.email} onChange={(e) => set({ email: e.target.value })} />
        <SelectField
          label="Relationship"
          value={form.relationship}
          error={errors.relationship}
          onChange={(e) => set({ relationship: e.target.value as Relationship })}
          options={[
            { value: 'Self', label: 'The patient' },
            { value: 'Parent', label: 'Parent' },
            { value: 'Guardian', label: 'Guardian' },
            { value: 'Carer', label: 'Carer' },
          ]}
        />
        {other && (
          <>
            <TextField label="Name on this person’s ID" dir="auto" maxLength={120} value={form.personName} error={errors.personName} onChange={(e) => set({ personName: e.target.value })} />
            <TextField label="Access until (optional)" type="date" min={todayIso()} value={form.until} error={errors.until} onChange={(e) => set({ until: e.target.value })} />
          </>
        )}
      </div>
      {needsAdult && <CheckboxField checked={form.adult} onChange={(adult) => set({ adult })} label="The patient is an adult and agreed, or I saw the document that gives this person the right." />}
      {errors.adultConfirmed && <span className="field__error">{errors.adultConfirmed}</span>}
      <CheckboxField checked={form.confirmed} onChange={(confirmed) => set({ confirmed })} label="I checked this person’s ID in person and they may see this patient’s shared records." />
      {errors.form && <span className="field__error">{errors.form}</span>}
      <div>
        <Button variant="secondary" size="sm" loading={busy} disabled={!form.email} onClick={() => void add()}>
          Link portal access
        </Button>
      </div>
    </section>
  );
}
