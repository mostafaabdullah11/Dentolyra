import { ageFrom } from '../../data/dates';
import type { MedicalHistory, PatientSummary } from '../../data/model';
import type { SafetyAlert } from '../../data/endpoints';
import { listOf } from '../../i18n/text';
import { LabelQuotes } from './LabelQuotes';
import { Avatar } from '../ui/Avatar';
import { Badge } from '../ui/Display';
import { Icon } from '../ui/Icon';

/** Name + stable patient ID: always visible while documenting a visit (identity safety). */
export function PatientIdentity({ patient, extra, asHeading = false }: { patient: PatientSummary; extra?: string; /** Render the name as the page's h1. */ asHeading?: boolean }) {
  const age = ageFrom(patient.dateOfBirth ?? undefined);
  return (
    <div className="identity">
      <Avatar name={patient.fullName} large />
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
          <strong>Allergy: {listOf(history.allergies)}</strong>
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

export function AllergyBadge({ history }: { history: Pick<MedicalHistory, 'allergyStatus' | 'allergies'> }) {
  if (history.allergyStatus === 'Known') return <Badge tone="danger">Allergy: {listOf(history.allergies)}</Badge>;
  if (history.allergyStatus === 'None') return <Badge tone="success">No known allergies</Badge>;
  return <Badge tone="warning">Allergies unknown</Badge>;
}

const LEVEL_LABEL: Record<SafetyAlert['level'], string> = { high: 'High', caution: 'Caution', info: 'Note' };

export function LevelBadge({ level }: { level: SafetyAlert['level'] }) {
  return <Badge tone={level === 'high' ? 'danger' : level === 'caution' ? 'warning' : 'info'}>{LEVEL_LABEL[level]}</Badge>;
}

/**
 * Rule-based safety prompts computed by the server from the medical history, current medicines,
 * the configurable terminology and this visit's plan and prescriptions. Deliberately labelled as rules, not AI.
 */
export function SafetyAlerts({ alerts, compact = false, title = 'Safety checks', foot = !compact }: { alerts: SafetyAlert[]; compact?: boolean; title?: string; /** What the prompts know and do not know: once on a page is enough. */ foot?: boolean }) {
  if (!alerts.length) return null;
  return (
    <section className={`safety${compact ? ' safety--compact' : ''}`} aria-label={title}>
      <div className="safety__head">
        <strong>{title}</strong>
        <span className="safety__source">Rule-based · not AI</span>
      </div>
      <ul className="safety__list">
        {alerts.map((a) => (
          <li key={a.code} className={`safety__item safety__item--${a.level}`}>
            <LevelBadge level={a.level} />
            <div>
              <div className="safety__title">{a.title}</div>
              {!compact && <div className="safety__detail">{a.detail}</div>}
              {!compact && !a.quotes?.length && a.sources.length > 0 && <div className="safety__sources">From: {listOf(a.sources)}</div>}
              {!compact && !!a.quotes?.length && <LabelQuotes quotes={a.quotes} />}
            </div>
          </li>
        ))}
      </ul>
      {foot && <p className="safety__foot">These prompts know only the clinic's terminology lists and the drug reference. They need the dentist's review and do not replace clinical judgement.</p>}
    </section>
  );
}
