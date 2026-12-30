import type { ReactNode } from 'react';
import { comma, isolate } from '../../i18n/language';
import { known, listOf } from '../../i18n/text';
import type { Examination, VisitDetail } from '../../data/endpoints';
import type { MedicalHistory } from '../../data/model';
import { EXAM, examIsEmpty, type VisitDraft } from './visitDraft';
import { cleanChart, summarize, summaryLine } from '../perio/perioModel';
import { entryLines, titleOf, type SpecialtyDef } from '../specialty/specialtyModel';

/** Readable examination lines. Blank items are "not examined" and are summarised, never reported as normal. */
export function examLines(e: Examination): { label: string; value: string }[] {
  if (examIsEmpty(e)) return [];
  const rows: { label: string; value: string }[] = [];
  const vitals = [e.bpSystolic != null && e.bpDiastolic != null && `BP ${e.bpSystolic}/${e.bpDiastolic} mmHg`, e.pulse != null && `pulse ${e.pulse}/min`].filter(Boolean);
  rows.push({ label: 'Vital signs', value: vitals.length ? vitals.join(comma()) : 'Not recorded' });
  const extra = [
    e.facialSymmetry && `Facial symmetry: ${known(e.facialSymmetry)}`,
    e.tmj && `TMJ: ${known(e.tmj)}`,
    e.lymphNodes && `Lymph nodes: ${known(e.lymphNodes)}`,
    e.maxOpeningMm != null && `Max. opening ${e.maxOpeningMm} mm`,
    e.extraOralNote?.trim(),
  ].filter(Boolean);
  rows.push({ label: 'Extra-oral', value: extra.length ? extra.join('; ') : 'Not examined' });
  if (e.softTissue.length === 0) rows.push({ label: 'Soft tissues', value: 'Not examined' });
  else {
    const abnormal = e.softTissue.filter((t) => t.status === 'Abnormal').map((t) => `${known(t.site)}: ${t.note}`);
    const normal = e.softTissue.filter((t) => t.status === 'Normal').map((t) => t.site);
    const missing = EXAM.softTissueSites.filter((s) => !e.softTissue.some((t) => t.site === s));
    rows.push({
      label: 'Soft tissues',
      value: [abnormal.join('; '), normal.length && `No abnormality: ${listOf(normal)}`, missing.length && `Not examined: ${listOf(missing)}`].filter(Boolean).join('. '),
    });
  }
  rows.push({ label: 'Oral hygiene', value: e.oralHygiene ?? 'Not recorded' });
  if (e.bpe.length === 6) {
    const c = (i: number) => e.bpe[i] || '–';
    rows.push({ label: 'BPE', value: isolate(`${c(0)} ${c(1)} ${c(2)} / ${c(5)} ${c(4)} ${c(3)}`) });
  } else rows.push({ label: 'BPE', value: 'Not recorded' });
  return rows;
}

