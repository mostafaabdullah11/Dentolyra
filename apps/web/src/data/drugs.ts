import { api } from '../lib/api';
import type { SafetyAlert } from './endpoints';

/** A medicine of the reference. `alias`: the brand or other name that matched what was typed. */
export interface DrugBrief {
  id: string;
  name: string;
  group: DrugGroup;
  alias: string | null;
  /** Its groups, e.g. "nsaid"; drugKind() says them in words. */
  tags: string[];
  /** The medicines in a combined brand such as Rodogyl. The brand has no page of its own, its parts have. */
  parts?: DrugBrief[];
}
export type DrugGroup = 'dental' | 'heart' | 'metabolic' | 'bone' | 'neuro' | 'general' | 'immune';

/** What supports a check, and where to read all of it: a sentence of an official product label, or, without a label, what the French interaction guide says in short. */
export interface LabelQuote {
  label: string | null;
  quote: string;
  url: string;
}

export type DrugSection = 'boxed' | 'uses' | 'dosage' | 'contraindications' | 'interactions' | 'warnings' | 'pregnancy' | 'children';

export interface DrugDetail extends Omit<DrugBrief, 'alias' | 'parts'> {
  usName: string;
  aliases: string[];
  atc: { code: string; name: string }[];
  sections: Partial<Record<DrugSection, string>>;
  /** Null for a medicine without a US label: it is known by its group and by what the other labels say. */
  label: { product: string; maker: string; effective: string; url: string } | null;
  /** Combined brands with this medicine in them. */
  partOf: { name: string; with: string[] }[];
  interactions: { with: DrugBrief; level: SafetyAlert['level']; effect: string | null; detail: string; quotes: LabelQuote[] }[];
}

export interface DrugCheck {
  /**
   * `known`: every medicine of the reference found in the line ("aspirin and warfarin" are two). `byGroup`: one of them has no
   * US label. `similar`: what an unknown name may have meant; it was not checked.
   */
  medicines: { name: string; drug: DrugBrief | null; known: string[]; byGroup: boolean; similar: DrugBrief[] }[];
  patient: {
    id: string;
    fullName: string;
    code: string;
    allergyStatus: 'Known' | 'None' | 'Unknown';
    allergies: string[];
    conditions: string[];
    medicines: { name: string; drug: DrugBrief | null; byGroup: boolean }[];
  } | null;
  alerts: SafetyAlert[];
  /** Between two medicines that the patient already takes: worth knowing, but no reason against the new one. */
  taken: SafetyAlert[];
  labelsUpdated: string;
}

export interface DoctorAlerts {
  patients: { patientId: string; name: string; code: string; startsAt: string; visitId: string | null; alerts: { code: string; level: SafetyAlert['level']; title: string }[] }[];
  unsigned: { visitId: string; name: string; openedAt: string }[];
  forms: { id: string; patientId: string; name: string; sentAt: string }[];
  /** For the clinical lead of a clinic in real use: what does not work in the clinic itself (email, backups). Absent from an older server. */
  clinic?: { title: string; detail: string }[];
}

/** `close`: nothing has the name that was typed, and these are only near it. */
export interface DrugSearch {
  labelsUpdated: string;
  total: number;
  close: boolean;
  drugs: DrugBrief[];
}

/** A line the doctor (or the clinic) signs often. */
export interface UsualPrescription {
  medication: string;
  instructions: string;
}
export interface UsualPrescriptions {
  scope: 'mine' | 'clinic';
  /** The age group of the patient: only lines written for the same group are offered. */
  age: 'adult' | 'teen' | 'child' | 'unknown';
  usual: UsualPrescription[];
  /** Usual medicines that would raise a serious alert for this patient. */
  leftOut: { medication: string }[];
}

export const drugApi = {
  usual: (patientId: string) => api.get<UsualPrescriptions>(`/api/doctor/prescriptions/usual?patientId=${patientId}`),
  search: (text: string) => api.get<DrugSearch>(`/api/doctor/drugs${text ? `?q=${encodeURIComponent(text)}` : ''}`),
  detail: (id: string) => api.get<DrugDetail>(`/api/doctor/drugs/${encodeURIComponent(id)}`),
  check: (medicines: string[], patientId?: string) => api.post<DrugCheck>('/api/doctor/drugs/check', { medicines, patientId }),
  alerts: () => api.get<DoctorAlerts>('/api/doctor/alerts'),
};

export const DRUG_GROUP: Record<DrugGroup, string> = {
  dental: 'Used in dentistry',
  heart: 'Heart, pressure and blood',
  metabolic: 'Diabetes and hormones',
  bone: 'Bone',
  neuro: 'Mind and nerves',
  general: 'General',
  immune: 'Immune system',
};
