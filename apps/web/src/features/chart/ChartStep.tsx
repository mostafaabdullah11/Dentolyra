import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { formatDate, ageFrom } from '../../data/dates';
import { labels } from '../../data/catalog';
import { ALL_PRIMARY_TEETH, ALL_TEETH, toothName, ToothChart, type Dentition } from '../../components/domain/ToothChart';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge } from '../../components/ui/Display';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { LoadingState } from '../../components/ui/States';
import { SectionPanel, type PerioSource } from '../section/SectionPanel';
import { webglAvailable } from '../odontogram/webgl';
import type { SurfaceLetter } from '../odontogram/scene3d';
import type { StepProps } from '../visit/VisitSteps';
import { ToothImages } from '../imaging/ToothImages';
import { VoiceCharting } from '../voice/VoiceCharting';
import { StepIntro } from '../visit/VisitSteps';
import {
  CONDITIONS,
  conditionDef,
  conditionForProcedure,
  describe,
  draftEvents,
  replay,
  surfaceName,
  validateEntry,
  type ActiveCondition,
  type ChartEvent,
  type ChartStatus,
  type ConditionGroup,
} from './chartModel';
import { ChartPatterns, SurfaceDiagram, surfaceShapes } from './ToothFigure';

const Odontogram3D = lazy(() => import('../odontogram/Odontogram3D'));

const PERMANENT_OPTIONS = ALL_TEETH.map((n) => ({ value: String(n), label: toothName(n) }));
const PRIMARY_OPTIONS = ALL_PRIMARY_TEETH.map((n) => ({ value: String(n), label: toothName(n) }));
const GROUPS: { group: ConditionGroup; title: string }[] = [
  { group: 'finding', title: 'Findings' },
  { group: 'restoration', title: 'Treatment and restorations' },
  { group: 'toothState', title: 'Tooth' },
];
const STATUS_TEXT: Record<ChartStatus, string> = { existing: 'Existing', planned: 'Planned', completed: 'Done today' };
/** 3D surface clicks already applied to an editor. */
const usedHints = new WeakSet<object>();

/** The current text of an active condition (its surfaces may have shrunk since it was recorded). */
export function activeText(tooth: number, a: ActiveCondition) {
  return a.condition === 'other' ? a.label : describe(tooth, a.condition, a.surfaces, a.status, a.material);
}

function defaultDentition(age: number | undefined, teeth: number[]): Dentition {
  const primary = teeth.some((t) => t >= 51);
  const permanent = teeth.some((t) => t < 51);
  if (primary && permanent) return 'mixed';
  if (primary) return age !== undefined && age >= 6 ? 'mixed' : 'primary';
  if (age !== undefined && age < 6) return 'primary';
  if (age !== undefined && age < 13) return 'mixed';
  return 'permanent';
}

/** Stands in for the visit of work that is still open. */
const OPEN_WORK = 'open-work';

/** Open planned work from earlier visits and accepted plans, drawn as planned (it is not part of this visit's record). */
export function openWorkEvents(work: { tooth: number | null; procedure: string; source: 'visit' | 'plan' }[], date: string): ChartEvent[] {
  return work.flatMap((w) => {
    const condition = conditionForProcedure(w.procedure);
    if (!condition || w.tooth == null) return [];
    return [{ tooth: w.tooth, condition, surfaces: '', status: 'planned' as const, label: `${w.procedure} (${w.source === 'plan' ? 'treatment plan' : 'earlier visit'})`, date, visitId: OPEN_WORK }];
  });
}

const NO_CONDITIONS: ActiveCondition[] = [];

