/**
 * Visit draft model (mirrors the API's DraftPayload). UI label "Diagnosis" maps to chief complaint (S),
 * findings (O), assessment/severity (A) and treatment/prescription/referral (P).
 */
import type { DraftPayload, Examination, PerioChart } from '../../data/endpoints';
import { bpeGuidance, chartIsEmpty } from '../perio/perioModel';
import type { DraftChartEntry } from '../chart/chartModel';
import { missing, titleOf, type SpecialtyDef, type SpecialtyDraft } from '../specialty/specialtyModel';

/** Identity of a chart entry within a visit (mirrors the server's de-duplication). */
export const entryKey = (f: DraftChartEntry) =>
  [f.tooth, f.condition ?? 'other', f.surfaces ?? '', f.status ?? 'existing', !f.condition || f.condition === 'other' ? (f.detail ?? f.finding).trim() : ''].join('|');

/** Severity is a fixed scale. All other clinical terms come from the configurable catalogue (see data/catalog.ts). */
export const SEVERITY = ['Mild', 'Moderate', 'Severe', 'Uncertain'] as const;

export type VisitDraft = DraftPayload;

/** Fixed examination vocabularies (mirrors the server's ExamOptions). */
export const EXAM = {
  facialSymmetry: ['Normal', 'Asymmetry'],
  tmj: ['Normal', 'Clicking', 'Tender', 'Limited opening'],
  lymphNodes: ['Normal', 'Palpable', 'Tender'],
  oralHygiene: ['Good', 'Fair', 'Poor'],
  softTissueSites: ['Lips', 'Buccal mucosa', 'Tongue', 'Floor of mouth', 'Hard and soft palate', 'Oropharynx', 'Gingiva'],
  bpe: ['0', '1', '2', '3', '4', '0*', '1*', '2*', '3*', '4*', 'X'],
  /** Sextants in stored order; the chart shows upper row UR·UA·UL and lower row LR·LA·LL. */
  bpeSextants: ['Upper right (18–14)', 'Upper anterior (13–23)', 'Upper left (24–28)', 'Lower left (38–34)', 'Lower anterior (33–43)', 'Lower right (44–48)'],
} as const;

export const emptyExam = (): Examination => ({
  bpSystolic: null,
  bpDiastolic: null,
  pulse: null,
  facialSymmetry: null,
  tmj: null,
  lymphNodes: null,
  maxOpeningMm: null,
  extraOralNote: null,
  softTissue: [],
  oralHygiene: null,
  bpe: [],
});

export function examIsEmpty(e: Examination | undefined) {
  if (!e) return true;
  return (
    e.bpSystolic == null && e.bpDiastolic == null && e.pulse == null && !e.facialSymmetry && !e.tmj && !e.lymphNodes && e.maxOpeningMm == null &&
    !e.extraOralNote?.trim() && e.softTissue.length === 0 && !e.oralHygiene && !e.bpe.some(Boolean)
  );
}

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
  examination: emptyExam(),
  perio: null,
  specialty: [],
});

export type DraftAction =
  | { type: 'load'; draft: VisitDraft }
  | { type: 'set'; patch: Partial<VisitDraft> }
  /** Add a chart entry; the same condition on the same tooth, surfaces and status replaces the earlier one. */
  | { type: 'addChartEntry'; entry: DraftChartEntry }
  | { type: 'removeChartEntry'; index: number }
  | { type: 'addPlan'; item: VisitDraft['plan'][number] }
  | { type: 'updatePlan'; index: number; patch: Partial<VisitDraft['plan'][number]> }
  | { type: 'removePlan'; index: number }
  | { type: 'addPrescription'; item: VisitDraft['prescriptions'][number] }
  | { type: 'updatePrescription'; index: number; patch: Partial<VisitDraft['prescriptions'][number]> }
  | { type: 'removePrescription'; index: number }
  | { type: 'toggleReferral'; destination: string }
  | { type: 'updateReferral'; index: number; patch: Partial<VisitDraft['referrals'][number]> }
  /** Mark a step planned in an earlier signed visit as done in this visit (or undo). */
  | { type: 'toggleCompleted'; stepId: string }
  | { type: 'setExam'; patch: Partial<Examination> }
  /** Replace the periodontal chart (null removes it). */
  | { type: 'setPerio'; chart: PerioChart | null }
  /** Add or replace a specialty entry (same record). */
  | { type: 'setSpecialty'; entry: SpecialtyDraft }
  | { type: 'removeSpecialty'; caseId: string }
  /** status null removes the site (not examined). */
  | { type: 'setSoftTissue'; site: string; status: 'Normal' | 'Abnormal' | null; note?: string };

