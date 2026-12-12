import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Icon } from '../../components/ui/Icon';
import { LoadingState } from '../../components/ui/States';
import type { ActiveCondition } from '../chart/chartModel';
import { webglAvailable } from '../odontogram/webgl';
import { computeSection, type LayerKind, type PerioSites, type Plane, type SectionState } from './sectionGeometry';
import { patientToothName, stateFromChart, storiesFor } from './sectionModel';
import { ToothSection } from './ToothSection';

const Cutaway3D = lazy(() => import('./Cutaway3D'));

/** Layers to emphasise when a finding or procedure is explained. */
const EMPHASIS: Record<string, LayerKind[]> = {
  caries: ['caries', 'decalcified'],
  filling: ['filling', 'cavity', 'caries'],
  sealant: ['sealant'],
  crown: ['crown', 'coping'],
  abutment: ['crown', 'coping'],
  veneer: ['veneer'],
  rct: ['inflamedPulp', 'cleanedCanal', 'rootFilling', 'core', 'cavity', 'filling'],
  periapical: ['lesion'],
  implant: ['implant', 'crown'],
  pontic: ['crown'],
  extraction: ['socket'],
  wear: ['worn'],
  fracture: ['crack'],
  unerupted: ['follicle'],
  gums: ['gum', 'pocket'],
};

type Selection = { kind: 'overview' } | { kind: 'found'; key: string } | { kind: 'story'; key: string; step: number } | { kind: 'gums'; healthy: boolean };

const AUTOPLAY_MS = 6000;

/**
 * Education mode (Phase 3d): a full-screen, patient-facing explanation of one tooth. Shows what is inside the tooth,
 * what was found (plain-language text of each charted condition) and, for planned work, the procedure step by step in
 * the cross-section. No names or other patients' data are shown. Wording is demonstration content for dentist review.
 */
