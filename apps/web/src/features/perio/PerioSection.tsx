import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Alert } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { TextareaField } from '../../components/ui/Field';
import { formatDate } from '../../data/dates';
import { draftEvents } from '../chart/chartModel';
import type { StepProps } from '../visit/VisitSteps';
import { PerioChartView, PerioSummaryPanel } from './PerioChart';
import { absentTeeth, bpeGuidance, chartIsEmpty, emptyChart, MAX_NOTE, summarize, summaryLine } from './perioModel';

/** The periodontal chart inside the Examination step: optional, offered when the BPE calls for it. */
export function PerioSection({ draft, dispatch, visit, readOnly }: Pick<StepProps, 'draft' | 'dispatch' | 'visit' | 'readOnly'>) {
  const chart = draft.perio ?? null;
  const previous = visit.previousPerio ?? null;
  const absent = useMemo(
    () => absentTeeth([...visit.chartEvents, ...draftEvents(draft.toothFindings, visit.appointment.date, visit.id)]),
    [visit.chartEvents, draft.toothFindings, visit.appointment.date, visit.id],
  );
  const guidance = bpeGuidance(draft.examination.bpe);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const set = (next: typeof chart) => dispatch({ type: 'setPerio', chart: next });

  if (!chart) {
    if (readOnly) return null;
    return (
      <section className="subcard stack stack--sm" aria-label="Periodontal chart">
        <div className="perio-start">
          <div className="stack stack--sm">
            <h3>Periodontal chart</h3>
            <p className="field__hint">
              Six sites per tooth: probing depth, recession, bleeding, plaque, suppuration, mobility and furcation.{absent.size > 0 && ` ${absent.size} absent ${absent.size === 1 ? 'tooth is' : 'teeth are'} skipped (from the dental chart).`}
            </p>
          </div>
          <Button variant={guidance?.level === 'full' ? 'primary' : 'secondary'} onClick={() => set(emptyChart())}>
            Start six-point chart
          </Button>
        </div>
        {guidance && <Alert tone="info">{guidance.text}</Alert>}
        {previous && (
          <p className="perio-last">
            Last chart {formatDate(previous.date)} ({previous.doctorName}): {summaryLine(previous.summary)}. It is shown for comparison once you start.
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="subcard stack stack--sm" aria-label="Periodontal chart">
      <div className="row row--between">
        <h3>Periodontal chart</h3>
        {!readOnly && (
          <Button variant="ghost" size="sm" onClick={() => (chartIsEmpty(chart) ? set(null) : setConfirmRemove(true))}>
            Remove chart
          </Button>
        )}
      </div>
      {guidance && !readOnly && <p className="field__hint">{guidance.text}</p>}
      <PerioChartView chart={chart} onChange={readOnly ? undefined : (c) => set(c)} previous={previous} absent={absent} label="Periodontal chart entry" />
      <PerioSummaryPanel chart={chart} previous={previous} />
      <TextareaField
        label="Periodontal note (optional)"
        maxLength={MAX_NOTE}
        rows={2}
        value={chart.note ?? ''}
        disabled={readOnly}
        onChange={(e) => set({ ...chart, note: e.target.value || null })}
      />
      <Dialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove the periodontal chart?"
        description={`This removes ${summaryLine(summarize(chart))} from this visit's draft.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRemove(false)}>
              Keep chart
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                set(null);
                setConfirmRemove(false);
              }}
            >
              Remove chart
            </Button>
          </>
        }
      >
        <p>Nothing is signed yet, so nothing else changes.</p>
      </Dialog>
    </section>
  );
}