const update = <T,>(list: T[], index: number, patch: Partial<T>) => list.map((x, i) => (i === index ? { ...x, ...patch } : x));

export function draftReducer(state: VisitDraft, action: DraftAction): VisitDraft {
  switch (action.type) {
    case 'load':
      return { ...action.draft, completedSteps: action.draft.completedSteps ?? [], examination: { ...emptyExam(), ...action.draft.examination }, perio: action.draft.perio ?? null, specialty: action.draft.specialty ?? state.specialty ?? [] };
    case 'setSpecialty': {
      const list = state.specialty ?? [];
      return { ...state, specialty: list.some((e) => e.caseId === action.entry.caseId) ? list.map((e) => (e.caseId === action.entry.caseId ? action.entry : e)) : [...list, action.entry] };
    }
    case 'removeSpecialty':
      return { ...state, specialty: (state.specialty ?? []).filter((e) => e.caseId !== action.caseId) };
    case 'setExam':
      return { ...state, examination: { ...state.examination, ...action.patch } };
    case 'setPerio':
      return { ...state, perio: action.chart };
    case 'setSoftTissue': {
      const rest = state.examination.softTissue.filter((t) => t.site !== action.site);
      const prev = state.examination.softTissue.find((t) => t.site === action.site);
      const next = action.status ? [...rest, { site: action.site, status: action.status, note: action.status === 'Abnormal' ? (action.note ?? prev?.note ?? '') : null }] : rest;
      const order = EXAM.softTissueSites as readonly string[];
      next.sort((a, b) => order.indexOf(a.site) - order.indexOf(b.site));
      return { ...state, examination: { ...state.examination, softTissue: next } };
    }
    case 'toggleCompleted': {
      const done = state.completedSteps ?? [];
      return { ...state, completedSteps: done.includes(action.stepId) ? done.filter((s) => s !== action.stepId) : [...done, action.stepId] };
    }
    case 'set':
      return { ...state, ...action.patch };
    case 'addChartEntry': {
      const k = entryKey(action.entry);
      return { ...state, toothFindings: [...state.toothFindings.filter((f) => entryKey(f) !== k), action.entry] };
    }
    case 'removeChartEntry':
      return { ...state, toothFindings: state.toothFindings.filter((_, i) => i !== action.index) };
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
export function finalizeBlockers(draft: VisitDraft, forms: readonly SpecialtyDef[] = []) {
  const blockers: { step: StepId; message: string }[] = [];
  if (!draft.historyReviewed) blockers.push({ step: 'history', message: 'Confirm the medical history review.' });
  if (!draft.complaints.length) blockers.push({ step: 'diagnosis', message: 'Select at least one chief complaint.' });
  if (!draft.category) blockers.push({ step: 'diagnosis', message: 'Select a clinical assessment in Diagnosis.' });
  for (const e of draft.specialty ?? []) {
    const def = forms.find((f) => f.id === e.specialty);
    if (def) missing(def, e).forEach((m) => blockers.push({ step: 'specialty', message: `${titleOf(e.kind, e.teeth)}: ${m}` }));
  }
  return blockers;
}

/**
 * Parts of a routine examination that were not recorded in this visit. Shown on the Review step as a gentle prompt,
 * never a blocker: what was not examined is recorded as "not examined", never assumed normal.
 */
export function unrecordedChecks(draft: VisitDraft): { step: StepId; label: string }[] {
  const e = draft.examination;
  const out: { step: StepId; label: string }[] = [];
  if (e.bpSystolic == null && e.pulse == null) out.push({ step: 'exam', label: 'Vital signs (blood pressure, pulse)' });
  const extra = [e.facialSymmetry && 'face', e.tmj && 'TMJ', e.lymphNodes && 'lymph nodes', e.maxOpeningMm != null && 'opening'].filter(Boolean);
  if (extra.length === 0) out.push({ step: 'exam', label: 'Extra-oral examination (face, TMJ, lymph nodes, mouth opening)' });
  const sites = EXAM.softTissueSites.length - new Set(e.softTissue.map((s) => s.site)).size;
  if (sites === EXAM.softTissueSites.length) out.push({ step: 'exam', label: 'Soft-tissue examination' });
  else if (sites > 0) out.push({ step: 'exam', label: `Soft tissues: ${sites} of ${EXAM.softTissueSites.length} sites not examined` });
  if (!e.oralHygiene) out.push({ step: 'exam', label: 'Oral hygiene' });
  if (!e.bpe.some(Boolean)) out.push({ step: 'exam', label: 'Periodontal screening (BPE)' });
  // Prompted only when the screening itself calls for a chart (BSP guidance for code 4).
  if (bpeGuidance(e.bpe)?.level === 'full' && chartIsEmpty(draft.perio)) out.push({ step: 'exam', label: 'Six-point periodontal chart (BPE code 4 recorded)' });
  if (draft.toothFindings.length === 0) out.push({ step: 'chart', label: 'Dental chart (nothing charted)' });
  return out;
}

export const STEPS = [
  { id: 'history', label: 'History' },
  { id: 'exam', label: 'Examination' },
  { id: 'diagnosis', label: 'Diagnosis' },
  { id: 'chart', label: 'Dental chart' },
  { id: 'specialty', label: 'Specialist care' },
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
    case 'exam':
      return !examIsEmpty(d.examination) || !chartIsEmpty(d.perio);
    case 'diagnosis':
      return d.complaints.length > 0 && d.category !== '';
    case 'chart':
      return d.toothFindings.length > 0;
    case 'specialty':
      return (d.specialty?.length ?? 0) > 0;
    case 'treatment':
      return d.plan.length > 0 || (d.completedSteps?.length ?? 0) > 0;
    case 'prescription':
      return d.prescriptions.length > 0;
    case 'review':
      return false;
  }
}

/** Client-side mirror of the server's examination checks, so autosave never sends a half-typed value. Keys are field names. */
export function examErrors(e: Examination): Partial<Record<'bp' | 'pulse' | 'maxOpeningMm' | 'softTissue', string>> {
  const errors: Partial<Record<'bp' | 'pulse' | 'maxOpeningMm' | 'softTissue', string>> = {};
  const { bpSystolic: s, bpDiastolic: d } = e;
  if ((s != null && (s < 60 || s > 260)) || (d != null && (d < 30 || d > 160))) errors.bp = 'Blood pressure must be between 60–260 / 30–160 mmHg.';
  else if (s != null && d != null && d >= s) errors.bp = 'Diastolic pressure must be lower than systolic.';
  else if ((s == null) !== (d == null)) errors.bp = 'Enter both systolic and diastolic pressure.';
  if (e.pulse != null && (e.pulse < 30 || e.pulse > 220)) errors.pulse = 'Pulse must be between 30 and 220 per minute.';
  if (e.maxOpeningMm != null && (e.maxOpeningMm < 0 || e.maxOpeningMm > 80)) errors.maxOpeningMm = 'Mouth opening must be between 0 and 80 mm.';
  if (e.softTissue.some((t) => t.status === 'Abnormal' && !t.note?.trim())) errors.softTissue = 'Describe each abnormal soft-tissue finding.';
  return errors;
}
