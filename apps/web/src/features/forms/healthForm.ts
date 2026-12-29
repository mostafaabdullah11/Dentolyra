import type { HealthAnswers } from '../../data/care';
import type { MedicalHistory } from '../../data/model';

/**
 * Conditions in words patients use, with the clinic's own term where one exists. The clinic term matters: the safety
 * checks work on it, so "High blood pressure" must reach the history as "Hypertension".
 */
export const PATIENT_CONDITIONS: Record<string, string | null> = {
  'High blood pressure': 'Hypertension',
  'Heart problem': 'Heart condition',
  Diabetes: 'Diabetes',
  Asthma: 'Asthma',
  'Bleeding problem': 'Bleeding disorder',
  'Weak immune system': 'Immunosuppression',
  'Medicine for weak bones (osteoporosis)': 'Antiresorptive therapy (bisphosphonate / denosumab)',
  'Radiation treatment of the head or neck': 'Head and neck radiotherapy',
  Stroke: null,
  Epilepsy: null,
  'Kidney disease': null,
  'Liver disease or hepatitis': null,
  'Thyroid disease': null,
};

export const PATIENT_ALLERGIES = ['Penicillin', 'Latex', 'Local anaesthetic', 'NSAIDs', 'Chlorhexidine', 'Iodine'];

export const emptyAnswers = (): HealthAnswers => ({ allergyStatus: '', allergies: [], conditions: [], medicines: [], bloodThinners: '', pregnant: '', smoking: '', notes: null });

const union = (a: readonly string[], b: readonly string[]) => {
  const seen = new Set(a.map((x) => x.toLowerCase()));
  return [...a, ...b.filter((x) => !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))];
};

/**
 * The history the dentist starts from when using a patient's answers: what is recorded plus what the patient added.
 * Nothing recorded is ever removed here, and "no allergies" from the patient never replaces a recorded allergy.
 */
export function suggestHistory(history: MedicalHistory, a: HealthAnswers): MedicalHistory {
  const conditions = a.conditions.map((c) => PATIENT_CONDITIONS[c] ?? c);
  if (a.bloodThinners === 'Yes') conditions.push('Anticoagulant therapy');
  if (a.pregnant === 'Yes') conditions.push('Pregnancy');
  const allergies = union(history.allergies, a.allergyStatus === 'Known' ? a.allergies : []);
  const known = (history.medications ?? []).map((m) => m.name);
  return {
    ...history,
    allergyStatus: allergies.length ? 'Known' : a.allergyStatus === 'None' ? 'None' : history.allergyStatus,
    allergies,
    conditions: union(history.conditions, conditions),
    medications: [...(history.medications ?? []), ...union(known, a.medicines).slice(known.length).map((name) => ({ name, dose: null, frequency: null }))],
  };
}

/** What the patient says that the record does not have yet, or that contradicts it. */
export function differences(history: MedicalHistory, a: HealthAnswers): string[] {
  const s = suggestHistory(history, a);
  const added = [
    ...s.allergies.filter((x) => !history.allergies.includes(x)),
    ...s.conditions.filter((x) => !history.conditions.includes(x)),
    ...(s.medications ?? []).slice((history.medications ?? []).length).map((m) => m.name),
  ];
  return added;
}

/** The patient says "no allergies" while the record has some: only the dentist can settle that. */
export const contradictsAllergies = (history: MedicalHistory, a: HealthAnswers) => a.allergyStatus === 'None' && history.allergies.length > 0;
