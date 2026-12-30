import type { Examination } from '../../data/endpoints';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert } from '../../components/ui/Display';
import { SelectField, TextField } from '../../components/ui/Field';
import { SafetyAlerts } from '../../components/domain/Clinical';
import { StepIntro, type StepProps } from './VisitSteps';
import { EXAM, examErrors } from './visitDraft';
import { PerioSection } from '../perio/PerioSection';

const options = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));
/** '' → null; otherwise a whole number (non-numeric input is ignored by the number field). */
const toNumber = (v: string) => (v.trim() === '' ? null : Math.trunc(Number(v)));

/* ---------------- 2. Examination ---------------- */
export function ExamStep({ draft, dispatch, alerts, readOnly, visit }: StepProps) {
  const exam = draft.examination;
  const set = (patch: Partial<Examination>) => dispatch({ type: 'setExam', patch });
  const errors = examErrors(exam);
  const site = (name: string) => exam.softTissue.find((t) => t.site === name);
  const bpAlerts = alerts.filter((a) => a.code.startsWith('bp_'));
  const bpe = exam.bpe.length === 6 ? exam.bpe : ['', '', '', '', '', ''];
  const setBpe = (i: number, code: string) => {
    const next = bpe.map((c, j) => (j === i ? code : c));
    set({ bpe: next.some(Boolean) ? next : [] });
  };

  return (
    <div className="stack">
      <StepIntro n={2} title="Examination">
        Record what you examined. Anything left blank is shown as “not examined”, never as normal.
      </StepIntro>

      <section className="subcard stack stack--sm" aria-label="Vital signs">
        <h3>Vital signs</h3>
        <div className="exam-grid">
          <TextField label="Systolic (mmHg)" type="number" inputMode="numeric" min={60} max={260} value={exam.bpSystolic ?? ''} disabled={readOnly} onChange={(e) => set({ bpSystolic: toNumber(e.target.value) })} />
          <TextField label="Diastolic (mmHg)" type="number" inputMode="numeric" min={30} max={160} value={exam.bpDiastolic ?? ''} disabled={readOnly} onChange={(e) => set({ bpDiastolic: toNumber(e.target.value) })} />
          <TextField label="Pulse (per min)" type="number" inputMode="numeric" min={30} max={220} value={exam.pulse ?? ''} disabled={readOnly} error={errors.pulse} onChange={(e) => set({ pulse: toNumber(e.target.value) })} />
        </div>
        {errors.bp && (
          <p className="field__error" role="alert">
            {errors.bp}
          </p>
        )}
        {bpAlerts.length > 0 && <SafetyAlerts compact title="Blood pressure check" alerts={bpAlerts} />}
      </section>

      <section className="subcard stack stack--sm" aria-label="Extra-oral examination">
        <h3>Extra-oral</h3>
        <div className="exam-grid">
          <SelectField label="Facial symmetry" placeholder="Not examined" value={exam.facialSymmetry ?? ''} disabled={readOnly} options={options(EXAM.facialSymmetry)} onChange={(e) => set({ facialSymmetry: e.target.value || null })} />
          <SelectField label="TMJ" placeholder="Not examined" value={exam.tmj ?? ''} disabled={readOnly} options={options(EXAM.tmj)} onChange={(e) => set({ tmj: e.target.value || null })} />
          <SelectField label="Lymph nodes" placeholder="Not examined" value={exam.lymphNodes ?? ''} disabled={readOnly} options={options(EXAM.lymphNodes)} onChange={(e) => set({ lymphNodes: e.target.value || null })} />
          <TextField label="Maximum opening (mm)" type="number" inputMode="numeric" min={0} max={80} value={exam.maxOpeningMm ?? ''} disabled={readOnly} error={errors.maxOpeningMm} onChange={(e) => set({ maxOpeningMm: toNumber(e.target.value) })} />
        </div>
        <TextField label="Extra-oral notes (optional)" maxLength={300} value={exam.extraOralNote ?? ''} disabled={readOnly} onChange={(e) => set({ extraOralNote: e.target.value || null })} />
      </section>

      <section className="subcard stack stack--sm" aria-label="Intra-oral soft tissues">
        <div className="row row--between">
          <h3>Intra-oral soft tissues</h3>
          {!readOnly && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => EXAM.softTissueSites.filter((s) => !site(s)).forEach((s) => dispatch({ type: 'setSoftTissue', site: s, status: 'Normal' }))}
            >
              Mark remaining sites normal
            </Button>
          )}
        </div>
        <ul className="soft-tissue">
          {EXAM.softTissueSites.map((name) => {
            const t = site(name);
            return (
              <li key={name} className="soft-tissue__row">
                <span className="soft-tissue__site">{name}</span>
                {readOnly ? (
                  <span>{t ? t.status : 'Not examined'}</span>
                ) : (
                  <Segmented
                    label={`${name} finding`}
                    value={t?.status ?? 'none'}
                    onChange={(v) => dispatch({ type: 'setSoftTissue', site: name, status: v === 'none' ? null : v })}
                    options={[
                      { value: 'none', label: 'Not examined' },
                      { value: 'Normal', label: 'Normal' },
                      { value: 'Abnormal', label: 'Abnormal' },
                    ]}
                  />
                )}
                {t?.status === 'Abnormal' && (
                  <TextField
                    className="field--grow"
                    label={`Describe ${name.toLowerCase()} finding`}
                    maxLength={200}
                    value={t.note ?? ''}
                    disabled={readOnly}
                    onChange={(e) => dispatch({ type: 'setSoftTissue', site: name, status: 'Abnormal', note: e.target.value })}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {errors.softTissue && (
          <p className="field__error" role="alert">
            {errors.softTissue}
          </p>
        )}
      </section>

      <div className="grid-2">
        <section className="subcard stack stack--sm" aria-label="Oral hygiene">
          <h3>Oral hygiene</h3>
          {readOnly ? (
            <p>{exam.oralHygiene ?? 'Not recorded'}</p>
          ) : (
            <Segmented
              label="Oral hygiene"
              value={exam.oralHygiene ?? 'none'}
              onChange={(v) => set({ oralHygiene: v === 'none' ? null : v })}
              options={[{ value: 'none', label: 'Not recorded' }, ...options(EXAM.oralHygiene)]}
            />
          )}
        </section>
        <section className="subcard stack stack--sm" aria-label="Basic periodontal examination">
          <h3>Periodontal screening (BPE)</h3>
          {/* Clinical view in both languages. The patient's right stays on the viewer's left. */}
          <div className="bpe-grid" dir="ltr" role="group" aria-label="BPE sextant codes">
            {[0, 1, 2, 5, 4, 3].map((i) => (
              <SelectField
                key={i}
                label={EXAM.bpeSextants[i]!}
                placeholder="–"
                value={bpe[i] ?? ''}
                disabled={readOnly}
                options={options(EXAM.bpe)}
                onChange={(e) => setBpe(i, e.target.value)}
              />
            ))}
          </div>
          <p className="field__hint">Codes 0–4; * marks furcation involvement; X = no functional teeth in the sextant.</p>
        </section>
      </div>
      <PerioSection draft={draft} dispatch={dispatch} visit={visit} readOnly={readOnly} />
      <Alert tone="info">Examination entries are yours. The only automatic check here is the rule-based blood-pressure prompt.</Alert>
    </div>
  );
}
