/**
 * Specialist care (Phase 7): endodontics, implants, orthodontics and the other specialty records.
 * The forms come from the server (Clinic.Domain.SpecialtyForms); the rules here mirror Clinic.Domain.Specialties.
 * Both sides are checked against tests/fixtures/specialty-entries.json.
 */
import { formatDate } from '../../data/dates';
import { isValidTooth } from '../chart/chartModel';

export type CaseStatus = 'Active' | 'Completed' | 'Stopped';
export const CASE_STATUSES: readonly CaseStatus[] = ['Active', 'Completed', 'Stopped'];

export type CellValue = string | number | boolean;
export type TableRow = Record<string, CellValue>;
export type FieldValue = CellValue | string[] | TableRow[];
export type Values = Record<string, FieldValue>;

export interface FieldDef {
  key: string;
  label: string;
  type: 'choice' | 'multi' | 'number' | 'text' | 'date' | 'flag' | 'table';
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  hint?: string;
  maxLength?: number;
  trend?: boolean;
  columns?: FieldDef[];
  maxRows?: number;
}

export interface GroupDef {
  title: string;
  fields: FieldDef[];
  stages?: string[];
  kinds?: string[];
  hint?: string;
}

export interface RequirementDef {
  stages: string[];
  key: string;
  message: string;
  kinds?: string[];
  whenKey?: string;
  whenValue?: string;
  all?: boolean;
}

export interface ChartActionDef {
  stages: string[];
  label: string;
  kinds?: string[];
  condition?: string;
  chartStatus?: 'planned' | 'completed';
  procedure?: string;
  procedureStatus?: 'Planned' | 'Completed';
}

export type TeethRule = 'one' | 'many' | 'optional' | 'none';

export interface SpecialtyDef {
  id: string;
  label: string;
  summary: string;
  teeth: TeethRule;
  kinds: { name: string; stages?: string[]; teeth?: TeethRule }[];
  stages: string[];
  groups: GroupDef[];
  required: RequirementDef[];
  actions: ChartActionDef[];
  awaiting: { label: string; sentKey: string; dueKey?: string; receivedKey: string }[];
  invasiveStages: string[];
  invasiveKinds?: string[];
  imageKinds: string[];
}

/** What a visit's draft holds for one specialty record. */
export interface SpecialtyDraft {
  /** Chosen here when a record is started, so saving twice never creates two. */
  caseId: string;
  specialty: string;
  kind: string;
  teeth: number[];
  stage: string;
  status: CaseStatus;
  statusReason: string;
  values: Values;
  note: string;
  reviewDays: number | null;
}

/** One visit's entry as the server returns it. */
export interface SpecialtyEntry extends SpecialtyDraft {
  specialtyLabel: string;
  title: string;
  openedHere: boolean;
  visitId: string;
  date: string | null;
  doctor: string | null;
  draft: boolean;
  /** "Label: value", worked out by the server. */
  lines: string[];
}

export interface SpecialtyRecord {
  id: string;
  specialty: string;
  specialtyLabel: string;
  kind: string;
  teeth: number[];
  title: string;
  status: CaseStatus;
  stage: string;
  openedOn: string;
  /** Only in your own unsigned visit so far. */
  draftOnly: boolean;
  reviewDue: string | null;
  awaiting: { label: string; sent: string; due: string | null }[];
  /** Oldest first. */
  entries: SpecialtyEntry[];
}

export const MAX_NOTE = 1000;
export const MAX_REASON = 300;
export const MAX_ENTRIES = 12;
export const MAX_TEETH = 16;
export const DEFAULT_TEXT = 120;

export const kindOf = (def: SpecialtyDef, kind: string) => def.kinds.find((k) => k.name === kind);
export const stagesOf = (def: SpecialtyDef, kind: string) => kindOf(def, kind)?.stages ?? def.stages;
export const teethRule = (def: SpecialtyDef, kind: string): TeethRule => kindOf(def, kind)?.teeth ?? def.teeth;
export const groupsOf = (def: SpecialtyDef, kind: string) => def.groups.filter((g) => !g.kinds || g.kinds.includes(kind));
export const fieldsOf = (def: SpecialtyDef, kind: string) => groupsOf(def, kind).flatMap((g) => g.fields);
const allFields = (def: SpecialtyDef) => def.groups.flatMap((g) => g.fields);

