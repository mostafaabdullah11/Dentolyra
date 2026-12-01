import { useState, type Dispatch, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../data/dates';
import type { ClinicalSummary, Patient } from '../../data/types';
import { AllergyBanner } from '../../components/domain/Clinical';
import { ALL_TEETH, toothName, ToothChart } from '../../components/domain/ToothChart';
import { Button, PendingButton, PHASE_FOR } from '../../components/ui/Button';
import { ChipMultiSelect, RadioChips } from '../../components/ui/Choice';
import { Alert, Badge, Summary } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { EmptyState } from '../../components/ui/States';
import { CATALOG, finalizeBlockers, type DraftAction, type StepId, type VisitDraft } from './visitDraft';

export interface StepProps {
  draft: VisitDraft;
  dispatch: Dispatch<DraftAction>;
  patient: Patient;
  clinical: ClinicalSummary;
  stepHref: (step: StepId) => string;
}

const TOOTH_OPTIONS = ALL_TEETH.map((n) => ({ value: String(n), label: toothName(n) }));

function StepIntro({ title, children, n }: { title: string; children: ReactNode; n: number }) {
  return (
    <div className="step-intro">
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
      <Badge tone="info" dot={false}>
        Step {n} of 6
      </Badge>
    </div>
  );
}

function ItemList({ items, onRemove, empty }: { items: { key: string; title: ReactNode; meta?: ReactNode; label: string }[]; onRemove: (i: number) => void; empty: ReactNode }) {
  if (!items.length) return <>{empty}</>;
  return (
    <ul className="list list--boxed">
      {items.map((item, i) => (
        <li key={item.key} className="list__item">
          <div>
            <div className="list__title">{item.title}</div>
            {item.meta && <div className="list__meta">{item.meta}</div>}
          </div>
          <Button variant="link" size="sm" onClick={() => onRemove(i)} aria-label={`Remove ${item.label}`}>
            Remove
          </Button>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- 1. History ---------------- */
export function HistoryStep({ draft, dispatch, clinical }: StepProps) {
  return (
    <div className="stack">
      <StepIntro n={1} title="Review medical history">
        Safety first. Confirm medical information before clinical decisions or prescriptions.
      </StepIntro>
      <AllergyBanner summary={clinical} />
      <div className="grid-2">
        <section className="subcard">
          <h3>Known history</h3>
          {clinical.medicalHistory.length ? (
            <ul className="checklist">
              {clinical.medicalHistory.map((h) => (
                <li key={h}>
                  <Icon name="check" size={16} /> {h}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No medical history recorded yet. Ask the patient and document unknowns as unknown.</p>
          )}
        </section>
        <section className="subcard">
          <h3>Recent encounters</h3>
          {clinical.encounters.length ? (
            <dl className="pairs">
              {clinical.encounters.map((e) => (
                <div key={e.date + e.title}>
                  <dt>{formatDate(e.date)}</dt>
                  <dd>{e.title}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="muted">No previous encounters at this clinic.</p>
          )}
        </section>
      </div>
      <p className="note">
        Incomplete or uncertain details should be documented as unknown rather than guessed. Changes to the record are
        attributed to you with a timestamp.
      </p>
      <CheckboxField
        checked={draft.historyReviewed}
        onChange={(v) => dispatch({ type: 'set', patch: { historyReviewed: v } })}
        label="I reviewed the available history and confirmed the important details with the patient."
      />
    </div>
  );
}

/* ---------------- 2. Diagnosis ---------------- */
export function DiagnosisStep({ draft, dispatch, stepHref }: StepProps) {
  const set = (patch: Partial<VisitDraft>) => dispatch({ type: 'set', patch });
  return (
    <div className="stack">
      <StepIntro n={2} title="Diagnosis">
        Guided, structured documentation. Select findings and assessment; add free text only when needed.
      </StepIntro>
      <Alert tone="info">
        Findings and assessments are entered by you. Dental Clinic never generates a diagnosis or treatment recommendation.
      </Alert>
      <section className="subcard">
        <ChipMultiSelect
          label="1. Chief complaint"
          hint="Choose all that apply."
          options={CATALOG.complaints}
          value={draft.complaints}
          onChange={(complaints) => set({ complaints })}
        />
      </section>
      <div className="grid-2">
        <section className="subcard">
          <SelectField
            label="2. Clinical assessment"
            placeholder="Select an assessment"
            value={draft.category}
            onChange={(e) => set({ category: e.target.value })}
            options={CATALOG.categories.map((c) => ({ value: c, label: c }))}
          />
        </section>
        <section className="subcard">
          <RadioChips
            label="3. Severity / priority"
            hint="Your clinical estimate — never calculated automatically."
            options={CATALOG.severity}
            value={draft.severity}
            onChange={(severity) => set({ severity })}
          />
        </section>
      </div>
      <section className="subcard">
        <div className="row row--between">
          <SelectField
            className="field--wide"
            label="4. Tooth / affected area"
            placeholder="Not tooth-specific"
            value={draft.tooth}
            onChange={(e) => set({ tooth: e.target.value })}
            options={TOOTH_OPTIONS}
          />
          <Link to={stepHref('chart')} className="btn btn--link btn--sm">
            Choose on dental chart <Icon name="arrow" size={16} />
          </Link>
        </div>
      </section>
      <section className="subcard">
        <ChipMultiSelect
          label="5. Observed findings"
          options={CATALOG.findings}
          value={draft.findings}
          onChange={(findings) => set({ findings })}
        />
      </section>
      <TextareaField
        label="Clinical notes (optional)"
        hint="For nuance the selections above cannot capture. Avoid unsupported conclusions."
        maxLength={800}
        value={draft.notes}
        onChange={(e) => set({ notes: e.target.value })}
      />
    </div>
  );
}

/* ---------------- 3. Dental chart ---------------- */
export function ChartStep({ draft, dispatch }: StepProps) {
  const [selected, setSelected] = useState<number>(Number(draft.tooth) || 46);
  const [finding, setFinding] = useState(draft.toothFindings[selected] ?? '');
  const recorded = Object.entries(draft.toothFindings).map(([t, f]) => ({ tooth: Number(t), finding: f }));

  function select(n: number) {
    setSelected(n);
    setFinding(draft.toothFindings[n] ?? '');
  }

  return (
    <div className="stack">
      <StepIntro n={3} title="Dental chart">
        Select a tooth, then record a finding. Arrow keys move between teeth.
      </StepIntro>
      <div className="chart-layout">
        <div className="subcard">
          <ToothChart selected={selected} onSelect={select} findings={draft.toothFindings} />
          <p className="field__hint" style={{ textAlign: 'center' }}>
            Accessible 2D chart (FDI). The interactive 3D model is added in Phase 5.
          </p>
        </div>
        <div className="stack">
          <section className="subcard" aria-live="polite">
            <div className="eyebrow">Selected tooth</div>
            <h3 className="chart-selected">{toothName(selected)}</h3>
            <div className="stack stack--sm">
              <SelectField
                label="Finding"
                placeholder="Select a finding"
                value={finding}
                onChange={(e) => setFinding(e.target.value)}
                options={CATALOG.toothFindings.map((f) => ({ value: f, label: f }))}
              />
              <Button
                block
                icon={<Icon name="check" size={18} />}
                disabled={!finding}
                onClick={() => dispatch({ type: 'setToothFinding', tooth: selected, finding })}
              >
                Record finding
              </Button>
              <Button
                block
                variant="secondary"
                disabled={draft.tooth === String(selected)}
                onClick={() => dispatch({ type: 'set', patch: { tooth: String(selected) } })}
              >
                {draft.tooth === String(selected) ? 'Used in Diagnosis' : 'Use this tooth in Diagnosis'}
              </Button>
            </div>
          </section>
          <section className="subcard">
            <h3>Recorded teeth ({recorded.length})</h3>
            <ItemList
              items={recorded.map((r) => ({ key: String(r.tooth), title: `Tooth ${r.tooth}`, meta: r.finding, label: `finding on tooth ${r.tooth}` }))}
              onRemove={(i) => dispatch({ type: 'clearToothFinding', tooth: recorded[i]!.tooth })}
              empty={<p className="muted">No findings recorded yet.</p>}
            />
          </section>
        </div>
      </div>
    </div>
  );
}

/* ---------------- 4. Treatment ---------------- */
export function TreatmentStep({ draft, dispatch }: StepProps) {
  const [procedure, setProcedure] = useState('');
  const [tooth, setTooth] = useState(draft.tooth);
  return (
    <div className="stack">
      <StepIntro n={4} title="Treatment plan">
        Add the next steps linked to a tooth or the overall assessment. Optional when nothing is needed.
      </StepIntro>
      <div className="form-grid">
        <SelectField
          label="Treatment / next step"
          placeholder="Select a procedure"
          value={procedure}
          onChange={(e) => setProcedure(e.target.value)}
          options={CATALOG.procedures.map((p) => ({ value: p, label: p }))}
        />
        <SelectField
          label="Tooth (if applicable)"
          placeholder="Not tooth-specific"
          value={tooth}
          onChange={(e) => setTooth(e.target.value)}
          options={TOOTH_OPTIONS}
        />
      </div>
      <div>
        <Button
          icon={<Icon name="plus" size={18} />}
          disabled={!procedure}
          onClick={() => {
            dispatch({ type: 'addPlan', item: { procedure, tooth } });
            setProcedure('');
          }}
        >
          Add to plan
        </Button>
      </div>
      <h3>Planned steps ({draft.plan.length})</h3>
      <ItemList
        items={draft.plan.map((p, i) => ({ key: `${i}-${p.procedure}`, title: p.procedure, meta: p.tooth ? `Tooth ${p.tooth}` : 'General plan', label: p.procedure }))}
        onRemove={(index) => dispatch({ type: 'removePlan', index })}
        empty={<EmptyState compact icon="clipboard" title="No treatment added" body="Select a procedure above, or continue if no treatment is needed." />}
      />
    </div>
  );
}

/* ---------------- 5. Prescription ---------------- */
export function PrescriptionStep({ draft, dispatch, clinical }: StepProps) {
  const [medication, setMedication] = useState('');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string>();
  return (
    <div className="stack">
      <StepIntro n={5} title="Prescription">
        Add medication only if needed. Concluding a visit with no prescription is a valid outcome.
      </StepIntro>
      <AllergyBanner summary={clinical} context="prescribing" />
      <div className="form-grid">
        <TextField
          label="Medication"
          autoComplete="off"
          value={medication}
          error={error && !medication.trim() ? error : undefined}
          onChange={(e) => setMedication(e.target.value)}
        />
        <TextField
          label="Instructions"
          hint="Dose, frequency and duration, as you would write them."
          autoComplete="off"
          value={instructions}
          error={error && !instructions.trim() ? error : undefined}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>
      <div>
        <Button
          icon={<Icon name="pill" size={18} />}
          onClick={() => {
            if (!medication.trim() || !instructions.trim()) {
              setError('Required to add a prescription item.');
              return;
            }
            dispatch({ type: 'addPrescription', item: { medication: medication.trim(), instructions: instructions.trim() } });
            setMedication('');
            setInstructions('');
            setError(undefined);
          }}
        >
          Add to prescription
        </Button>
      </div>
      <h3>Draft prescription ({draft.prescriptions.length})</h3>
      <ItemList
        items={draft.prescriptions.map((p, i) => ({ key: `${i}-${p.medication}`, title: p.medication, meta: p.instructions, label: p.medication }))}
        onRemove={(index) => dispatch({ type: 'removePrescription', index })}
        empty={<EmptyState compact icon="pill" title="No medication added" body="That is fine when no prescription is needed." />}
      />
      <p className="note">No automated dosage, interaction or allergy checking is performed. Verify against an approved clinical source.</p>
    </div>
  );
}

/* ---------------- 6. Review & finalize ---------------- */
export function ReviewStep({ draft, dispatch, patient, clinical, stepHref }: StepProps) {
  const blockers = finalizeBlockers(draft);
  return (
    <div className="stack">
      <StepIntro n={6} title="Review & finalize">
        One final check. Confirm the patient and your entries before signing.
      </StepIntro>
      <Summary
        items={[
          { label: 'Patient', value: `${patient.fullName} · ${patient.id}` },
          { label: 'Allergies', value: clinical.allergies.length ? clinical.allergies.join(', ') : clinical.historyComplete ? 'None documented' : 'Not reviewed' },
          { label: 'Chief complaint', value: draft.complaints.join(', ') || 'Not entered' },
          { label: 'Assessment', value: [draft.category, draft.severity, draft.tooth && `tooth ${draft.tooth}`].filter(Boolean).join(' · ') || 'Not entered' },
          { label: 'Findings', value: draft.findings.join(', ') || 'None selected' },
          { label: 'Dental chart', value: `${Object.keys(draft.toothFindings).length} teeth with findings` },
          { label: 'Treatment plan', value: draft.plan.length ? `${draft.plan.length} step(s)` : 'None' },
          { label: 'Prescription', value: draft.prescriptions.length ? `${draft.prescriptions.length} item(s)` : 'None' },
        ]}
      />
      <section className="subcard">
        <ChipMultiSelect
          label="Referral (optional)"
          options={CATALOG.referrals}
          value={draft.referrals}
          onChange={(referrals) => dispatch({ type: 'set', patch: { referrals } })}
        />
      </section>
      {blockers.length ? (
        <Alert tone="warning" title="Before you finalize">
          <ul className="blockers">
            {blockers.map((b) => (
              <li key={b.message}>
                <Link to={stepHref(b.step)}>{b.message}</Link>
              </li>
            ))}
          </ul>
        </Alert>
      ) : (
        <Alert tone="success">Required documentation is complete.</Alert>
      )}
      <CheckboxField
        checked={draft.reviewConfirmed}
        disabled={blockers.length > 0}
        onChange={(v) => dispatch({ type: 'set', patch: { reviewConfirmed: v } })}
        label={
          <>
            I confirm these entries belong to <strong>{patient.fullName}</strong> ({patient.id}) and I have reviewed them.
          </>
        }
      />
      <div className="row row--between">
        <p className="note" style={{ margin: 0 }}>
          Signed visits cannot be edited; corrections are added as dated, attributed amendments.
        </p>
        <PendingButton phase={PHASE_FOR.clinical} align="end" icon={<Icon name="check" size={18} />}>
          Finalize visit
        </PendingButton>
      </div>
    </div>
  );
}