export function ExplainMode({ tooth, list, perio, perioLabel, onClose }: { tooth: number; list: ActiveCondition[]; perio: PerioSites | null; perioLabel: string; onClose: () => void }) {
  const stories = useMemo(() => storiesFor(tooth, list, perio), [tooth, list, perio]);
  const current = useMemo(() => stateFromChart(list, perio), [list, perio]);
  const [sel, setSel] = useState<Selection>(() => (stories.planned[0] ? { kind: 'story', key: stories.planned[0].key, step: 0 } : { kind: 'overview' }));
  const [playing, setPlaying] = useState(false);
  const has3d = useMemo(() => webglAvailable(), []);
  const [view, setView] = useState<'diagram' | '3d'>('diagram');
  const rootRef = useRef<HTMLDivElement>(null);

  const story = sel.kind === 'story' ? stories.planned.find((s) => s.key === sel.key) : undefined;
  const finding = sel.kind === 'found' ? stories.found.find((f) => f.key === sel.key) : undefined;
  const step = story && sel.kind === 'story' ? story.steps[Math.min(sel.step, story.steps.length - 1)] : undefined;

  const { state, plane, emphasize, caption } = useMemo((): { state: SectionState; plane: Plane; emphasize: LayerKind[]; caption: string } => {
    if (story && step) return { state: step.state, plane: step.plane ?? stories.plane, emphasize: EMPHASIS[story.code] ?? [], caption: step.title };
    if (finding) return { state: current, plane: finding.plane, emphasize: EMPHASIS[finding.code] ?? [], caption: finding.title };
    if (sel.kind === 'gums') return { state: sel.healthy ? { ...current, perio: null } : current, plane: stories.plane, emphasize: EMPHASIS.gums!, caption: sel.healthy ? 'A healthy gum, for comparison' : `Your gum here (${perioLabel})` };
    return { state: current, plane: stories.plane, emphasize: [], caption: 'Inside your tooth' };
  }, [story, step, finding, sel, current, stories.plane, perioLabel]);
  const section = useMemo(() => computeSection(tooth, plane, state), [tooth, plane, state]);

  const go = useCallback(
    (delta: number) => {
      if (sel.kind !== 'story' || !story) return;
      const next = Math.max(0, Math.min(story.steps.length - 1, sel.step + delta));
      setSel({ ...sel, step: next });
    },
    [sel, story],
  );

  // Autoplay: one step every few seconds, stopping at the last step.
  useEffect(() => {
    if (!playing || sel.kind !== 'story' || !story) return;
    if (sel.step >= story.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => go(1), AUTOPLAY_MS);
    return () => window.clearTimeout(t);
  }, [playing, sel, story, go]);

  // Modal behaviour: focus starts on Close (autoFocus), the page behind does not scroll, Escape closes, Tab stays inside.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    const target = e.target as HTMLElement;
    const typing = target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.getAttribute('role') === 'img';
    if (!typing && sel.kind === 'story' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      setPlaying(false);
      go(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (e.key === 'Tab' && rootRef.current) {
      const items = [...rootRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, select, [tabindex="0"]')];
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  const name = patientToothName(tooth);
  const titleId = `explain-title-${tooth}`;

  return (
    <div ref={rootRef} className="explain" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="explain__bar">
        <div>
          <h2 id={titleId}>Your {name}</h2>
          <p>Tooth {tooth} · explained step by step</p>
        </div>
        <Button
          className="explain__close"
          variant="secondary"
          icon={<Icon name="close" size={18} />}
          onClick={onClose}
          autoFocus
        >
          Close
        </Button>
      </header>
      <div className="explain__body">
        <div className="explain__visual">
          {has3d && (
            <Segmented
              label="Picture"
              value={view}
              onChange={setView}
              options={[
                { value: 'diagram', label: 'Diagram' },
                { value: '3d', label: '3D model' },
              ]}
            />
          )}
          <div key={`${sel.kind}-${sel.kind === 'story' ? sel.step : ''}`} className="explain__fade">
            {view === '3d' && has3d ? (
              <Suspense fallback={<LoadingState label="Loading 3D model" rows={2} />}>
                <p className="tsec__caption">{caption}</p>
                <Cutaway3D section={section} state={state} ghost onError={() => setView('diagram')} />
              </Suspense>
            ) : (
              <ToothSection section={section} emphasize={emphasize} caption={caption} measures={sel.kind === 'gums' || sel.kind === 'overview'} />
            )}
          </div>
        </div>
        <div className="explain__side">
          {story && sel.kind === 'story' && step && (
            <section className="explain__card explain__steps" aria-labelledby="explain-step-title" aria-live="polite">
              <p className="muted" style={{ margin: 0 }}>
                {story.title}
              </p>
              <ol className="explain__dots" aria-label="Steps">
                {story.steps.map((s, i) => (
                  <li key={i}>
                    <button type="button" className="explain__dot" aria-current={i === sel.step ? 'step' : undefined} aria-label={`Step ${i + 1}: ${s.title}`} onClick={() => setSel({ ...sel, step: i })} />
                  </li>
                ))}
              </ol>
              <h3 id="explain-step-title" className="explain__step-title">
                {step.title}
              </h3>
              <p className="explain__step-text">{step.text}</p>
              <div className="explain__nav">
                <Button variant="secondary" disabled={sel.step === 0} onClick={() => (setPlaying(false), go(-1))} icon={<Icon name="chevronLeft" size={18} />}>
                  Back
                </Button>
                <Button disabled={sel.step >= story.steps.length - 1} onClick={() => (setPlaying(false), go(1))} iconAfter={<Icon name="chevronRight" size={18} />}>
                  Next
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (sel.step >= story.steps.length - 1) setSel({ ...sel, step: 0 });
                    setPlaying((p) => !p);
                  }}
                  aria-pressed={playing}
                >
                  {playing ? 'Pause' : 'Play'}
                </Button>
                <span className="explain__count">
                  Step {sel.step + 1} of {story.steps.length}
                </span>
              </div>
            </section>
          )}
          {finding && (
            <section className="explain__card" aria-live="polite">
              <h3>{finding.title}</h3>
              <p>{finding.text}</p>
            </section>
          )}
          {sel.kind === 'gums' && stories.gums && (
            <section className="explain__card" aria-live="polite">
              <h3>Your gums</h3>
              <p>{stories.gums.text}</p>
              <div className="explain__nav" style={{ marginTop: 'var(--sp-3)' }}>
                <Button variant="secondary" aria-pressed={sel.healthy} onClick={() => setSel({ kind: 'gums', healthy: !sel.healthy })}>
                  {sel.healthy ? 'Show your gum' : 'Compare with a healthy gum'}
                </Button>
              </div>
            </section>
          )}
          {sel.kind === 'overview' && (
            <section className="explain__card">
              <h3>Inside your tooth</h3>
              <p>The hard white enamel covers the crown. Under it is dentin, and in the centre the pulp, with the nerve and blood vessels. The root sits in the jawbone, held by a thin ligament, and the gum seals around the tooth.</p>
            </section>
          )}

          {stories.planned.length > 0 && (
            <section aria-labelledby="explain-planned">
              <h3 id="explain-planned" className="explain__heading">
                What is planned
              </h3>
              <ul className="explain__list">
                {stories.planned.map((s) => (
                  <li key={s.key}>
                    <button type="button" className="explain__item" aria-pressed={sel.kind === 'story' && sel.key === s.key} onClick={() => (setPlaying(false), setSel({ kind: 'story', key: s.key, step: 0 }))}>
                      <strong>{s.title}</strong>
                      <span>{s.intro}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="explain-found">
            <h3 id="explain-found" className="explain__heading">
              What the dentist found
            </h3>
            <ul className="explain__list">
              <li>
                <button type="button" className="explain__item" aria-pressed={sel.kind === 'overview'} onClick={() => (setPlaying(false), setSel({ kind: 'overview' }))}>
                  <strong>Inside the tooth</strong>
                  <span>Enamel, dentin, pulp, root, gum and bone.</span>
                </button>
              </li>
              {stories.found.map((f) => (
                <li key={f.key}>
                  <button type="button" className="explain__item" aria-pressed={sel.kind === 'found' && sel.key === f.key} onClick={() => (setPlaying(false), setSel({ kind: 'found', key: f.key }))}>
                    <strong>{f.title}</strong>
                    <span>{f.text}</span>
                  </button>
                </li>
              ))}
              {stories.gums && (
                <li>
                  <button type="button" className="explain__item" aria-pressed={sel.kind === 'gums'} onClick={() => (setPlaying(false), setSel({ kind: 'gums', healthy: false }))}>
                    <strong>Your gums</strong>
                    <span>{stories.gums.deepest ? `Deepest reading ${stories.gums.deepest.mm} mm; healthy is usually 1 to 3 mm.` : 'Gum readings from the periodontal chart.'}</span>
                  </button>
                </li>
              )}
            </ul>
          </section>
        </div>
      </div>
      <p className="explain__foot">Simplified drawing to help explain: not to scale and not a diagnostic image. General demonstration wording, to be reviewed by the dentist. Ask your dentist about anything that is unclear.</p>
    </div>
  );
}