export const titleOf = (kind: string, teeth: readonly number[]) => (teeth.length ? `${kind} · ${teeth.join(', ')}` : kind);

/** Teeth in chart order (upper right to upper left, then lower right to lower left), without duplicates. */
const ORDER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
export const sortTeeth = (teeth: readonly number[]) => [...new Set(teeth)].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));

/** What is wrong with the chosen teeth, or null. */
export function teethError(def: SpecialtyDef, kind: string, teeth: readonly number[]): string | null {
  if (teeth.length > MAX_TEETH) return `Choose at most ${MAX_TEETH} teeth.`;
  const rule = teethRule(def, kind);
  if (rule === 'one' && teeth.length !== 1) return 'Choose one tooth.';
  if (rule === 'many' && !teeth.length) return 'Choose at least one tooth.';
  return null;
}

/* ---------------- Checking ---------------- */

const num = (n: number) => String(Math.round(n * 100) / 100);

type Checked = { value?: FieldValue; error?: string };

function checkValue(f: FieldDef, raw: unknown): Checked {
  if (raw === null || raw === undefined) return {};
  switch (f.type) {
    case 'flag':
      return raw === true ? { value: true } : raw === false ? {} : { error: 'expected yes or no.' };
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return { error: 'enter a number.' };
      if (f.key === 'tooth') return isValidTooth(raw) ? { value: raw } : { error: 'use an FDI tooth number.' };
      if (raw < (f.min ?? -Infinity) || raw > (f.max ?? Infinity)) return { error: `must be between ${num(f.min ?? 0)} and ${num(f.max ?? 0)}${f.unit ? ` ${f.unit}` : ''}.` };
      return { value: Math.round(raw * 100) / 100 };
    }
    case 'multi': {
      if (!Array.isArray(raw)) return { error: 'expected a list.' };
      if (raw.some((c) => !f.options!.includes(c as string))) return { error: 'choose listed options.' };
      return raw.length ? { value: f.options!.filter((o) => (raw as string[]).includes(o)) } : {};
    }
    case 'table': {
      if (!Array.isArray(raw)) return { error: 'expected rows.' };
      const rows: TableRow[] = [];
      for (const row of raw as unknown[]) {
        if (typeof row !== 'object' || row === null || Array.isArray(row)) return { error: 'expected rows.' };
        const clean: TableRow = {};
        for (const [key, cell] of Object.entries(row)) {
          const column = f.columns!.find((c) => c.key === key);
          if (!column) return { error: 'unknown column.' };
          const { value, error } = checkValue(column, cell);
          if (error) return { error: `${column.label}: ${error}` };
          if (value !== undefined) clean[key] = value as CellValue;
        }
        if (!Object.keys(clean).length) continue;
        // The first column says what the row is about (the canal, the tooth); without it the rest means nothing.
        if (!(f.columns![0]!.key in clean)) return { error: `each row needs ${f.columns![0]!.label.toLowerCase()}.` };
        rows.push(Object.fromEntries(f.columns!.filter((c) => c.key in clean).map((c) => [c.key, clean[c.key]!])));
      }
      if (rows.length > (f.maxRows ?? 20)) return { error: `at most ${f.maxRows ?? 20} rows.` };
      return rows.length ? { value: rows } : {};
    }
  }
  if (typeof raw !== 'string') return { error: 'expected text.' };
  const s = raw.trim();
  if (!s) return {};
  if (f.type === 'choice') return f.options!.includes(s) ? { value: s } : { error: 'choose a listed option.' };
  if (f.type === 'date') return validDate(s) ? { value: s } : { error: 'enter a date.' };
  return s.length <= (f.maxLength ?? DEFAULT_TEXT) ? { value: s } : { error: `at most ${f.maxLength ?? DEFAULT_TEXT} characters.` };
}

