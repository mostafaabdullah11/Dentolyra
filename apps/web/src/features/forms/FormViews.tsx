import { Alert, Summary } from '../../components/ui/Display';
import type { HealthAnswers, PatientFormFull } from '../../data/care';
import { listOf } from '../../i18n/text';

const list = (items: string[]) => (items.length ? <span dir="auto">{listOf(items)}</span> : 'None given');
const YES_NO: Record<string, string> = { Yes: 'Yes', No: 'No', NotSure: 'Not sure', NotApplicable: 'Does not apply' };
const SMOKING: Record<string, string> = { Never: 'Never', Former: 'Stopped', Current: 'Smokes now' };

/** What the patient answered, in their own words. */
export function AnswersView({ answers: a }: { answers: HealthAnswers }) {
  return (
    <Summary
      items={[
        { label: 'Allergies', value: a.allergyStatus === 'Known' ? list(a.allergies) : a.allergyStatus === 'None' ? 'No allergies' : 'Not sure' },
        { label: 'Illnesses', value: list(a.conditions) },
        { label: 'Medicines', value: list(a.medicines) },
        { label: 'Blood thinner', value: YES_NO[a.bloodThinners] ?? '—' },
        { label: 'Pregnant', value: YES_NO[a.pregnant] ?? '—' },
        { label: 'Smoking', value: SMOKING[a.smoking] ?? '—' },
        ...(a.notes ? [{ label: 'Also', value: <span dir="auto">{a.notes}</span> }] : []),
      ]}
    />
  );
}

/** A consent form exactly as it was signed, in the language it was signed in. */
export function SignedConsent({ form }: { form: PatientFormFull }) {
  const c = form.consent;
  if (!c) return null;
  const arabic = form.language === 'ar';
  return (
    <>
      {c.sample && <Alert tone="warning">Sample text for demonstration. It has not been approved by a lawyer or a dentist.</Alert>}
      <div className="consent-text" lang={arabic ? 'ar' : 'en'} dir={arabic ? 'rtl' : 'ltr'} tabIndex={0} role="region" aria-label="Text of the form">
        {arabic ? c.bodyArabic : c.body}
      </div>
      {form.signature && <img className="signature-image" src={form.signature} alt={`Signature of ${form.signerName}`} />}
    </>
  );
}
