/** Facts from the rest of the record, shown beside a specialty form. They inform the dentist; nothing here fills in or suggests a diagnosis. */
import { known } from '../../i18n/text';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ageFrom, formatDate } from '../../data/dates';
import { specialtyApi, type PerioChart, type PerioEvidenceData, type VisitDetail } from '../../data/endpoints';
import { useAsync } from '../../lib/useAsync';
import { draftEvents, replay, type ChartEvent, type DraftChartEntry } from '../chart/chartModel';
import { imageThumbUrl, imagingApi, type PatientImage } from '../imaging/imagingApi';
import { absentTeeth, cal, cleanChart, INTERDENTAL, order, summarize, summaryLine } from '../perio/perioModel';
import { comma } from '../../i18n/language';

/* ---------------- X-rays and photos ---------------- */

/** Images of the record's teeth, or of a kind this specialty works with, newest first. */
export const relevantImages = (images: readonly PatientImage[], teeth: readonly number[], kinds: readonly string[]) =>
  images.filter((i) => i.teeth.some((t) => teeth.includes(t)) || kinds.includes(i.kind)).sort((a, b) => b.takenOn.localeCompare(a.takenOn));

const SHOWN = 6;

/** Opens in a new tab, so the visit stays where it was. Quiet while loading or on failure: the form works without images. */
export function SpecialtyImages({ patientId, teeth, kinds }: { patientId: string; teeth: readonly number[]; kinds: readonly string[] }) {
  const list = useAsync(() => imagingApi.list(patientId), [patientId]);
  if (list.status !== 'success' || !Array.isArray(list.data?.images)) return null;
  const images = relevantImages(list.data.images, teeth, kinds);
  return (
    <section className="spec-images" aria-label="X-rays and photos for this treatment">
      <h4>
        X-rays and photos <span className="muted">({images.length})</span>
      </h4>
      {images.length === 0 ? (
        <p className="muted">
          None yet.{' '}
          <Link to={`/doctor/patients/${patientId}?view=images`} target="_blank" rel="noopener">
            Add images
          </Link>
        </p>
      ) : (
        <ul className="tooth-images__list">
          {images.slice(0, SHOWN).map((i) => (
            <li key={i.id}>
              <Link to={`/doctor/patients/${patientId}/images/${i.id}`} target="_blank" rel="noopener" aria-label={`Open ${i.kindLabel}${i.teeth.length ? ` of ${i.teeth.join(', ')}` : ''}, ${formatDate(i.takenOn)}, in a new tab`}>
                <Thumb image={i} />
                <span>{i.teeth.length && i.teeth.length <= 4 ? `${i.kindLabel} ${i.teeth.join(', ')}` : i.kindLabel}</span>
                <small>{formatDate(i.takenOn)}</small>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {images.length > SHOWN && (
        <Link to={`/doctor/patients/${patientId}?view=images`} target="_blank" rel="noopener" className="spec-images__all">
          All images
        </Link>
      )}
    </section>
  );
}

function Thumb({ image }: { image: PatientImage }) {
  const [broken, setBroken] = useState(false);
  return image.hasThumb && !broken ? <img src={imageThumbUrl(image.id)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <span className="tooth-images__none" aria-hidden="true" />;
}

/* ---------------- Periodontal facts ---------------- */

/** Today's chart replaces the last signed one: the diagnosis is usually made in the visit that did the probing. */
export function withToday(data: PerioEvidenceData, today: PerioChart | null | undefined): PerioEvidenceData & { today: boolean } {
  const chart = cleanChart(today);
  if (!chart) return { ...data, today: false };
  const bone = new Map(data.teeth.filter((t) => t.bone).map((t) => [t.tooth, t.bone]));
  const worst = (values: (number | null)[]) => {
    const known = values.filter((v): v is number => v != null);
    return known.length ? Math.max(...known) : null;
  };
  const charted = chart.teeth.map((t) => ({
    tooth: t.tooth,
    maxPd: worst(t.pd),
    interdentalCal: worst(INTERDENTAL.map((s) => cal(t, s))),
    mobility: t.mobility,
    furcation: worst(t.furcation),
    bone: bone.get(t.tooth) ?? null,
  }));
  const rest = data.teeth.filter((t) => t.bone && !chart.teeth.some((c) => c.tooth === t.tooth)).map((t) => ({ ...t, maxPd: null, interdentalCal: null, mobility: null, furcation: null }));
  return { ...data, today: true, teeth: [...charted, ...rest].sort((a, b) => order(a.tooth) - order(b.tooth)) };
}

/**
 * What the charts and X-rays say, next to each other: attachment loss between the teeth, deepest pocket, bone loss
 * measured on X-rays, loose teeth and furcations. The dentist reads them and chooses stage and grade.
 */
export function PerioEvidence({ visit, chart, findings }: { visit: VisitDetail; chart: PerioChart | null | undefined; findings: readonly DraftChartEntry[] }) {
  const state = useAsync(() => specialtyApi.perioEvidence(visit.patient.id), [visit.patient.id]);
  const absent = useMemo(() => absentTeeth([...visit.chartEvents, ...draftEvents(findings, visit.appointment.date, visit.id)]), [visit, findings]);
  if (state.status === 'loading') return <p className="muted">Loading the periodontal figures…</p>;
  if (state.status === 'error' || !Array.isArray(state.data?.teeth)) return <p className="muted">The periodontal figures could not be loaded. The charts are in the patient record.</p>;
  const facts = withToday(state.data, chart);
  if (!facts.teeth.length)
    return (
      <div className="spec-facts" role="group" aria-label="Periodontal figures">
        <p>No periodontal chart or bone measurement yet. Chart the gums in the Examination step, or measure the bone level on an X-ray.</p>
      </div>
    );
  const top = (pick: (t: (typeof facts.teeth)[number]) => number | null | undefined) =>
    facts.teeth.reduce<{ value: number; tooth: number } | null>((best, t) => {
      const v = pick(t);
      return v != null && (!best || v > best.value) ? { value: v, tooth: t.tooth } : best;
    }, null);
  const attachment = top((t) => t.interdentalCal);
  const pocket = top((t) => t.maxPd);
  const bone = top((t) => t.bone?.percent);
  const count = (test: (t: (typeof facts.teeth)[number]) => boolean) => facts.teeth.filter(test).length;
  const tiles = [
    { label: 'Attachment loss between teeth', value: attachment ? `${attachment.value} mm` : '—', hint: attachment ? `deepest at ${attachment.tooth}` : 'needs recession readings' },
    { label: 'Deepest pocket', value: pocket ? `${pocket.value} mm` : '—', hint: pocket ? `at ${pocket.tooth}` : 'not charted' },
    { label: 'Bone loss on X-ray', value: bone ? `${bone.value}%` : '—', hint: bone ? `of the root, at ${bone.tooth}` : 'not measured' },
    { label: 'Loose or furcation', value: String(count((t) => (t.mobility ?? 0) > 0 || (t.furcation ?? 0) > 0)), hint: 'teeth' },
    { label: 'Missing teeth', value: String(absent.size), hint: 'any reason' },
  ];
  const source = facts.today
    ? `Today’s chart: ${summaryLine(summarize(chart))}`
    : facts.exam
      ? `Chart of ${formatDate(facts.exam.date)} (${facts.exam.doctorName}): ${summaryLine(facts.exam.summary)}`
      : 'No periodontal chart yet; bone levels only.';
  return (
    <div className="spec-facts" role="group" aria-label="Periodontal figures">
      <p>{source}</p>
      <dl className="spec-tiles">
        {tiles.map((t) => (
          <div key={t.label}>
            <dt>{t.label}</dt>
            <dd>
              <strong>{t.value}</strong> <span>{t.hint}</span>
            </dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>Tooth by tooth ({facts.teeth.length})</summary>
        <div className="spec-table__scroll">
          <table className="spec-figures">
            <thead>
              <tr>
                <th scope="col">Tooth</th>
                <th scope="col">Attachment loss</th>
                <th scope="col">Deepest pocket</th>
                <th scope="col">Bone loss</th>
                <th scope="col">Mobility</th>
                <th scope="col">Furcation</th>
              </tr>
            </thead>
            <tbody>
              {facts.teeth.map((t) => (
                <tr key={t.tooth}>
                  <th scope="row">{t.tooth}</th>
                  <td>{t.interdentalCal == null ? '—' : `${t.interdentalCal} mm`}</td>
                  <td>{t.maxPd == null ? '—' : `${t.maxPd} mm`}</td>
                  <td>
                    {t.bone ? (
                      <Link to={`/doctor/patients/${visit.patient.id}/images/${t.bone.imageId}`} target="_blank" rel="noopener">
                        {t.bone.percent}% ({known(t.bone.imageKind).toLowerCase()}{comma()}{formatDate(t.bone.takenOn)})
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{t.mobility || '—'}</td>
                  <td>{t.furcation || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/* ---------------- Children ---------------- */

const DECAY = ['caries'];
const FILLED = ['filling', 'crown'];

/** Decayed, missing and filled teeth as charted, for primary (dmft) and permanent (DMFT) teeth. */
export function decayCounts(events: readonly ChartEvent[]) {
  const count = { primary: { decayed: 0, missing: 0, filled: 0 }, permanent: { decayed: 0, missing: 0, filled: 0 } };
  for (const [tooth, list] of replay(events)) {
    const c = tooth >= 51 ? count.primary : count.permanent;
    const now = list.filter((a) => a.status !== 'planned');
    // Each tooth counts once, for the worst that applies.
    if (now.some((a) => DECAY.includes(a.condition))) c.decayed++;
    else if (now.some((a) => a.condition === 'missing' || a.condition === 'extraction')) c.missing++;
    else if (now.some((a) => FILLED.includes(a.condition))) c.filled++;
  }
  return count;
}

const counts = (c: { decayed: number; missing: number; filled: number }) => `${c.decayed + c.missing + c.filled} (${c.decayed} decayed, ${c.missing} missing, ${c.filled} filled)`;

export function ChildFacts({ visit, findings }: { visit: VisitDetail; findings: readonly DraftChartEntry[] }) {
  const state = useAsync(() => specialtyApi.records(visit.patient.id), [visit.patient.id]);
  const dmf = useMemo(() => decayCounts([...visit.chartEvents, ...draftEvents(findings, visit.appointment.date, visit.id)]), [visit, findings]);
  const age = ageFrom(visit.patient.dateOfBirth ?? undefined, visit.appointment.date);
  return (
    <div className="spec-facts" role="group" aria-label="About this child">
      <dl className="spec-tiles">
        <div>
          <dt>Age</dt>
          <dd>
            <strong>{age === undefined ? '—' : age}</strong> <span>{age === undefined ? 'date of birth not recorded' : 'years'}</span>
          </dd>
        </div>
        <div>
          <dt>Primary teeth (dmft)</dt>
          <dd>{counts(dmf.primary)}</dd>
        </div>
        <div>
          <dt>Permanent teeth (DMFT)</dt>
          <dd>{counts(dmf.permanent)}</dd>
        </div>
        {state.status === 'success' && (
          <div>
            <dt>Guardian’s identity</dt>
            <dd>{state.data.guardianVerifiedOn ? `Checked by Reception, ${formatDate(state.data.guardianVerifiedOn)}` : 'Not checked by Reception'}</dd>
          </div>
        )}
      </dl>
      <p className="muted">Counted from the dental chart. Primary teeth that fell out naturally count as missing only if they were charted as missing.</p>
    </div>
  );
}
