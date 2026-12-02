import { ageFrom } from '../../data/dates';
import type { MedicalHistory, PatientSummary } from '../../data/model';
import { Badge, initials } from '../ui/Display';
import { Icon } from '../ui/Icon';

/** Name + stable patient ID: always visible while documenting a visit (identity safety). */
export function PatientIdentity({ patient, extra, asHeading = false }: { patient: PatientSummary; extra?: string; /** Render the name as the page's h1. */ asHeading?: boolean }) {
  const age = ageFrom(patient.dateOfBirth ?? undefined);
  return (
    <div className="identity">
      <span className="avatar avatar--lg" aria-hidden="true">
        {initials(patient.fullName)}
      </span>
      <div>
        {asHeading ? <h1 className="identity__name">{patient.fullName}</h1> : <div className="identity__name">{patient.fullName}</div>}
        <div className="identity__meta">
          Patient ID <strong>{patient.code}</strong>
          {age !== undefined && ` · ${age} years`}
          {extra && ` · ${extra}`}
        </div>
      </div>
    </div>
  );
}

/**
 * Allergy status that is never ambiguous: Known (red), None documented (green, still confirm),
 * or Unknown (amber). Unknown is never shown as "None". No invented interactions.
 */
export function AllergyBanner({ history, context = 'general' }: { history: MedicalHistory; context?: 'general' | 'prescribing' }) {
  if (history.allergyStatus === 'Known') {
    return (
      <div className="allergy allergy--present" role="note" aria-label="Allergy alert">
        <Icon name="alert" size={18} />
        <div>
          <strong>Allergy: {history.allergies.join(', ')}</strong>
          {context === 'prescribing'
            ? 'Review allergies and contraindications against an approved clinical source before prescribing.'
            : 'Confirm with the patient before treatment or prescribing.'}
        </div>
      </div>
    );
  }
  if (history.allergyStatus === 'Unknown') {
    return (
      <div className="allergy allergy--unknown" role="note" aria-label="Allergy status unknown">
        <Icon name="alert" size={18} />
        <div>
          <strong>Allergies unknown</strong>
          Not yet recorded. Ask the patient and record the answer — do not assume none.
        </div>
      </div>
    );
  }
  return (
    <div className="allergy allergy--none" role="note" aria-label="No known allergies">
      <Icon name="check" size={18} />
      <div>
        <strong>No known allergies documented</strong>
        Confirm with the patient at this visit.
      </div>
    </div>
  );
}

export function AllergyBadge({ history }: { history: MedicalHistory }) {
  if (history.allergyStatus === 'Known') return <Badge tone="danger">Allergy: {history.allergies.join(', ')}</Badge>;
  if (history.allergyStatus === 'None') return <Badge tone="success">No known allergies</Badge>;
  return <Badge tone="warning">Allergies unknown</Badge>;
}