export function ChartStep({ draft, dispatch, visit, catalog, readOnly }: StepProps) {
  const age = ageFrom(visit.patient.dateOfBirth ?? undefined);
  const date = visit.appointment.date;
  const knownTeeth = useMemo(() => [...visit.chartEvents.map((e) => e.tooth), ...draft.toothFindings.map((f) => f.tooth)], [visit.chartEvents, draft.toothFindings]);
  const [dentition, setDentition] = useState<Dentition>(() => defaultDentition(age, knownTeeth));
  const [selected, setSelected] = useState<number>(Number(draft.tooth) || (dentition === 'primary' ? 84 : 46));
  const has3d = useMemo(() => webglAvailable(), []);
  const [view, setView] = useState<'3d' | '2d'>(has3d && window.innerWidth >= 700 ? '3d' : '2d');
  const [failure, setFailure] = useState<string>();
  const onError = useCallback((m: string) => {
    setFailure(m);
    setView('2d');
  }, []);
  const [voice, setVoice] = useState(false);
  /** A surface clicked on the 3D model, waiting for the editor to pick it up. */
  const [surfaceHint, setSurfaceHint] = useState<{ tooth: number; letter: SurfaceLetter } | null>(null);
  const select3d = useCallback((tooth: number, surface?: SurfaceLetter) => {
    setSelected(tooth);
    setSurfaceHint(surface ? { tooth, letter: surface } : null);
  }, []);

  const openWork = useMemo(
    () =>
      openWorkEvents(
        [
          ...visit.openPlannedSteps.map((s) => ({ tooth: s.tooth, procedure: s.procedure, source: 'visit' as const })),
          ...(visit.openPlanItems ?? []).map((i) => ({ tooth: i.tooth, procedure: i.procedure, source: 'plan' as const })),
        ],
        date,
      ),
    [visit.openPlannedSteps, visit.openPlanItems, date],
  );
  const today = useMemo(() => draftEvents(draft.toothFindings, date, visit.id), [draft.toothFindings, date, visit.id]);
  const state = useMemo(() => replay([...visit.chartEvents, ...openWork, ...today]), [visit.chartEvents, openWork, today]);
  const changedToday = useMemo(() => new Set(draft.toothFindings.map((f) => f.tooth)), [draft.toothFindings]);
  const show3d = view === '3d';
  // Gum readings for the cross-section: this visit's perio chart if the tooth was probed, else the last signed one.
  const perio = useMemo((): PerioSource => {
    const probed = (t: { pd: (number | null)[] } | undefined) => !!t && t.pd.some((v) => v != null);
    const today = draft.perio?.teeth.find((t) => t.tooth === selected);
    if (probed(today)) return { tooth: today, label: 'this visit' };
    const earlier = visit.previousPerio?.chart.teeth.find((t) => t.tooth === selected);
    if (probed(earlier) && visit.previousPerio) return { tooth: earlier, label: formatDate(visit.previousPerio.date) };
    return { tooth: undefined, label: '' };
  }, [draft.perio, visit.previousPerio, selected]);

  return (
    <div className="stack">
      <StepIntro n={4} title="Dental chart">
        Pick a tooth, its surfaces and a condition. The chart combines earlier signed visits with today's entries; 3D and 2D show the same chart.
      </StepIntro>
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <Segmented
          label="Dentition"
          value={dentition}
          onChange={(d) => {
            setDentition(d);
            if (d === 'primary' && selected < 51) setSelected(84);
            if (d === 'permanent' && selected >= 51) setSelected(46);
          }}
          options={[
            { value: 'permanent', label: 'Permanent' },
            { value: 'mixed', label: 'Mixed' },
            { value: 'primary', label: 'Primary' },
          ]}
        />
        <div className="row">
          {!readOnly && !voice && (
            <Button variant="soft" size="sm" icon={<Icon name="mic" size={16} />} onClick={() => setVoice(true)}>
              Chart by voice
            </Button>
          )}
          <Segmented
            label="Chart view"
            value={view}
            onChange={(v) => {
              if (v === '3d' && !has3d) return;
              setFailure(undefined);
              setView(v);
            }}
            options={[
              { value: '3d', label: '3D model' },
              { value: '2d', label: '2D chart' },
            ]}
          />
        </div>
      </div>
      {!readOnly && voice && (
        <VoiceCharting
          visitId={visit.id}
          chart={state}
          onClose={() => setVoice(false)}
          onAdd={(entries) => {
            entries.forEach((entry) => dispatch({ type: 'addChartEntry', entry }));
            const tooth = entries[0]?.tooth;
            if (!tooth) return;
            setSelected(tooth);
            if (entries.some((e) => e.tooth >= 51) && dentition === 'permanent') setDentition('mixed');
            else if (entries.some((e) => e.tooth < 51) && dentition === 'primary') setDentition('mixed');
          }}
        />
      )}
      {!has3d && <span className="field__hint">3D is not available on this device; the 2D chart is fully equivalent.</span>}
      {failure && <Alert tone="warning">{failure} Showing the 2D chart instead — your entries are unchanged.</Alert>}
      <div className="chart-layout">
        <div className="subcard">
          {show3d ? (
            <Suspense fallback={<LoadingState label="Loading 3D model" rows={2} />}>
              <Odontogram3D selected={selected} onSelect={select3d} state={state} onError={onError} dentition={dentition} ageYears={age} />
            </Suspense>
          ) : (
            <ToothChart selected={selected} onSelect={setSelected} state={state} dentition={dentition} highlight={changedToday} />
          )}
          <p className="field__hint" style={{ textAlign: 'center' }}>
            {changedToday.size > 0 && !show3d && 'Shaded teeth: changed in this visit. '}
            {show3d && 'Click a surface to pick it for the entry. '}FDI numbering. Simplified anatomy for documentation, not a diagnostic image.
          </p>
        </div>
        <div className="chart-below">
          <section className="subcard chart-panel" aria-live="polite">
            <div>
              <SelectField
                label="Selected tooth"
                value={String(selected)}
                onChange={(e) => setSelected(Number(e.target.value))}
                options={dentition === 'primary' ? PRIMARY_OPTIONS : dentition === 'mixed' ? [...PERMANENT_OPTIONS, ...PRIMARY_OPTIONS] : PERMANENT_OPTIONS}
              />
              <OnThisTooth tooth={selected} list={state.get(selected) ?? []} />
              <ToothImages patientId={visit.patient.id} tooth={selected} newTab />
              {!readOnly && (
                <Button block variant="secondary" disabled={draft.tooth === String(selected)} onClick={() => dispatch({ type: 'set', patch: { tooth: String(selected) } })} style={{ marginTop: 'var(--sp-4)' }}>
                  {draft.tooth === String(selected) ? 'Used in Diagnosis' : 'Use this tooth in Diagnosis'}
                </Button>
              )}
            </div>
            {!readOnly && (
              <EntryEditor
                key={selected}
                tooth={selected}
                otherSuggestions={labels(catalog.toothFinding)}
                onAdd={(entry) => dispatch({ type: 'addChartEntry', entry })}
                surfaceHint={surfaceHint?.tooth === selected ? surfaceHint : undefined}
                onHintUsed={() => setSurfaceHint(null)}
              />
            )}
          </section>
          <TodayList draft={draft} dispatch={dispatch} readOnly={readOnly} procedures={labels(catalog.procedure)} onPick={setSelected} />
        </div>
      </div>
      <SectionPanel tooth={selected} list={state.get(selected) ?? NO_CONDITIONS} perio={perio} />
    </div>
  );
}

