import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { formatDate } from '../../data/dates';
import { documentApi, formatCode } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Alert, Card } from '../../components/ui/Display';
import { TextField } from '../../components/ui/Field';
import { LoadingState } from '../../components/ui/States';

const KIND: Record<string, string> = { prescription: 'Prescription', 'visit-summary': 'Visit summary', plan: 'Treatment plan' };

/** Public check of a printed document's code (from the QR code or typed in). Shows only what is needed to compare with the paper. */
export function VerifyPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const state = useAsync(() => (code ? documentApi.verify(code) : Promise.resolve(null)), [code]);

  return (
    <div className="public-container section section--tight stack" style={{ maxWidth: 760 }}>
      <h1 className="page-header__title">Check a printed document</h1>
      <p className="muted">Scan the QR code on a Dental Clinic prescription, visit summary or treatment plan, or type the code printed under it.</p>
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
          <Card title={state.data.title ?? KIND[state.data.kind]} subtitle={`${state.data.clinic} · issued ${formatDate(state.data.issuedOn)}${state.data.issuedBy ? ` by ${state.data.issuedBy}` : ''}`}>
            <div className="stack">
              {state.data.status === 'valid' ? (
                <Alert tone="success" title="Matches the clinic’s record">
                  The record has not changed since this document was printed.
                </Alert>
              ) : (
                <Alert tone="warning" title="The record has changed since printing">
                  This printout is out of date: the visit was amended or the plan was revised afterwards. Ask the clinic for a current copy.
                </Alert>
              )}
              <dl className="pairs">
                <div>
                  <dt>Patient</dt>
                  <dd>
                    {state.data.patient}
                    {state.data.birthYear ? ` · born ${state.data.birthYear}` : ''}
                  </dd>
                </div>
                {state.data.documentDate && (
                  <div>
                    <dt>Date</dt>
                    <dd>{formatDate(state.data.documentDate)}</dd>
                  </div>
                )}
                {state.data.doctor && (
                  <div>
                    <dt>Doctor</dt>
                    <dd>{state.data.doctor}</dd>
                  </div>
                )}
                {state.data.lines.length > 0 && (
                  <div>
                    <dt>{state.data.kind === 'prescription' ? 'Medicines' : 'Details'}</dt>
                    <dd>
                      <ul className="verify-lines">
                        {state.data.lines.map((l) => (
                          <li key={l}>{l}</li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                )}
              </dl>
              <p className="field__hint">For privacy, this check shows only initials and what is needed to match the paper (no diagnoses, notes or dosing). It confirms the document; it does not replace contacting the clinic.</p>
            </div>
          </Card>
        ) : null)}
    </div>
  );
}
