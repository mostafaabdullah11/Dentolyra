import { ageFrom } from '../../data/dates';
import type { ClinicalSummary, Patient } from '../../data/types';
import { initials } from '../ui/Display';
import { Icon } from '../ui/Icon';

/** Name + stable patient ID: always visible while documenting a visit (identity safety). */
export function PatientIdentity({ patient, extra, asHeading = false }: { patient: Patient; extra?: string; /** Render the name as the page's h1. */ asHeading?: boolean }) {
  const age = ageFrom(patient.dateOfBirth);
  return (
    <div className="identity">
      <span className="avatar avatar--lg" aria-hidden="true">
        {initials(patient.fullName)}
      </span>
      <div>
        {asHeading ? <h1 className="identity__name">{patient.fullName}</h1> : <div className="identity__name">{patient.fullName}</div>}
        <div className="identity__meta">
          Patient ID <strong>{patient.id}</strong>
          {age !== undefined && ` · ${age} years`}
          {extra && ` · ${extra}`}
        </div>
      </div>
    </div>
  );
}

/**
 * Allergy status that is never ambiguous: present (red), none documented (green, still confirm),
 * or history not reviewed (amber). Never invents interactions.
 */
export function AllergyBanner({ summary, context = 'general' }: { summary: ClinicalSummary; context?: 'general' | 'prescribing' }) {
  if (summary.allergies.length) {
    return (
      <div className="allergy allergy--present" role="note" aria-label="Allergy alert">
        <Icon name="alert" size={18} />
        <div>
          <strong>Allergy: {summary.allergies.join(', ')}</strong>
          {context === 'prescribing'
            ? 'Review allergies and contraindications against an approved clinical source before prescribing.'
            : 'Confirm with the patient before treatment or prescribing.'}
        </div>
      </div>
    );
  }
  if (!summary.historyComplete) {
    return (
      <div className="allergy allergy--unknown" role="note" aria-label="Allergy status unknown">
        <Icon name="alert" size={18} />
        <div>
          <strong>Allergies not yet reviewed</strong>
          Medical history is incomplete. Ask the patient and record the answer — do not assume none.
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