function OnThisTooth({ tooth, list }: { tooth: number; list: ActiveCondition[] }) {
  return (
    <div className="chart-now" aria-label={`Chart of tooth ${tooth}`} role="region">
      <h3>On tooth {tooth}</h3>
      {list.length ? (
        <ul className="chart-now__list">
          {list.map((a, i) => (
            <li key={i}>
              <span className={cx('chart-chip', `chart-chip--${a.status}`, `chart-chip--${conditionDef(a.condition)?.mark ?? 'note'}`)} aria-hidden="true" />
              <span className="chart-now__text">{activeText(tooth, a)}</span>
              <span className="chart-now__meta">{a.draft ? <Badge tone="info">Today</Badge> : a.visitId === OPEN_WORK ? 'open work' : `since ${formatDate(a.since)}`}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing recorded on this tooth.</p>
      )}
    </div>
  );
}

function EntryEditor({
  tooth,
  otherSuggestions,
  onAdd,
  surfaceHint,
  onHintUsed,
}: {
  tooth: number;
  otherSuggestions: string[];
  onAdd: (e: import('./chartModel').DraftChartEntry) => void;
  /** A surface clicked on the 3D model: toggled in the picker, like clicking it here. */
  surfaceHint?: { tooth: number; letter: SurfaceLetter };
  onHintUsed?: () => void;
}) {
  const [code, setCode] = useState('caries');
  const def = conditionDef(code)!;
  const [surfaces, setSurfaces] = useState('');
  const [status, setStatus] = useState<ChartStatus>('existing');
  const [material, setMaterial] = useState('');
  const [otherText, setOtherText] = useState('');
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const hatchId = `pick${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const listId = `${hatchId}-other`;

  const effectiveSurfaces = def.scope === 'tooth' ? '' : surfaces;
  const effectiveStatus: ChartStatus = def.statuses.includes(status) ? status : def.statuses[0]!;
  const error = validateEntry(tooth, code, effectiveSurfaces, effectiveStatus, material || null, otherText);
  const preview = describe(tooth, code, effectiveSurfaces, effectiveStatus, material || null, otherText);

  const toggle = (letter: string) => setSurfaces((s) => [...'MODBLC'].filter((c) => (c === letter ? !s.includes(c) : s.includes(c))).join(''));
  useEffect(() => {
    // Each click object is handled once (React may run effects twice in development).
    if (!surfaceHint || usedHints.has(surfaceHint)) return;
    usedHints.add(surfaceHint);
    if (def.scope !== 'tooth') toggle(surfaceHint.letter);
    onHintUsed?.();
  }, [surfaceHint, def.scope, onHintUsed]);
  const choose = (c: string) => {
    setCode(c);
    setMaterial('');
    setTouched(false);
    const next = conditionDef(c)!;
    if (!next.statuses.includes(status)) setStatus(next.statuses[0]!);
  };

  function add() {
    setTouched(true);
    if (error) return;
    onAdd({
      tooth,
      condition: code,
      surfaces: effectiveSurfaces,
      status: effectiveStatus,
      material: material || null,
      detail: code === 'other' ? otherText.trim() : null,
      finding: preview,
      note: note.trim(),
    });
    setSurfaces('');
    setNote('');
    setOtherText('');
    setTouched(false);
  }

  const shapes = surfaceShapes(tooth, 50, 50, 40);
  return (
    <div className="chart-editor">
      <ChartPatterns id={hatchId} />
      <fieldset className="chart-editor__conditions">
        <legend>Condition</legend>
        {GROUPS.map(({ group, title }) => (
          <div key={group} className="chart-editor__group" role="group" aria-label={title}>
            <span className="chart-editor__grouptitle">{title}</span>
            <div className="chip-group">
              {CONDITIONS.filter((c) => c.group === group).map((c) => (
                <button key={c.code} type="button" className="chip" aria-pressed={code === c.code} onClick={() => choose(c.code)}>
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </fieldset>

      {def.scope !== 'tooth' && (
        <fieldset className="chart-editor__surfaces">
          <legend>
            Surfaces {def.scope === 'optional' && <span className="muted">(optional)</span>}
          </legend>
          <div className="surface-picker">
            <svg viewBox="0 0 100 100" className="surface-picker__svg" aria-hidden="true">
              <circle cx="50" cy="50" r="46" className={cx('surface-picker__cervical', surfaces.includes('C') && 'is-picked')} onClick={() => toggle('C')} />
              <SurfaceDiagram tooth={tooth} list={[]} hatchId={hatchId} cx={50} cy={50} R={40} picked={surfaces} />
              {shapes.map((s) => (
                <path key={s.letter} d={s.d} className="surface-picker__hit" onClick={() => toggle(s.letter)} />
              ))}
              {shapes.map((s, i) => {
                const pos = [
                  [50, 22],
                  [80, 53],
                  [50, 84],
                  [20, 53],
                  [50, 53],
                ][i]!;
                return (
                  <text key={s.letter} x={pos[0]} y={pos[1]} className={cx('surface-picker__letter', surfaces.includes(s.letter) && 'is-picked')}>
                    {s.letter === 'O' && tooth % 10 <= 3 ? 'I' : s.letter}
                  </text>
                );
              })}
            </svg>
            <div className="surface-picker__buttons" role="group" aria-label={`Surfaces of tooth ${tooth}`}>
              {[...'MODBLC'].map((letter) => (
                <button key={letter} type="button" className="chip" aria-pressed={surfaces.includes(letter)} onClick={() => toggle(letter)}>
                  {surfaceName(tooth, letter)}
                </button>
              ))}
            </div>
          </div>
        </fieldset>
      )}

      {def.statuses.length > 1 && (
        <Segmented label="Status" value={effectiveStatus} onChange={setStatus} options={def.statuses.map((s) => ({ value: s, label: STATUS_TEXT[s] }))} />
      )}
      {def.materials.length > 0 && (
        <SelectField label="Material (optional)" placeholder="Not specified" value={material} onChange={(e) => setMaterial(e.target.value)} options={def.materials.map((m) => ({ value: m, label: m }))} />
      )}
      {code === 'other' && (
        <>
          <TextField label="Finding" maxLength={80} list={listId} value={otherText} onChange={(e) => setOtherText(e.target.value)} hint="Your own words, or pick a clinic term." />
          <datalist id={listId}>
            {otherSuggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </>
      )}
      <TextField label="Note (optional)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="chart-editor__preview" aria-live="polite">
        <span className="muted">Will record:</span> <strong>Tooth {tooth} · {preview}</strong>
      </div>
      {touched && error && <Alert tone="warning">{error}</Alert>}
      <Button block icon={<Icon name="check" size={18} />} onClick={add}>
        Add to chart
      </Button>
    </div>
  );
}

function TodayList({
  draft,
  dispatch,
  readOnly,
  procedures,
  onPick,
}: Pick<StepProps, 'draft' | 'dispatch' | 'readOnly'> & { procedures: string[]; onPick: (tooth: number) => void }) {
  const procedureFor = (condition?: string) => procedures.find((p) => conditionForProcedure(p) === condition);
  return (
    <section className="subcard chart-today">
      <h3>Recorded this visit ({draft.toothFindings.length})</h3>
      {draft.toothFindings.length ? (
        <ul className="list list--boxed">
          {draft.toothFindings.map((f, i) => {
            const procedure = f.status && f.status !== 'existing' ? procedureFor(f.condition) : undefined;
            const already = procedure && draft.plan.some((p) => p.procedure === procedure && p.tooth === String(f.tooth));
            return (
              <li key={i} className="list__item">
                <div>
                  <Button variant="link" size="sm" className="chart-today__tooth" onClick={() => onPick(f.tooth)}>
                    Tooth {f.tooth}
                  </Button>
                  <div className="list__meta">
                    {f.finding}
                    {f.note ? ` · ${f.note}` : ''}
                  </div>
                </div>
                {!readOnly && (
                  <div className="row" style={{ gap: 'var(--sp-2)' }}>
                    {procedure && (
                      <Button
                        variant="link"
                        size="sm"
                        disabled={!!already}
                        aria-label={`Add ${procedure} on tooth ${f.tooth} to treatment`}
                        onClick={() => dispatch({ type: 'addPlan', item: { procedure, tooth: String(f.tooth), status: f.status === 'completed' ? 'Completed' : 'Planned', shared: false } })}
                      >
                        {already ? 'In treatment' : 'Add to treatment'}
                      </Button>
                    )}
                    <Button variant="link" size="sm" aria-label={`Remove ${f.finding} on tooth ${f.tooth}`} onClick={() => dispatch({ type: 'removeChartEntry', index: i })}>
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">Nothing charted in this visit yet.</p>
      )}
    </section>
  );
}
