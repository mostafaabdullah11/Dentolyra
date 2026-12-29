import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Icon } from '../../components/ui/Icon';
import { LoadingState } from '../../components/ui/States';
import type { PerioTooth } from '../../data/endpoints';
import { surfaceName, type ActiveCondition } from '../chart/chartModel';
import { language } from '../../i18n/language';
import { known } from '../../i18n/text';
import { webglAvailable } from '../odontogram/webgl';
import { ExplainMode } from './ExplainMode';
import { computeSection, type Axis, type Plane } from './sectionGeometry';
import { AXIS_TEXT, axisPlane, defaultPlane, perioSites, planeFor, stateFromChart } from './sectionModel';
import { ToothSection } from './ToothSection';

const Cutaway3D = lazy(() => import('./Cutaway3D'));

export interface PerioSource {
  tooth: PerioTooth | undefined;
  /** Where the readings come from, e.g. "this visit" or "Nov 21, 2026". */
  label: string;
}

/** Ends of the position slider, by section orientation. */
function ends(tooth: number, axis: Axis): [string, string] {
  const upper = [1, 2, 5, 6].includes(Math.floor(tooth / 10));
  return axis === 'bl' ? ['Distal', 'Mesial'] : [upper ? 'Palatal' : 'Lingual', 'Buccal'];
}

/**
 * "Inside the tooth" (Phase 3d): a cross-section of the selected tooth from the same chart state as the 2D and 3D
 * charts, with gum levels from the periodontal chart, as a labelled diagram or a 3D cut-away; opens education mode.
 */
export function SectionPanel({ tooth, list, perio }: { tooth: number; list: ActiveCondition[]; perio: PerioSource }) {
  const has3d = useMemo(() => webglAvailable(), []);
  const [plane, setPlane] = useState<Plane>(() => defaultPlane(tooth, list));
  const listRef = useRef(list);
  listRef.current = list;
  useEffect(() => {
    setPlane(defaultPlane(tooth, listRef.current));
  }, [tooth]);
  const [view, setView] = useState<'diagram' | '3d'>('diagram');
  const [ghost, setGhost] = useState(true);
  const [failure, setFailure] = useState<string>();
  const [explain, setExplain] = useState(false);
  const sites = useMemo(() => perioSites(perio.tooth), [perio.tooth]);
  const state = useMemo(() => stateFromChart(list, sites), [list, sites]);
  const section = useMemo(() => computeSection(tooth, plane, state), [tooth, plane, state]);

  // Surfaces with something charted that this orientation cannot show.
  const hidden = useMemo(() => {
    if (state.tooth !== 'natural') return '';
    const letters = new Set(list.flatMap((a) => [...a.surfaces]));
    return [...letters].filter((l) => l !== 'O' && !section.shows.includes(l)).join('');
  }, [list, section.shows, state.tooth]);
  // A charted root-tip lesion this plane misses (flared or off-centre roots): offer the nearest plane that cuts it.
  const lesionPlane = useMemo(() => {
    if (!state.periapical || section.layers.some((l) => l.kind === 'lesion')) return null;
    const candidates: Plane[] = [axisPlane(tooth, plane.axis), axisPlane(tooth, plane.axis === 'bl' ? 'md' : 'bl'), { axis: 'md', offset: 0 }];
    return candidates.find((p) => computeSection(tooth, p, state).layers.some((l) => l.kind === 'lesion')) ?? null;
  }, [state, section.layers, tooth, plane.axis]);
  const [from, to] = ends(tooth, plane.axis);

  return (
    <section className="subcard section-panel" aria-labelledby="section-panel-title">
      <div className="section-panel__head">
        <h3 id="section-panel-title">Inside tooth {tooth}</h3>
        <Button id={`explain-${tooth}`} variant="secondary" size="sm" icon={<Icon name="expand" size={16} />} onClick={() => setExplain(true)}>
          Explain to patient
        </Button>
      </div>
      <div className="section-panel__body">
        <div className="section-panel__visual">
          {view === '3d' && has3d && !failure ? (
            <Suspense fallback={<LoadingState label="Loading 3D cut-away" rows={2} />}>
              <Cutaway3D
                section={section}
                state={state}
                ghost={ghost}
                onError={(m) => {
                  setFailure(m);
                  setView('diagram');
                }}
              />
            </Suspense>
          ) : (
            <ToothSection section={section} />
          )}
        </div>
        <div className="section-panel__side">
          <div className="section-panel__controls">
            <Segmented
              label="Section"
              value={plane.axis}
              onChange={(axis) => setPlane(axis === plane.axis ? plane : axisPlane(tooth, axis))}
              options={(['bl', 'md'] as const).map((a) => ({ value: a, label: AXIS_TEXT[a].label }))}
            />
            <label className="section-panel__slider">
              <span>Section position</span>
              <input type="range" min={-1} max={1} step={0.05} value={plane.offset} onChange={(e) => setPlane({ ...plane, offset: Number(e.target.value) })} aria-valuetext={`${Math.round(Math.abs(plane.offset) * 100)}% towards ${plane.offset < 0 ? from : to}`} />
              <span className="section-panel__ends" aria-hidden="true">
                <span>{from}</span>
                <span>{to}</span>
              </span>
            </label>
            {has3d && (
              <Segmented
                label="Section view"
                value={view}
                onChange={(v) => {
                  setFailure(undefined);
                  setView(v);
                }}
                options={[
                  { value: 'diagram', label: 'Diagram' },
                  { value: '3d', label: '3D cut-away' },
                ]}
              />
            )}
            {view === '3d' && has3d && (
              <label className="check">
                <input type="checkbox" checked={ghost} onChange={(e) => setGhost(e.target.checked)} />
                <span>Show the removed half</span>
              </label>
            )}
          </div>
          <p className="section-panel__note">
            {AXIS_TEXT[plane.axis].hint}. {sites ? `Gum and pocket from the periodontal chart (${perio.label}); bone level schematic.` : 'Gum at a healthy level: no periodontal readings for this tooth.'} Simplified anatomy, not a diagnostic image.
          </p>
          {failure && <p className="section-panel__hidden">{failure} Showing the diagram.</p>}
          {hidden && (
            <p className="section-panel__hidden">
              Charted on the {[...hidden].map((l) => known(surfaceName(tooth, l)).toLowerCase()).join(language() === 'ar' ? ' و' : ' and ')} surface, not visible in this section.{' '}
              <Button variant="link" size="sm" onClick={() => setPlane(planeFor(tooth, hidden, plane))}>
                Show it
              </Button>
            </p>
          )}
          {lesionPlane && (
            <p className="section-panel__hidden">
              The inflamed area at the root tip is not in this section.{' '}
              <Button variant="link" size="sm" onClick={() => setPlane(lesionPlane)}>
                Show it
              </Button>
            </p>
          )}
        </div>
      </div>
      {explain && (
        <ExplainMode
          tooth={tooth}
          list={list}
          perio={sites}
          perioLabel={perio.label}
          onClose={() => {
            setExplain(false);
            document.getElementById(`explain-${tooth}`)?.focus();
          }}
        />
      )}
    </section>
  );
}
