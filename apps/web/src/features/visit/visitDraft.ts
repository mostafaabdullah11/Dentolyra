/**
 * Visit draft model (mirrors the API's DraftPayload). UI label "Diagnosis" maps to chief complaint (S),
 * findings (O), assessment/severity (A) and treatment/prescription/referral (P).
 */
import type { DraftPayload } from '../../data/endpoints';

/** DEMONSTRATIVE catalogs — require dentist review before real-world use. */
export const CATALOG = {
  complaints: ['Tooth pain', 'Sensitivity', 'Swelling', 'Bleeding gums', 'Broken tooth', 'Jaw discomfort', 'Routine check-up', 'Other'],
  findings: ['Visible cavity', 'Tenderness', 'Sensitivity to cold', 'Gingival inflammation', 'Fractured restoration', 'Radiographic finding', 'No visible abnormality'],
  categories: ['Dental caries', 'Pulpal condition', 'Periodontal condition', 'Tooth fracture', 'Occlusion / orthodontic', 'Preventive review', 'Other'],
  severity: ['Mild', 'Moderate', 'Severe', 'Uncertain'],
  toothFindings: ['Caries (observed)', 'Restoration present', 'Fracture suspected', 'Missing tooth', 'Needs review'],
  procedures: ['Composite restoration', 'Cleaning / scaling', 'Root canal evaluation', 'Crown planning', 'Extraction assessment', 'Preventive follow-up', 'Other'],
  referrals: ['Orthodontics', 'Oral surgery', 'Imaging review', 'Periodontics', 'General medical review'],
  allergies: ['Penicillin', 'Latex', 'Local anaesthetic', 'NSAIDs', 'Chlorhexidine', 'Iodine'],
  conditions: ['Diabetes', 'Hypertension', 'Heart condition', 'Asthma', 'Bleeding disorder', 'Anticoagulant therapy', 'Pregnancy'],
} as const;

export type VisitDraft = DraftPayload;

export const emptyDraft = (): VisitDraft => ({
  historyReviewed: false,
  complaints: [],
  category: '',
  severity: '',
  tooth: '',
  findings: [],
  notes: '',
  toothFindings: [],
  plan: [],
  prescriptions: [],
  referrals: [],
  completedSteps: [],
});

export type DraftAction =
  | { type: 'load'; draft: VisitDraft }
  | { type: 'set'; patch: Partial<VisitDraft> }
  | { type: 'setToothFinding'; tooth: number; finding: string }
  | { type: 'clearToothFinding'; tooth: number }
  | { type: 'addPlan'; item: VisitDraft['plan'][number] }
  | { type: 'updatePlan'; index: number; patch: Partial<VisitDraft['plan'][number]> }
  | { type: 'removePlan'; index: number }
  | { type: 'addPrescription'; item: VisitDraft['prescriptions'][number] }
  | { type: 'updatePrescription'; index: number; patch: Partial<VisitDraft['prescriptions'][number]> }
  | { type: 'removePrescription'; index: number }
  | { type: 'toggleReferral'; destination: string }
  | { type: 'updateReferral'; index: number; patch: Partial<VisitDraft['referrals'][number]> }
  /** Mark a step planned in an earlier signed visit as done in this visit (or undo). */
  | { type: 'toggleCompleted'; stepId: string };

const update = <T,>(list: T[], index: number, patch: Partial<T>) => list.map((x, i) => (i === index ? { ...x, ...patch } : x));

export function draftReducer(state: VisitDraft, action: DraftAction): VisitDraft {
  switch (action.type) {
    case 'load':
      return { ...action.draft, completedSteps: action.draft.completedSteps ?? [] };
    case 'toggleCompleted': {
      const done = state.completedSteps ?? [];
      return { ...state, completedSteps: done.includes(action.stepId) ? done.filter((s) => s !== action.stepId) : [...done, action.stepId] };
    }
    case 'set':
      return { ...state, ...action.patch };
    case 'setToothFinding':
      return {
        ...state,
        toothFindings: [...state.toothFindings.filter((f) => f.tooth !== action.tooth), { tooth: action.tooth, finding: action.finding, note: '' }],
      };
    case 'clearToothFinding':
      return { ...state, toothFindings: state.toothFindings.filter((f) => f.tooth !== action.tooth) };
    case 'addPlan':
      return { ...state, plan: [...state.plan, action.item] };
    case 'updatePlan':
      return { ...state, plan: update(state.plan, action.index, action.patch) };
    case 'removePlan':
      return { ...state, plan: state.plan.filter((_, i) => i !== action.index) };
    case 'addPrescription':
      return { ...state, prescriptions: [...state.prescriptions, action.item] };
    case 'updatePrescription':
      return { ...state, prescriptions: update(state.prescriptions, action.index, action.patch) };
    case 'removePrescription':
      return { ...state, prescriptions: state.prescriptions.filter((_, i) => i !== action.index) };
    case 'toggleReferral':
      return state.referrals.some((r) => r.destination === action.destination)
        ? { ...state, referrals: state.referrals.filter((r) => r.destination !== action.destination) }
        : { ...state, referrals: [...state.referrals, { destination: action.destination, reason: '', shared: false }] };
    case 'updateReferral':
      return { ...state, referrals: update(state.referrals, action.index, action.patch) };
  }
}

/** What must be completed before a visit can be signed. No prescription/procedure/referral is required. */
export function finalizeBlockers(draft: VisitDraft) {
  const blockers: { step: StepId; message: string }[] = [];
  if (!draft.historyReviewed) blockers.push({ step: 'history', message: 'Confirm the medical history review.' });
  if (!draft.complaints.length) blockers.push({ step: 'diagnosis', message: 'Select at least one chief complaint.' });
  if (!draft.category) blockers.push({ step: 'diagnosis', message: 'Select a clinical assessment in Diagnosis.' });
  return blockers;
}

export const STEPS = [
  { id: 'history', label: 'History' },
  { id: 'diagnosis', label: 'Diagnosis' },
  { id: 'chart', label: 'Dental chart' },
  { id: 'treatment', label: 'Treatment' },
  { id: 'prescription', label: 'Prescription' },
  { id: 'review', label: 'Review & sign' },
] as const;

export type StepId = (typeof STEPS)[number]['id'];

export function isStepId(v: string | undefined): v is StepId {
  return STEPS.some((s) => s.id === v);
}

export function stepComplete(id: StepId, d: VisitDraft) {
  switch (id) {
    case 'history':
      return d.historyReviewed;
    case 'diagnosis':
      return d.complaints.length > 0 && d.category !== '';
    case 'chart':
      return d.toothFindings.length > 0;
    case 'treatment':
      return d.plan.length > 0 || (d.completedSteps?.length ?? 0) > 0;
    case 'prescription':
      return d.prescriptions.length > 0;
    case 'review':
      return false;
  }
}