function validDate(s: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m || Number(m[1]) < 2000 || Number(m[1]) > 2100) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** The values as the server would keep them (blanks dropped, form order) and the first problem per field. */
export function cleanValues(def: SpecialtyDef, kind: string, values: Values): { values: Values; errors: Record<string, string> } {
  const clean: Values = {};
  const errors: Record<string, string> = {};
  const fields = fieldsOf(def, kind);
  for (const key of Object.keys(values)) {
    const field = fields.find((f) => f.key === key);
    if (!field) {
      errors[key] = 'This form has no such field.';
      continue;
    }
    const { value, error } = checkValue(field, values[key]);
    if (error) errors[key] = error.charAt(0).toUpperCase() + error.slice(1);
    else if (value !== undefined) clean[key] = value;
  }
  return { values: Object.fromEntries(allFields(def).filter((f) => f.key in clean).map((f) => [f.key, clean[f.key]!])), errors };
}

/** Values a half-typed form must not save yet, over a whole draft: the step shows each one under its field. */
export function draftErrors(entries: readonly SpecialtyDraft[], forms: readonly SpecialtyDef[]): string[] {
  return entries.flatMap((e) => {
    const def = forms.find((f) => f.id === e.specialty);
    return def ? Object.values(cleanValues(def, e.kind, e.values).errors).map((m) => `${titleOf(e.kind, e.teeth)}: ${m}`) : [];
  });
}

/** Keys that this stage needs before the visit can be signed. */
export function requiredKeys(def: SpecialtyDef, e: SpecialtyDraft): Set<string> {
  return new Set(def.required.filter((r) => applies(r, e)).map((r) => r.key));
}

const applies = (r: RequirementDef, e: SpecialtyDraft) =>
  r.stages.includes(e.stage) && (!r.kinds || r.kinds.includes(e.kind)) && (!r.whenKey || e.values[r.whenKey] === r.whenValue);

/** What still has to be recorded before signing (the server checks the same again). */
export function missing(def: SpecialtyDef, e: SpecialtyDraft): string[] {
  const { values } = cleanValues(def, e.kind, e.values);
  const list: string[] = [];
  if (!Object.keys(values).length && !e.note.trim()) list.push('Nothing is recorded. Fill in the form or remove it from this visit.');
  else
    for (const r of def.required) {
      if (!applies(r, { ...e, values })) continue;
      const value = values[r.key];
      const have = value !== undefined && (!r.all || (value as string[]).length === allFields(def).find((f) => f.key === r.key)!.options!.length);
      if (!have) list.push(r.message);
    }
  if (e.status === 'Stopped' && !e.statusReason.trim()) list.push('Say why the treatment was stopped.');
  return list;
}

/* ---------------- Reading ---------------- */

/** First letter small, unless the word is an abbreviation ("ISQ"). */
const lower = (s: string) => (s.length > 1 && s[1] !== s[1]!.toLowerCase() ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** A value as it reads in the record: "21.5 mm", "Yes", "MB: working length 20.5 mm, file size 30; DB: …". */
export function showValue(f: FieldDef, value: FieldValue): string {
  switch (f.type) {
    case 'flag':
      return 'Yes';
    case 'number':
      return num(value as number) + (f.unit ? ` ${f.unit}` : '');
    case 'multi':
      return (value as string[]).join(', ');
    case 'table':
      return (value as TableRow[]).map((row) => showRow(f, row)).join('; ');
    case 'date':
      return formatDate(value as string);
    default:
      return value as string;
  }
}

function showRow(table: FieldDef, row: TableRow) {
  const [first, ...rest] = table.columns!;
  const parts = rest.filter((c) => c.key in row).map((c) => (c.type === 'flag' ? lower(c.label) : `${lower(c.label)} ${showValue(c, row[c.key]!)}`));
  const head = showValue(first!, row[first!.key]!);
  return parts.length ? `${head}: ${parts.join(', ')}` : head;
}

/** The entry as "Label: value" lines, in the server's wording and order. */
export function entryLines(def: SpecialtyDef, e: SpecialtyDraft): string[] {
  const { values } = cleanValues(def, e.kind, e.values);
  const lines = allFields(def)
    .filter((f) => f.key in values)
    .map((f) => `${f.label}: ${showValue(f, values[f.key]!)}`);
  if (e.note.trim()) lines.push(`Note: ${e.note.trim()}`);
  if (e.status !== 'Active') lines.push(`Treatment ${e.status.toLowerCase()}${e.statusReason.trim() ? `: ${e.statusReason.trim()}` : ''}`);
  return lines;
}

/* ---------------- Drafts ---------------- */

/** The part of a server entry that a draft edits. */
export const toDraft = (e: SpecialtyDraft): SpecialtyDraft => ({
  caseId: e.caseId,
  specialty: e.specialty,
  kind: e.kind,
  teeth: e.teeth,
  stage: e.stage,
  status: e.status,
  statusReason: e.statusReason,
  values: e.values,
  note: e.note,
  reviewDays: e.reviewDays,
});

export function newCaseId() {
  // randomUUID needs a secure context (HTTPS or localhost); a clinic computer may open the app by its network address.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const startRecord = (def: SpecialtyDef, kind: string, teeth: readonly number[]): SpecialtyDraft => ({
  caseId: newCaseId(),
  specialty: def.id,
  kind,
  teeth: teethRule(def, kind) === 'none' ? [] : sortTeeth(teeth),
  stage: stagesOf(def, kind)[0]!,
  status: 'Active',
  statusReason: '',
  values: {},
  note: '',
  reviewDays: null,
});

