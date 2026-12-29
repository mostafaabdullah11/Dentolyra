import type { TemplateContent } from '../../data/endpoints';
import { EXAM, type VisitDraft } from '../visit/visitDraft';
import { known } from '../../i18n/text';
import { ApiError, errorMessage } from '../../lib/api';

export interface TemplateMerge {
  draft: VisitDraft;
  /** What the template adds, in plain words (for the preview and the confirmation). */
  added: string[];
  /** What the template would have set but the doctor had already chosen (kept). */
  kept: string[];
  /** Things the doctor still has to do (e.g. choose the tooth). */
  todo: string[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const plural = (n: number, one: string) => known(`${n} ${one}${n === 1 ? '' : 's'}`);

/**
 * Merges a template into a draft without ever overwriting what the doctor entered:
 * lists gain the missing items, single choices are filled only when empty, notes are appended.
 */
export function applyTemplate(draft: VisitDraft, t: TemplateContent): TemplateMerge {
  const added: string[] = [];
  const kept: string[] = [];
  const todo: string[] = [];
  const next: VisitDraft = { ...draft, examination: { ...draft.examination } };

  const union = (current: string[], extra: string[], label: string) => {
    const missing = extra.filter((x) => !current.some((c) => same(c, x)));
    if (missing.length) added.push(`${label}: ${missing.join(', ')}`);
    return [...current, ...missing];
  };
  next.complaints = union(draft.complaints, t.complaints, 'Chief complaint');
  next.findings = union(draft.findings, t.findings, 'Findings');

  const fill = (field: 'category' | 'severity', value: string | null, label: string) => {
    if (!value) return;
    if (!draft[field]) {
      next[field] = value;
      added.push(`${label}: ${value}`);
    } else if (!same(draft[field], value)) kept.push(`${label}: your choice “${draft[field]}” is kept (template: ${value})`);
  };
  fill('category', t.category, 'Assessment');
  fill('severity', t.severity, 'Severity');

  if (t.notes?.trim()) {
    if (!draft.notes.trim()) {
      next.notes = t.notes;
      added.push('Clinical notes');
    } else if (!draft.notes.includes(t.notes.trim())) {
      next.notes = `${draft.notes.trimEnd()}\n\n${t.notes}`.slice(0, 800);
      added.push('Clinical notes (appended to yours)');
    }
  }

  const plan = [...draft.plan];
  let planAdded = 0;
  for (const p of t.plan) {
    const tooth = p.onVisitTooth ? draft.tooth : '';
    if (plan.some((x) => same(x.procedure, p.procedure) && x.tooth === tooth)) continue;
    plan.push({ procedure: p.procedure, tooth, status: p.status, shared: false });
    planAdded++;
    if (p.onVisitTooth && !draft.tooth) todo.push(`Choose the tooth for “${p.procedure}” (no tooth is selected in Diagnosis yet).`);
  }
  if (planAdded) added.push(`Treatment: ${plural(planAdded, 'step')}`);
  next.plan = plan;

  const rx = [...draft.prescriptions];
  let rxAdded = 0;
  for (const p of t.prescriptions) {
    if (rx.some((x) => same(x.medication, p.medication))) continue;
    rx.push({ medication: p.medication, instructions: p.instructions, shared: false });
    rxAdded++;
  }
  if (rxAdded) {
    added.push(`Prescription: ${t.prescriptions.filter((p) => !draft.prescriptions.some((x) => same(x.medication, p.medication))).map((p) => p.medication).join(', ')}`);
    todo.push('Check each prescribed medicine against this patient’s allergies and medicines before signing.');
  }
  next.prescriptions = rx;

  const refs = [...draft.referrals];
  for (const r of t.referrals) if (!refs.some((x) => same(x.destination, r))) refs.push({ destination: r, reason: '', shared: false });
  if (refs.length > draft.referrals.length) added.push(`Referral: ${refs.slice(draft.referrals.length).map((r) => r.destination).join(', ')}`);
  next.referrals = refs;

  if (t.softTissuesNormal) {
    const missing = EXAM.softTissueSites.filter((s) => !draft.examination.softTissue.some((x) => x.site === s));
    if (missing.length) {
      const order = EXAM.softTissueSites as readonly string[];
      next.examination.softTissue = [...draft.examination.softTissue, ...missing.map((site) => ({ site, status: 'Normal' as const, note: null }))].sort(
        (a, b) => order.indexOf(a.site) - order.indexOf(b.site),
      );
      added.push(`Soft tissues: ${plural(missing.length, 'site')} marked normal`);
    }
  }
  if (t.oralHygiene) {
    if (!draft.examination.oralHygiene) {
      next.examination.oralHygiene = t.oralHygiene;
      added.push(`Oral hygiene: ${t.oralHygiene}`);
    } else if (draft.examination.oralHygiene !== t.oralHygiene) kept.push(`Oral hygiene: your choice “${draft.examination.oralHygiene}” is kept`);
  }

  return { draft: next, added, kept, todo };
}

export type TemplateSection = 'diagnosis' | 'plan' | 'prescriptions' | 'referrals' | 'notes' | 'exam';

/** Turns the current draft into template content (only the chosen sections). The tooth is never stored, only "on the visit tooth". */
export function templateFromDraft(d: VisitDraft, sections: TemplateSection[]): TemplateContent {
  const has = (s: TemplateSection) => sections.includes(s);
  const allNormal = EXAM.softTissueSites.every((s) => d.examination.softTissue.some((t) => t.site === s && t.status === 'Normal'));
  return {
    complaints: has('diagnosis') ? d.complaints : [],
    findings: has('diagnosis') ? d.findings : [],
    category: has('diagnosis') ? d.category || null : null,
    severity: has('diagnosis') ? d.severity || null : null,
    notes: has('notes') ? d.notes.trim() || null : null,
    plan: has('plan') ? d.plan.map((p) => ({ procedure: p.procedure, onVisitTooth: Boolean(p.tooth) && p.tooth === d.tooth, status: p.status })) : [],
    prescriptions: has('prescriptions') ? d.prescriptions.map((p) => ({ medication: p.medication, instructions: p.instructions })) : [],
    referrals: has('referrals') ? d.referrals.map((r) => r.destination) : [],
    softTissuesNormal: has('exam') && allNormal,
    oralHygiene: has('exam') ? d.examination.oralHygiene : null,
  };
}

/** One-line description of a template's content for lists. */
export function templateSummary(t: TemplateContent): string {
  const parts = [
    t.category,
    t.plan.length > 0 && plural(t.plan.length, 'treatment step'),
    t.prescriptions.length > 0 && plural(t.prescriptions.length, 'prescription'),
    t.referrals.length > 0 && plural(t.referrals.length, 'referral'),
    t.softTissuesNormal && 'soft tissues normal',
    t.notes && 'notes',
  ].filter(Boolean);
  return parts.join(' · ') || 'Complaint and findings';
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Name', description: 'Description', notes: 'Notes', complaints: 'Complaints', findings: 'Findings', category: 'Diagnosis',
  plan: 'Treatment steps', prescriptions: 'Prescriptions', referrals: 'Referrals', severity: 'Severity', content: 'Content', oralHygiene: 'Oral hygiene',
};

/** Every validation message from a failed template save, each prefixed with the part of the template it concerns. */
export function templateSaveErrors(err: unknown): string[] {
  if (err instanceof ApiError && err.body?.errors) {
    return Object.entries(err.body.errors).map(([k, msgs]) => `${FIELD_LABELS[k] ?? k}: ${msgs[0] ?? ''}`);
  }
  return [errorMessage(err)];
}
