/**
 * One-click links from a specialty record to the rest of the visit: the dental chart, the treatment list, and work that
 * was planned earlier. Nothing is ever added without the dentist's click, and everything stays editable in its own step.
 */
import type { VisitDetail } from '../../data/endpoints';
import { conditionDef, conditionForProcedure, describe, validateEntry, type ChartStatus, type DraftChartEntry } from '../chart/chartModel';
import { entryKey, type DraftAction, type VisitDraft } from '../visit/visitDraft';
import type { ChartActionDef, SpecialtyDef, SpecialtyDraft, TableRow } from './specialtyModel';

type PlanItem = VisitDraft['plan'][number];

export interface ActionEffects {
  chart: DraftChartEntry[];
  plan: PlanItem[];
  /** Steps planned in earlier visits that this carries out. */
  completes: string[];
  /** Why part of it has to be entered by hand. */
  note: string | null;
}

/** Actions offered for an entry's stage and kind. */
export const actionsFor = (def: SpecialtyDef, e: SpecialtyDraft): ChartActionDef[] =>
  def.actions.filter((a) => a.stages.includes(e.stage) && (!a.kinds || a.kinds.includes(e.kind)));

function chartEntry(tooth: number, condition: string, surfaces: string, status: ChartStatus, material?: string): DraftChartEntry | null {
  const known = material && conditionDef(condition)?.materials.includes(material) ? material : null;
  if (validateEntry(tooth, condition, surfaces, status, known)) return null;
  return { tooth, finding: describe(tooth, condition, surfaces, status, known), note: '', condition, surfaces, status, material: known, detail: null };
}

/** A child's treated teeth: what each treatment means on the chart. Fillings need surfaces, so they are charted by hand. */
const CHILD_CHART: Record<string, { condition: string; surfaces: string }> = {
  'Fissure sealant': { condition: 'sealant', surfaces: 'O' },
  Pulpectomy: { condition: 'rct', surfaces: '' },
  'Stainless steel crown': { condition: 'crown', surfaces: '' },
  'Hall crown': { condition: 'crown', surfaces: '' },
  'Strip crown': { condition: 'crown', surfaces: '' },
  Extraction: { condition: 'extraction', surfaces: '' },
};

const rows = (e: SpecialtyDraft, key: string) => (Array.isArray(e.values[key]) ? (e.values[key] as TableRow[]) : []).filter((r) => typeof r.tooth === 'number');

const isCrown = (procedure: string) => /crown/i.test(procedure);
/** Same work: the same procedure name, or both produce the same chart condition. An implant and its crown are two pieces of work. */
const sameWork = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase() || (conditionForProcedure(a) !== null && conditionForProcedure(a) === conditionForProcedure(b) && isCrown(a) === isCrown(b));

/** What an action would add to this visit. Empty lists mean there is nothing to add yet (for example no teeth listed). */
export function effectsOf(action: ChartActionDef, e: SpecialtyDraft, visit: Pick<VisitDetail, 'openPlannedSteps' | 'openPlanItems'>): ActionEffects {
  const status = action.chartStatus ?? 'completed';
  const material = typeof e.values.material === 'string' ? e.values.material : typeof e.values.crownMaterial === 'string' ? e.values.crownMaterial : undefined;
  let chart: (DraftChartEntry | null)[] = [];
  let work: { procedure: string; tooth: string }[] = [];
  let note: string | null = null;

  if (action.condition === 'bridge') {
    const units = rows(e, 'units');
    chart = units.filter((r) => r.role).map((r) => chartEntry(r.tooth as number, r.role === 'Pontic' ? 'pontic' : 'abutment', '', status, material));
    // One bridge is one piece of work, listed under its first tooth.
    work = [{ procedure: action.procedure!, tooth: e.teeth.length ? String(e.teeth[0]) : '' }];
    if (!chart.length) note = 'List the teeth of the bridge and their role to chart it.';
  } else if (action.condition === 'treatment') {
    const treated = rows(e, 'toothTreatment').filter((r) => typeof r.treatment === 'string');
    chart = treated.map((r) => {
      const c = CHILD_CHART[r.treatment as string];
      return c ? chartEntry(r.tooth as number, c.condition, c.surfaces, status) : null;
    });
    work = treated.map((r) => ({ procedure: r.treatment as string, tooth: String(r.tooth) }));
    if (treated.some((r) => r.treatment === 'Filling')) note = 'Fillings go to the treatment list; add their surfaces on the dental chart.';
  } else {
    const teeth: (number | null)[] = e.teeth.length ? e.teeth : [null];
    if (action.condition) chart = e.teeth.map((t) => chartEntry(t, action.condition!, '', status, material));
    if (action.procedure) work = teeth.map((t) => ({ procedure: action.procedure === 'kind' ? e.kind : action.procedure!, tooth: t === null ? '' : String(t) }));
  }

  const plan: PlanItem[] = [];
  const completes: string[] = [];
  for (const w of work) {
    const tooth = w.tooth ? Number(w.tooth) : null;
    if (action.procedureStatus !== 'Completed') {
      // Already planned in an earlier visit or an accepted plan: planning it twice would leave two open items.
      const open = [...(visit.openPlannedSteps ?? []), ...(visit.openPlanItems ?? [])].some((s) => s.tooth === tooth && sameWork(s.procedure, w.procedure));
      if (!open) plan.push({ procedure: w.procedure, tooth: w.tooth, status: 'Planned', shared: false });
      continue;
    }
    const step = (visit.openPlannedSteps ?? []).find((s) => s.tooth === tooth && !completes.includes(s.id) && sameWork(s.procedure, w.procedure));
    const item = (visit.openPlanItems ?? []).find((s) => s.tooth === tooth && !plan.some((p) => p.planItemId === s.id) && sameWork(s.procedure, w.procedure));
    if (step) completes.push(step.id);
    if (item) plan.push({ procedure: item.procedure, tooth: w.tooth, status: 'Completed', shared: false, planItemId: item.id });
    else if (!step) plan.push({ procedure: w.procedure, tooth: w.tooth, status: 'Completed', shared: false });
  }
  return { chart: chart.filter((c): c is DraftChartEntry => c !== null), plan, completes, note };
}

const samePlan = (a: PlanItem, b: PlanItem) => (a.planItemId && a.planItemId === b.planItemId) || (a.tooth === b.tooth && a.status === b.status && a.procedure.toLowerCase() === b.procedure.toLowerCase());

/** The part of the effects that is not in the draft yet; null when there is nothing left to add. */
export function pendingEffects(x: ActionEffects, draft: VisitDraft): DraftAction[] | null {
  const charted = new Set(draft.toothFindings.map(entryKey));
  const actions: DraftAction[] = [
    ...x.chart.filter((c) => !charted.has(entryKey(c))).map((entry): DraftAction => ({ type: 'addChartEntry', entry })),
    ...x.plan.filter((p) => !draft.plan.some((d) => samePlan(d, p))).map((item): DraftAction => ({ type: 'addPlan', item })),
    ...x.completes.filter((id) => !(draft.completedSteps ?? []).includes(id)).map((stepId): DraftAction => ({ type: 'toggleCompleted', stepId })),
  ];
  return actions.length ? actions : null;
}

export const isEmpty = (x: ActionEffects) => !x.chart.length && !x.plan.length && !x.completes.length;