function Block({ letter, title, rows }: { letter: string; title: string; rows: { label: string; value: ReactNode }[] }) {
  return (
    <section className="soap__block" aria-label={title}>
      <h3 className="soap__title">
        <span className="soap__letter" aria-hidden="true">
          {letter}
        </span>
        {title}
      </h3>
      <dl className="pairs">
        {rows.map((r) => (
          <div key={r.label}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const tooth = (t: string | number | null | undefined) => (t ? ` (tooth ${t})` : '');

/** The visit as a SOAP note: a different view of the same structured entries (nothing is generated). */
export function SoapNote({ draft, history, visit, forms = [] }: { draft: VisitDraft; history: MedicalHistory; visit: VisitDetail; /** Needed only for an unsigned draft; a signed visit brings its own lines. */ forms?: readonly SpecialtyDef[] }) {
  const done = (draft.completedSteps ?? []).map((id) => visit.completedSteps.find((c) => c.stepId === id) ?? visit.openPlannedSteps.find((s) => s.id === id)).filter(Boolean);
  const specialist = specialtyRows(draft, visit, forms);
  const allergies = history.allergyStatus === 'Known' ? listOf(history.allergies) : history.allergyStatus === 'None' ? 'No known allergies' : 'Not confirmed';
  return (
    <div className="soap" aria-label="SOAP note" role="region">
      <Block
        letter="S"
        title="Subjective"
        rows={[
          { label: 'Chief complaint', value: listOf(draft.complaints) || 'Not entered' },
          { label: 'Reason for visit', value: visit.appointment.reason ?? visit.appointment.serviceName },
          { label: 'Allergies', value: allergies },
          { label: 'Medical conditions', value: listOf(history.conditions) || 'None recorded' },
          { label: 'Current medicines', value: history.medications?.length ? history.medications.map((m) => [m.name, m.dose, m.frequency].filter(Boolean).join(' ')).join('; ') : 'None recorded' },
          { label: 'History reviewed', value: draft.historyReviewed ? 'Yes' : 'Not yet confirmed' },
        ]}
      />
      <Block
        letter="O"
        title="Objective"
        rows={[
          ...(examIsEmpty(draft.examination) ? [{ label: 'Examination', value: 'Not recorded' }] : examLines(draft.examination)),
          ...perioRows(draft),
          { label: 'Findings', value: listOf(draft.findings) || 'None selected' },
          { label: 'Dental chart', value: draft.toothFindings.length ? draft.toothFindings.map((f) => `${f.tooth}: ${known(f.finding)}${f.note ? ` (${f.note})` : ''}`).join('; ') : 'No tooth findings' },
        ]}
      />
      <Block
        letter="A"
        title="Assessment"
        rows={[
          { label: 'Assessment', value: draft.category || 'Not entered' },
          { label: 'Severity', value: draft.severity || 'Not entered' },
          { label: 'Tooth / area', value: draft.tooth ? `Tooth ${draft.tooth}` : 'Not tooth-specific' },
          ...((visit.safetyAcknowledgements?.length ?? 0) > 0
            ? [{ label: 'Safety alerts acknowledged', value: visit.safetyAcknowledgements!.map((a) => `${a.title} — ${a.reason}`).join('; ') }]
            : []),
        ]}
      />
      <Block
        letter="P"
        title="Plan"
        rows={[
          { label: 'Treatment', value: draft.plan.length ? draft.plan.map((p) => (p.status === 'Completed' ? `Performed: ${known(p.procedure)}${tooth(p.tooth)}` : `Planned: ${known(p.procedure)}${tooth(p.tooth)}`)).join('; ') : 'None' },
          ...(done.length ? [{ label: 'Completed from earlier plan', value: done.map((s) => `${known(s!.procedure)}${tooth(s!.tooth)}`).join('; ') }] : []),
          { label: 'Prescription', value: draft.prescriptions.length ? draft.prescriptions.map((p) => `${p.medication} — ${p.instructions}`).join('; ') : 'None' },
          { label: 'Referral', value: draft.referrals.length ? draft.referrals.map((r) => known(r.destination) + (r.reason ? ` (${r.reason})` : '')).join('; ') : 'None' },
          ...(draft.notes.trim() ? [{ label: 'Clinical notes', value: draft.notes }] : []),
        ]}
      />
      {specialist.length > 0 && (
        <section className="soap__block" aria-label="Specialist care">
          <h3 className="soap__title">
            <span className="soap__letter" aria-hidden="true">
              +
            </span>
            Specialist care
          </h3>
          {specialist.map((r) => (
            <div key={r.label} className="soap__record">
              <p>
                <strong>{r.label}</strong> · {r.stage}
              </p>
              <ul>
                {r.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

/** The specialty records of this visit: as signed, or as they stand in the draft. */
export function specialtyRows(draft: VisitDraft, visit: VisitDetail, forms: readonly SpecialtyDef[]): { label: string; stage: string; lines: string[] }[] {
  if (visit.status === 'Signed') return (visit.specialty ?? []).map((e) => ({ label: e.title, stage: e.stage, lines: e.lines }));
  return (draft.specialty ?? []).flatMap((e) => {
    const def = forms.find((f) => f.id === e.specialty);
    return def ? [{ label: titleOf(e.kind, e.teeth), stage: e.stage, lines: entryLines(def, e) }] : [];
  });
}

/** The periodontal chart as one factual line (the same wording as the record timeline). */
function perioRows(draft: VisitDraft): { label: string; value: string }[] {
  const chart = cleanChart(draft.perio);
  if (!chart) return [];
  const rows = [{ label: 'Periodontal chart', value: summaryLine(summarize(chart)) }];
  if (chart.note) rows.push({ label: 'Periodontal note', value: chart.note });
  return rows;
}
