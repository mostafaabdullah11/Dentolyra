import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { formatDate } from '../../data/dates';
import { documentApi, formatCode, type ConfirmField, type DocumentCheck } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Alert, Card } from '../../components/ui/Display';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { LoadingState } from '../../components/ui/States';

const KIND: Record<string, string> = { prescription: 'Prescription', 'visit-summary': 'Visit summary', plan: 'Treatment plan', 'perio-chart': 'Periodontal chart', invoice: 'Invoice', receipt: 'Receipt' };
const FIELD: Record<ConfirmField, { label: string; hint: string; placeholder: string }> = {
  patient: { label: 'Patient’s full name', hint: 'As printed on the document.', placeholder: 'Full name' },
  birthDate: { label: 'Date of birth', hint: 'As printed on the document.', placeholder: 'YYYY-MM-DD' },
  medicine: { label: 'A medicine', hint: 'The medicine name, with or without the strength.', placeholder: 'e.g. Paracetamol 500 mg' },
};

/**
 * Public check of a printed document's code (from the QR code or typed in).
 * It reveals nothing about the patient: the reader learns whether the clinic issued the document and whether the
 * electronic record still matches, and can confirm details read from the paper (the server only answers "matches" or not).
 */
export function VerifyPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const state = useAsync(() => (code ? documentApi.verify(code) : Promise.resolve(null)), [code]);

  return (
    <div className="public-container section section--tight stack verify" style={{ maxWidth: 760 }}>
      <h1 className="page-header__title">Check a printed document</h1>
      <p className="muted">Scan the QR code on a Dental Clinic prescription, visit summary, treatment plan or periodontal chart, or type the code printed under it.</p>
      <form
        className="row"
        style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) navigate(`/verify/${typed.trim()}`);
        }}
      >
        <TextField label="Document code" placeholder="ABCD-EFGH-JKMN" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit">Check</Button>
      </form>
      {code &&
        (state.status === 'loading' ? (
          <LoadingState label="Checking the document" />
        ) : state.status === 'error' ? (
          <Alert tone="error" title={state.error instanceof ApiError && state.error.status === 404 ? 'Unknown code' : 'Could not check the code'}>
            {state.error instanceof ApiError && state.error.status === 404 ? `No document with the code ${formatCode(code.toUpperCase().replace(/[^A-Z0-9]/g, ''))} was issued by the clinic. Check the code on the paper.` : errorMessage(state.error)}
          </Alert>
        ) : state.data ? (
          <Result code={code} doc={state.data} />
        ) : null)}
    </div>
  );
}

function Result({ code, doc }: { code: string; doc: DocumentCheck }) {
  return (
    <Card title={doc.title ?? KIND[doc.kind]} subtitle={`${doc.clinic} · issued ${formatDate(doc.issuedOn)}${doc.issuedBy ? ` by ${doc.issuedBy}` : ''}`}>
      <div className="stack">
        <ol className="verify-checks" aria-label="What this check confirms">
          <li className="is-ok">
            <Icon name="check" size={18} />
            <div>
              <strong>Issued by the clinic</strong>
              <span>A {KIND[doc.kind].toLowerCase()} with this code was printed on {formatDate(doc.issuedOn)}.</span>
            </div>
          </li>
          {doc.status === 'valid' ? (
            <li className="is-ok">
              <Icon name="check" size={18} />
              <div>
                <strong>Matches the clinic’s record</strong>
                <span>The electronic record has not changed since this document was printed.</span>
              </div>
            </li>
          ) : (
            <li className="is-warn">
              <Icon name="alert" size={18} />
              <div>
                <strong>The record has changed since printing</strong>
                <span>The visit was amended or the plan was revised afterwards. This printout is out of date: ask the clinic for a current copy.</span>
              </div>
            </li>
          )}
          <li className="is-info">
            <Icon name="info" size={18} />
            <div>
              <strong>The paper itself is not checked by the code</strong>
              <span>Someone could alter the printed text and keep the code. Confirm details from the paper below.</span>
            </div>
          </li>
        </ol>
        <dl className="pairs">
          {doc.documentDate && (
            <div>
              <dt>Document date</dt>
              <dd>{formatDate(doc.documentDate)}</dd>
            </div>
          )}
          {doc.doctor && (
            <div>
              <dt>Doctor</dt>
              <dd>{doc.doctor}</dd>
            </div>
          )}
          {doc.facts.length > 0 && (
            <div>
              <dt>On the record</dt>
              <dd>{doc.facts.join(' · ')}</dd>
            </div>
          )}
        </dl>
        {doc.canConfirm.length > 0 && <ConfirmDetail code={code} fields={doc.canConfirm} />}
        <p className="field__hint">
          For privacy this page shows no patient name, date of birth, medicines or clinical details. A detail you type is compared on the server and is not stored. It does not replace contacting the clinic.
        </p>
      </div>
    </Card>
  );
}

function ConfirmDetail({ code, fields }: { code: string; fields: ConfirmField[] }) {
  const [field, setField] = useState<ConfirmField>(fields.includes('medicine') ? 'medicine' : fields[0]);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ field: ConfirmField; value: string; match: boolean; current: boolean } | { error: string } | null>(null);
  const meta = FIELD[field];

  return (
    <section className="verify-confirm" aria-labelledby="verify-confirm-title">
      <h2 id="verify-confirm-title">Check a detail from the paper</h2>
      <form
        className="verify-confirm__form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (value.trim().length < 3) return;
          setBusy(true);
          try {
            const r = await documentApi.confirm(code, field, value.trim());
            setResult({ field, value: value.trim(), match: r.match, current: r.againstCurrentRecord });
          } catch (err) {
            setResult({ error: errorMessage(err) });
          } finally {
            setBusy(false);
          }
        }}
      >
        <SelectField
          label="Detail"
          value={field}
          options={fields.map((f) => ({ value: f, label: FIELD[f].label }))}
          onChange={(e) => {
            setField(e.target.value as ConfirmField);
            setValue('');
            setResult(null);
          }}
        />
        <TextField label={meta.label} hint={meta.hint} placeholder={meta.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" variant="secondary" loading={busy} disabled={value.trim().length < 3}>
          Confirm
        </Button>
      </form>
      <div aria-live="polite">
        {result && 'error' in result && <Alert tone="error">{result.error}</Alert>}
        {result && !('error' in result) && (
          <Alert tone={result.match ? 'success' : 'warning'} title={result.match ? 'Matches' : 'Does not match'}>
            {result.match
              ? `“${result.value}” matches the ${result.current ? 'current' : 'printed'} record.`
              : `“${result.value}” does not match the ${result.current ? 'current' : 'printed'} record. Check the spelling, or contact the clinic: the paper may have been altered.`}
          </Alert>
        )}
      </div>
    </section>
  );
}
