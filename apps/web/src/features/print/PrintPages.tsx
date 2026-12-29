import { Fragment, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { formatInstant, formatInstantDay, useClinicContacts, useDemoMode } from '../../data/clinicClock';
import { ageFrom, formatDate, formatLongDate } from '../../data/dates';
import { clinicalApi, documentApi, explanationApi, formatCode, planApi, PLAN_PHASES, type DocumentKind, type IssuedDocument, type VisitDetail } from '../../data/endpoints';
import type { MedicalHistory } from '../../data/model';
import { useAsync } from '../../lib/useAsync';
import { Button, buttonClass } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { QrCode } from '../../components/ui/QrCode';
import { Alert } from '../../components/ui/Display';
import { Async } from '../../components/ui/States';
import { ApiError } from '../../lib/api';
import type { AsyncState } from '../../lib/useAsync';
import { SoapNote } from '../visit/SoapNote';
import { PerioPrintBody } from './PerioPrint';
import { language } from '../../i18n/language';
import { listOf } from '../../i18n/text';
/**
 * Printable documents. Opening one issues (or reuses) a verification code for exactly this content; the QR code on the
 * paper leads to the public check, which says whether the record still matches what was printed.
 * Labels on the prescription are bilingual (English · Arabic) for patients and pharmacies.
 */
export function PrintFrame({ back, size, children }: { back: string; size: 'a4' | 'a5' | 'a4-wide'; children: ReactNode }) {
  return (
    <div className={`print-page print-page--${size}`}>
      <div className="print-toolbar">
        <Link to={back} className={buttonClass('secondary')}>
          <Icon name="back" size={16} /> Back
        </Link>
        <Button icon={<Icon name="printer" size={18} />} onClick={() => window.print()}>
          Print
        </Button>
        <span className="field__hint">Use your browser’s print dialog to print or save as PDF.</span>
      </div>
      <article className="print-doc">{children}</article>
    </div>
  );
}

/** Like Async, but explains why a document cannot be printed (e.g. the visit is not signed yet) instead of a generic error. */
export function PrintAsync<T>({ state, back, label, children }: { state: AsyncState<T> & { reload: () => void }; back: string; label: string; children: (data: T) => ReactNode }) {
  if (state.status === 'error' && state.error instanceof ApiError && (state.error.status === 409 || state.error.status === 404)) {
    return (
      <div className="print-page">
        <div className="print-toolbar print-toolbar--stack">
          <Alert tone="warning" title={state.error.status === 409 ? 'Nothing to print yet' : 'Not found'}>
            {state.error.message}
          </Alert>
          <Link to={back} className={buttonClass('secondary')}>
            <Icon name="back" size={16} /> Back
          </Link>
        </div>
      </div>
    );
  }
  return (
    <Async state={state} loadingLabel={label}>
      {children}
    </Async>
  );
}

export function DocHeader({ title, titleAr }: { title: string; titleAr?: string }) {
  const contacts = useClinicContacts();
  return (
    <header className="print-doc__head">
      <div>
        <div className="print-doc__brand">Dentolyra</div>
        {contacts.map((c) => (
          <div key={`${c.name}${c.phone}`} className="print-doc__sub">
            {[c.name, c.address, c.phone].filter(Boolean).map((part, i) => (
              <Fragment key={part}>
                {i > 0 && ' · '}
                <bdi>{part}</bdi>
              </Fragment>
            ))}
          </div>
        ))}
      </div>
      <h1>
        {title}
        {titleAr && language() !== 'ar' && (
          <>
            {' · '}
            <span lang="ar" dir="rtl" className="print-ar">
              {titleAr}
            </span>
          </>
        )}
      </h1>
    </header>
  );
}

export function Field({ en, ar, children }: { en: string; ar?: string; children: ReactNode }) {
  return (
    <div className="print-field">
      <dt>
        {en}
        {ar && language() !== 'ar' && (
          <>
            {' · '}
            <span lang="ar" dir="rtl" className="print-ar">
              {ar}
            </span>
          </>
        )}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Verification({ doc, signedLine }: { doc: IssuedDocument; signedLine: string }) {
  const demo = useDemoMode();
  const url = `${window.location.origin}${doc.verifyPath}`;
  return (
    <footer className="print-doc__foot">
      <div className="print-doc__sign">
        <p>{signedLine}</p>
        <p className="print-muted">Printed {formatInstant(doc.issuedAt)}{doc.issuedBy ? ` by ${doc.issuedBy}` : ''}</p>
        {demo && <p className="print-demo">Demonstration system with synthetic data. Not valid for dispensing or treatment.</p>}
      </div>
      <div className="print-doc__verify">
        <QrCode value={url} label={`Verification QR code for ${formatCode(doc.code)}`} />
        <div>
          <div className="print-muted">
            Verify{language() !== 'ar' && <> · <span lang="ar" dir="rtl">للتحقق</span></>}
          </div>
          <strong className="print-code">{formatCode(doc.code)}</strong>
          <div className="print-muted print-url">{url.replace(/^https?:\/\//, '')}</div>
        </div>
      </div>
    </footer>
  );
}

function allergyText(h: MedicalHistory) {
  return h.allergyStatus === 'Known' ? listOf(h.allergies) : h.allergyStatus === 'None' ? 'No known allergies' : 'Not recorded';
}

function PatientFields({ visit }: { visit: VisitDetail }) {
  const p = visit.patient;
  const age = ageFrom(p.dateOfBirth ?? undefined);
  return (
    <dl className="print-fields">
      <Field en="Patient" ar="المريض">
        {p.fullName} · {p.code}
      </Field>
      <Field en="Date of birth" ar="تاريخ الميلاد">
        {p.dateOfBirth ? `${formatDate(p.dateOfBirth)}${age !== undefined ? ` (${age} years)` : ''}` : '—'}
      </Field>
      <Field en="Date" ar="التاريخ">
        {visit.signedAt ? formatLongDate(visit.signedAt.slice(0, 10)) : '—'}
      </Field>
      <Field en="Doctor" ar="الطبيب">
        {visit.signedBy ?? '—'}
      </Field>
    </dl>
  );
}

/** Loads the visit and issues the document code (both must succeed before anything is shown). */
function useVisitDocument(kind: DocumentKind) {
  const { visitId = '' } = useParams();
  return { visitId, state: useAsync(() => Promise.all([clinicalApi.visit(visitId), documentApi.issue(kind, visitId)]), [visitId, kind]) };
}

export function PrescriptionPrintPage() {
  const { visitId, state } = useVisitDocument('prescription');
  return (
    <PrintAsync state={state} back={`/doctor/visits/${visitId}/review`} label="Preparing prescription">
      {([visit, doc]) => (
        <PrintFrame back={`/doctor/visits/${visitId}/review`} size="a5">
          <DocHeader title="Prescription" titleAr="وصفة طبية" />
          <PatientFields visit={visit} />
          <div className="print-allergy">
            <strong>
              Allergies{language() !== 'ar' && <> · <span lang="ar" dir="rtl">الحساسية</span></>}:
            </strong>{' '}
            {allergyText(visit.history)}
          </div>
          <ol className="print-rx" aria-label="Prescribed medicines">
            {visit.draft.prescriptions.map((rx, i) => (
              <li key={i}>
                <strong>{rx.medication}</strong>
                <span>{rx.instructions}</span>
              </li>
            ))}
          </ol>
          <Verification doc={doc} signedLine={`Electronically signed by ${visit.signedBy ?? 'the doctor'} on ${visit.signedAt ? formatLongDate(visit.signedAt.slice(0, 10)) : '—'}.`} />
        </PrintFrame>
      )}
    </PrintAsync>
  );
}

export function VisitSummaryPrintPage() {
  const { visitId, state } = useVisitDocument('visit-summary');
  return (
    <PrintAsync state={state} back={`/doctor/visits/${visitId}/review`} label="Preparing visit summary">
      {([visit, doc]) => (
        <PrintFrame back={`/doctor/visits/${visitId}/review`} size="a4">
          <DocHeader title="Visit summary" />
          <PatientFields visit={visit} />
          <SoapNote draft={visit.draft} history={visit.history} visit={visit} />
          {visit.amendments.length > 0 && (
            <section className="print-section">
              <h2>Amendments</h2>
              <ul>
                {visit.amendments.map((a) => (
                  <li key={a.id}>
                    {formatInstantDay(a.createdAt)} · {a.author}: {a.reason} — {a.text}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Verification doc={doc} signedLine={`Signed by ${visit.signedBy ?? 'the doctor'} on ${visit.signedAt ? formatLongDate(visit.signedAt.slice(0, 10)) : '—'}. Contains confidential health information.`} />
        </PrintFrame>
      )}
    </PrintAsync>
  );
}

/** The signed six-point periodontal chart of one visit (Phase 7). */
export function PerioPrintPage() {
  const { visitId, state } = useVisitDocument('perio-chart');
  const back = state.data ? `/doctor/patients/${state.data[0].patient.id}?view=perio` : `/doctor/visits/${visitId}/review`;
  return (
    <PrintAsync state={state} back={back} label="Preparing the periodontal chart">
      {([visit, doc]) => (
        <PrintFrame back={back} size="a4-wide">
          <DocHeader title="Periodontal chart" />
          <PatientFields visit={visit} />
          <PerioPrintBody visit={visit} chart={visit.draft.perio!} />
          <Verification doc={doc} signedLine={`Charted and signed by ${visit.signedBy ?? 'the doctor'} on ${visit.signedAt ? formatLongDate(visit.signedAt.slice(0, 10)) : '—'}. Contains confidential health information.`} />
        </PrintFrame>
      )}
    </PrintAsync>
  );
}

/** An approved explanation for the patient, in the language it was written in. */
export function ExplanationPrintPage() {
  const { id = '' } = useParams();
  const demo = useDemoMode();
  const state = useAsync(() => explanationApi.one(id), [id]);
  const back = state.data ? `/doctor/patients/${state.data.patient.id}/explain` : '/doctor/patients';
  return (
    <PrintAsync state={state} back={back} label="Preparing the explanation">
      {({ patient, explanation: x }) => (
        <PrintFrame back={back} size="a5">
          <DocHeader title="Your explanation" titleAr="شرح ليك" />
          <p>
            <strong>{patient.fullName}</strong> · {patient.code}
          </p>
          <p className={`explain-body${x.language === 'ar' ? ' print-ar' : ''}`} lang={x.language} dir={x.language === 'ar' ? 'rtl' : 'ltr'}>
            {x.text}
          </p>
          <footer className="print-doc__foot">
            <div className="print-doc__sign">
              <p>
                Approved by {x.approvedBy} on {formatLongDate(x.approvedAt.slice(0, 10))}.
              </p>
              {demo && <p className="print-demo">Demonstration system with synthetic data.</p>}
            </div>
          </footer>
        </PrintFrame>
      )}
    </PrintAsync>
  );
}

export function PlanPrintPage() {
  const { planId = '' } = useParams();
  const state = useAsync(() => Promise.all([planApi.get(planId), documentApi.issue('plan', planId)]), [planId]);
  return (
    <PrintAsync state={state} back={`/doctor/plans/${planId}`} label="Preparing treatment plan">
      {([plan, doc]) => (
        <PrintFrame back={`/doctor/plans/${planId}`} size="a4">
          <DocHeader title="Treatment plan" />
          <dl className="print-fields">
            <Field en="Patient">
              {plan.patient.fullName} · {plan.patient.code}
            </Field>
            <Field en="Plan">{plan.title}</Field>
            <Field en="Prepared by">{plan.createdBy ?? '—'}</Field>
            <Field en="Presented">{plan.presentedAt ? formatLongDate(plan.presentedAt.slice(0, 10)) : '—'}</Field>
          </dl>
          {plan.notes && <p>{plan.notes}</p>}
          {plan.options
            .filter((o) => !plan.acceptedOptionId || o.id === plan.acceptedOptionId)
            .map((o) => (
              <section key={o.id} className="print-section">
                <h2>
                  {o.title}
                  {o.recommended ? ' (recommended)' : ''}
                  {plan.acceptedOptionId === o.id ? ' — accepted' : ''}
                </h2>
                <p className="print-muted">
                  {o.summary.items} item{o.summary.items === 1 ? '' : 's'} · about {o.summary.visits} visit{o.summary.visits === 1 ? '' : 's'}{o.summary.invasive.length ? ` · includes invasive care: ${listOf(o.summary.invasive)}` : ''}
                </p>
                {o.benefits && <p>Benefits: {o.benefits}</p>}
                {o.considerations && <p>Risks and considerations: {o.considerations}</p>}
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Phase</th>
                      <th>Treatment</th>
                      <th>Tooth</th>
                      <th>Priority</th>
                      <th>Visits</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.items.map((i) => (
                      <tr key={i.id}>
                        <td>{PLAN_PHASES[i.phase - 1]}</td>
                        <td>
                          {i.procedure}
                          {i.note ? ` (${i.note})` : ''}
                        </td>
                        <td>{i.tooth ?? '—'}</td>
                        <td>{i.priority}</td>
                        <td>{i.estimatedVisits}</td>
                        <td>{i.progress.state === 'done' ? `Done ${i.progress.date ? formatDate(i.progress.date) : ''}` : 'Planned'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          {plan.consent && (
            <section className="print-section">
              <h2>{plan.consent.decision === 'Accepted' ? 'Consent' : 'Informed refusal'}</h2>
              <p>{plan.consent.consentText}</p>
              <img className="print-signature" src={plan.consent.signature} alt={`Signature of ${plan.consent.signerName}`} />
              <p className="print-muted">
                {plan.consent.signerName} ({plan.consent.signerRelationship}) · {formatInstant(plan.consent.recordedAt)} · witnessed by {plan.consent.recordedBy}
              </p>
            </section>
          )}
          <Verification doc={doc} signedLine={`Status: ${plan.status === 'Presented' ? 'awaiting the patient’s decision' : plan.status.toLowerCase()}.`} />
        </PrintFrame>
      )}
    </PrintAsync>
  );
}