/** A new visit of a record from earlier: same stage as last time, nothing copied (yesterday's findings are not today's). */
export const continueRecord = (r: SpecialtyRecord): SpecialtyDraft => ({
  caseId: r.id,
  specialty: r.specialty,
  kind: r.kind,
  teeth: r.teeth,
  stage: r.stage,
  status: r.status === 'Completed' ? 'Completed' : 'Active',
  statusReason: '',
  values: {},
  note: '',
  reviewDays: null,
});

/** Another kind or other teeth for a record started in this visit; answers that the new kind does not ask are dropped. */
export function changeRecord(def: SpecialtyDef, e: SpecialtyDraft, kind: string, teeth: readonly number[]): SpecialtyDraft {
  const keep = new Set(fieldsOf(def, kind).map((f) => f.key));
  const stages = stagesOf(def, kind);
  return {
    ...e,
    kind,
    teeth: teethRule(def, kind) === 'none' ? [] : sortTeeth(teeth),
    stage: stages.includes(e.stage) ? e.stage : stages[0]!,
    values: Object.fromEntries(Object.entries(e.values).filter(([k]) => keep.has(k))),
  };
}

/** The last value of each field in earlier entries, with the day it was recorded. */
export function latestValues(entries: readonly SpecialtyEntry[]): Record<string, { value: FieldValue; date: string | null }> {
  const latest: Record<string, { value: FieldValue; date: string | null }> = {};
  for (const e of entries) for (const [k, value] of Object.entries(e.values)) latest[k] = { value, date: e.date };
  return latest;
}

/** Measurements followed over time: fields marked as a trend that were recorded at least twice. */
export function trends(def: SpecialtyDef, entries: readonly SpecialtyEntry[]) {
  return allFields(def)
    .filter((f) => f.trend)
    .map((field) => ({ field, points: entries.filter((e) => e.date && typeof e.values[field.key] === 'number').map((e) => ({ date: e.date!, value: e.values[field.key] as number })) }))
    .filter((t) => t.points.length > 1);
}

/** When to see the patient again (the API accepts any number of days up to a year). */
export const REVIEW_OPTIONS = [
  { value: '7', label: 'In 1 week' },
  { value: '14', label: 'In 2 weeks' },
  { value: '30', label: 'In 1 month' },
  { value: '90', label: 'In 3 months' },
  { value: '180', label: 'In 6 months' },
  { value: '365', label: 'In 1 year' },
];

/** The soonest review asked for in this visit's entries, as a proposal for the next visit. */
export function soonestReview(entries: readonly SpecialtyDraft[]): string {
  const days = entries.filter((e) => e.reviewDays && e.status !== 'Stopped').map((e) => e.reviewDays!);
  return days.length ? String(Math.min(...days)) : '';
}
