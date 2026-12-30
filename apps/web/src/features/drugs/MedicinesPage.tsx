import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AllergyBadge, LevelBadge, SafetyAlerts } from '../../components/domain/Clinical';
import { DidYouMean } from '../../components/domain/DidYouMean';
import { LabelQuotes } from '../../components/domain/LabelQuotes';
import { MedicineField } from '../../components/domain/MedicineField';
import { Avatar } from '../../components/ui/Avatar';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Card, PageHeader } from '../../components/ui/Display';
import { SearchField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { DRUG_GROUP, drugApi, type DrugBrief, type DrugCheck, type DrugDetail, type DrugSection } from '../../data/drugs';
import { clinicalApi } from '../../data/endpoints';
import type { PatientSummary } from '../../data/model';
import { known, listOf } from '../../i18n/text';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { capital, drugKind, listedName } from './drugKind';

type Tab = 'check' | 'lookup';
const MAX = 15;
/** One name once, whatever its capital letters: the server counts it once too. */
const unique = (list: string[]) => list.filter((m, i) => list.findIndex((x) => x.toLowerCase() === m.toLowerCase()) === i);
const kindOf = (d: { id: string; tags: readonly string[]; parts?: readonly unknown[] }) => known(drugKind(d));
/** What the check understood by a typed line: the generic name behind a brand, or each medicine when it names several. */
const understood = (typed: string, d: DrugBrief, all: readonly string[]) =>
  all.length > 1 ? all.join(' + ') : typed.toLowerCase().includes(d.name.split(' ')[0]!.toLowerCase()) ? kindOf(d) : `${d.name} · ${kindOf(d)}`;

/**
 * The medicines reference of the doctor: does this combination interact, and what does the official label say. Everything
 * is answered on the clinic's own server; the page shows the label's sentences and says plainly what it did not check.
 */
export function MedicinesPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'lookup' ? 'lookup' : 'check';
  const drug = params.get('drug');
  const patientId = params.get('patient');
  const [medicines, setMedicines] = useState<string[]>([]);
  const [addError, setAddError] = useState<string>();
  const go = (change: Record<string, string | null>) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      for (const [k, v] of Object.entries(change)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      return next;
    });
  const add = (typed: string) => {
    const name = typed.trim();
    if (!name) return false;
    if (name.length > 160 || medicines.length >= MAX) {
      setAddError(name.length > 160 ? known('Name too long. Enter up to 160 characters per medicine.') : known('Remove a medicine before adding another.'));
      return false;
    }
    setAddError(undefined);
    setMedicines((list) => unique([...list, name]));
    return true;
  };

  return (
    <>
      <PageHeader
        title="Medicines"
        subtitle="Check a combination before you prescribe, or read what the official label says."
        actions={
          <Segmented
            label="Medicines"
            value={tab}
            onChange={(t) => go({ tab: t === 'check' ? null : t })}
            options={[
              { value: 'check', label: 'Check a combination' },
              { value: 'lookup', label: 'Look up a medicine' },
            ]}
          />
        }
      />
      {tab === 'check' ? (
        <CheckTab medicines={medicines} setMedicines={setMedicines} add={add} addError={addError} clearError={() => setAddError(undefined)} patientId={patientId} setPatient={(id) => go({ patient: id })} openDrug={(id) => go({ tab: 'lookup', drug: id })} />
      ) : (
        <LookupTab
          id={drug}
          open={(id) => go({ drug: id })}
          check={(name) => {
            add(name);
            go({ tab: null });
          }}
        />
      )}
    </>
  );
}

/* ---------------- Check a combination ---------------- */
function CheckTab({
  medicines,
  setMedicines,
  add,
  addError,
  clearError,
  patientId,
  setPatient,
  openDrug,
}: {
  medicines: string[];
  setMedicines: (update: (list: string[]) => string[]) => void;
  add: (name: string) => boolean;
  addError?: string;
  clearError: () => void;
  patientId: string | null;
  setPatient: (id: string | null) => void;
  openDrug: (id: string) => void;
}) {
  const [text, setText] = useState('');
  const asked = JSON.stringify([medicines, patientId]);
  const check = useAsync(async () => ({ asked, answer: medicines.length || patientId ? await drugApi.check(medicines, patientId ?? undefined) : null }), [asked], { keepPrevious: true });
  // The previous answer may stay on the screen while the next one loads, but never the answer about another patient.
  const answer = check.data?.answer;
  const data = answer && (answer.patient?.id ?? null) === patientId ? answer : null;
  const current = check.data?.asked === asked;
  // One line can name separate products. Always surface the current server findings.
  const enough = medicines.length > 1 || !!patientId || (current && !!data?.alerts.length);
  const drugOf = (name: string) => data?.medicines.find((m) => m.name === name);

  return (
    <div className="medicines">
      <Card title="What to check" subtitle="Two or more medicines, or one with a patient's record.">
        <div className="stack">
          <MedicineField
            label="Add a medicine"
            hint="Generic or brand name, for example Augmentin or warfarin. Press Enter to add it."
            value={text}
            error={addError}
            onChange={(value) => {
              clearError();
              setText(value);
            }}
            onPick={(name) => {
              if (add(name)) setText('');
            }}
          />
          {medicines.length > 0 && (
            <ul className="med-list" aria-label="Medicines to check">
              {medicines.map((m) => {
                const hit = drugOf(m);
                return (
                  <li key={m}>
                    <span className={cx('med-list__icon', hit && !hit.drug && 'med-list__icon--unknown')} aria-hidden="true">
                      <Icon name={hit && !hit.drug ? 'alert' : 'pill'} size={18} />
                    </span>
                    <span className="med-list__name">
                      <strong>{m}</strong>
                      <small>{!hit ? '' : hit.drug ? understood(m, hit.drug, hit.known) : 'Not in the reference: not checked'}</small>
                      {hit && <DidYouMean typed={m} similar={hit.similar} onUse={(name) => setMedicines((list) => unique(list.map((x) => (x === m ? name : x))))} />}
                    </span>
                    {hit?.drug && hit.known.length === 1 && (
                      <Button variant="link" size="sm" onClick={() => openDrug(hit.drug!.id)} aria-label={hit.byGroup ? `Details of ${m}` : `Label of ${m}`}>
                        {hit.byGroup ? 'Details' : 'Label'}
                      </Button>
                    )}
                    <button type="button" className="icon-btn icon-btn--sm" aria-label={`Remove ${m}`} onClick={() => { clearError(); setMedicines((list) => list.filter((x) => x !== m)); }}>
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {medicines.length >= MAX && <p className="note">Check at most {MAX} medicines at a time.</p>}
          <hr className="divider" />
          <PatientChoice patient={data?.patient ?? null} patientId={patientId} onChange={setPatient} />
        </div>
      </Card>

      <div className="stack">
        {check.status === 'error' ? (
          <Alert tone="error" title="The check did not run">
            {errorMessage(check.error)}{' '}
            <Button variant="link" size="sm" onClick={check.reload}>
              Try again
            </Button>
          </Alert>
        ) : !enough ? (
          <Card>
            <EmptyState bare icon="pill" title={medicines.length ? 'Add one more medicine' : 'Nothing to check yet'} body={medicines.length ? 'Or choose a patient to compare it with their record.' : 'Add the medicines, and the answer appears here.'} />
          </Card>
        ) : !data || !current ? (
          <Card>
            <p className="muted" role="status">
              Checking…
            </p>
          </Card>
        ) : (
          <CheckResult data={data} />
        )}
        <Source updated={data?.labelsUpdated} />
      </div>
    </div>
  );
}

/** What the page itself says about the medicines, for the patient's own ones as well. */
const SAID_ABOVE = ['prescription_unchecked', 'medications_unchecked', 'checked_by_group'];

function CheckResult({ data }: { data: DrugCheck }) {
  const count = (level: string) => [...data.alerts, ...data.taken].filter((a) => a.level === level).length;
  const high = count('high');
  const caution = count('caution');
  const found = data.alerts.filter((a) => !SAID_ABOVE.includes(a.code));
  const all = [...data.medicines, ...(data.patient?.medicines ?? [])];
  const unknown = all.filter((m) => !m.drug).map((m) => m.name);
  const byGroup = all.filter((m) => m.byGroup).map((m) => m.name);
  // Never a green answer for a medicine that nobody compared.
  const unread = !high && !caution && unknown.length > 0;
  const compared = all.length - unknown.length > 1 || data.alerts.some((a) => a.code.startsWith('interaction:'));
  const limited = !compared || byGroup.length > 0;
  const tone = high ? 'high' : caution || unread || limited ? 'caution' : 'clear';
  return (
    <>
      <div className={`verdict verdict--${tone}`} role="status">
        <span className="verdict__icon" aria-hidden="true">
          <Icon name={tone === 'clear' ? 'check' : 'alert'} size={22} />
        </span>
        <div>
          <strong>
            {high === 1
              ? 'One serious warning'
              : high
                ? `${high} serious warnings`
                : caution === 1
                  ? 'One point to consider'
                  : caution
                    ? `${caution} points to consider`
                    : unread || limited
                      ? 'Not everything was checked'
                      : 'No serious interaction found'}
          </strong>
          {unread && <p>The reference does not know: {listOf(unknown)}. Check them in an approved clinical source.</p>}
          <p>
            {high
              ? data.alerts.some((a) => a.level === 'high')
                ? 'Read what was found before you decide. In a visit, signing asks for your reason.'
                : 'Between medicines that the patient already takes: speak to the doctor who prescribed them.'
              : caution
                ? 'Usually manageable: read what to watch for.'
                : !compared
                  ? 'Nothing could be compared yet.'
                  : unread
                    ? 'For the rest, nothing serious was found. This is not proof of safety.'
                    : 'This is not proof that the combination is safe. Doses, kidney and liver function are not checked.'}
          </p>
        </div>
      </div>
      {unknown.length > 0 && !unread && (
        <Alert tone="warning" title="Not checked">
          The reference does not know: {listOf(unknown)}. Check them in an approved clinical source.
        </Alert>
      )}
      {byGroup.length > 0 && (
        <Alert tone="info" title="Checked only by their group">
          No US label for: {listOf(byGroup)}. The rules for their group and the labels of the other medicines were used.
        </Alert>
      )}
      <SafetyAlerts alerts={found} title="What was found" />
      <SafetyAlerts alerts={data.taken} title="Between the medicines already taken" foot={!found.length} />
    </>
  );
}

function PatientChoice({ patient, patientId, onChange }: { patient: DrugCheck['patient']; patientId: string | null; onChange: (id: string | null) => void }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<{ term: string; patients: PatientSummary[] }>();
  const [error, setError] = useState<string>();
  const text = term.trim();
  const found = results?.term === text ? results.patients : undefined;
  useEffect(() => {
    if (text.length < 2) {
      setResults(undefined);
      setError(undefined);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      clinicalApi.patients(text).then(
        (r) => current && (setResults({ term: text, patients: r.slice(0, 6).map((x) => x.patient) }), setError(undefined)),
        (e) => current && setError(errorMessage(e)),
      );
    }, 200);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text]);

  if (patientId)
    return (
      <div className="check-patient">
        <div className="check-patient__head">
          {patient && <Avatar name={patient.fullName} />}
          <div>
            <strong>{patient ? <Link to={`/doctor/patients/${patient.id}`}>{patient.fullName}</Link> : 'Patient'}</strong>
            <small>{patient?.code}</small>
          </div>
          <Button variant="link" size="sm" onClick={() => onChange(null)}>
            Remove patient
          </Button>
        </div>
        {patient && (
          <dl className="check-patient__facts">
            <div>
              <dt>Allergies</dt>
              <dd>
                <AllergyBadge history={{ allergyStatus: patient.allergyStatus, allergies: patient.allergies }} />
              </dd>
            </div>
            <div>
              <dt>Conditions</dt>
              <dd>{patient.conditions.length ? listOf(patient.conditions) : 'None recorded'}</dd>
            </div>
            <div>
              <dt>Current medicines</dt>
              <dd>{patient.medicines.length ? listOf(patient.medicines.map((m) => m.name)) : 'None recorded'}</dd>
            </div>
          </dl>
        )}
      </div>
    );
  return (
    <div className="stack stack--sm">
      <SearchField showLabel label="Patient (optional)" value={term} onChange={setTerm} placeholder="Name or patient number" />
      <span className="field__hint">Adds the allergies, conditions and current medicines of the record to the check.</span>
      {error && <Alert tone="error">{error}</Alert>}
      {found?.length === 0 && <p className="muted">No patient found in your care.</p>}
      {!!found?.length && (
        <ul className="pick-list" aria-label="Patients found">
          {found.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  setTerm('');
                  onChange(p.id);
                }}
              >
                <strong>{p.fullName}</strong>
                <span className="muted">{p.code}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Look up a medicine ---------------- */
function LookupTab({ id, open, check }: { id: string | null; open: (id: string | null) => void; check: (name: string) => void }) {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(term.trim()), 160);
    return () => window.clearTimeout(timer);
  }, [term]);
  const search = query.length < 2 ? '' : query;
  const list = useAsync(() => drugApi.search(search), [search]);
  return (
    <div className="medicines medicines--lookup" data-open={id ? 'true' : undefined}>
      <Card className="medicines__list" padded={false}>
        <div className="medicines__search">
          <SearchField label="Medicine" value={term} onChange={setTerm} placeholder="Generic or brand name" />
        </div>
        <Async state={query !== term.trim() ? { status: 'loading', reload: list.reload } : list} loadingLabel="Loading medicines" rows={4}>
          {(r) =>
            r.drugs.length ? (
              <>
                <p className="medicines__count">{query.length < 2 ? `Used in dentistry · ${r.total} medicines in all` : r.close ? 'No medicine with this name. These are close:' : `${r.drugs.length} found`}</p>
                <ul className="drug-list">
                  {r.drugs.map((d) =>
                    d.parts ? (
                      <li key={d.id} className="drug-list__brand">
                        <p>
                          <strong>{listedName(d)}</strong>
                          <small>{kindOf(d)}</small>
                        </p>
                        <ul aria-label={`Medicines in ${d.name}`}>
                          {d.parts.map((p) => (
                            <li key={p.id}>
                              <DrugRow drug={p} current={p.id === id} open={open} />
                            </li>
                          ))}
                        </ul>
                      </li>
                    ) : (
                      <li key={d.id}>
                        <DrugRow drug={d} current={d.id === id} open={open} />
                      </li>
                    ),
                  )}
                </ul>
              </>
            ) : (
              <EmptyState compact bare icon="search" title="Not in the reference" body="Try the generic name. The reference holds the medicines most often met in dental care." />
            )
          }
        </Async>
      </Card>
      {id ? (
        <DrugSheet key={id} id={id} open={open} check={check} />
      ) : (
        <Card className="medicines__empty">
          <EmptyState bare icon="pill" title="Choose a medicine" body="You will see its warnings, its interactions and the text of its official label." />
        </Card>
      )}
    </div>
  );
}

function DrugRow({ drug, current, open }: { drug: DrugBrief; current: boolean; open: (id: string) => void }) {
  return (
    <button type="button" aria-current={current ? 'true' : undefined} onClick={() => open(drug.id)}>
      <strong>{listedName(drug)}</strong>
      <small>{kindOf(drug)}</small>
    </button>
  );
}

const SECTIONS: [DrugSection, string][] = [
  ['boxed', 'Boxed warning'],
  ['uses', 'What it is for'],
  ['contraindications', 'When not to use it'],
  ['dosage', 'Dose and use'],
  ['warnings', 'Warnings'],
  ['interactions', 'Interactions, as the label puts them'],
  ['pregnancy', 'Pregnancy'],
  ['children', 'Children'],
];

function DrugSheet({ id, open, check }: { id: string; open: (id: string | null) => void; check: (name: string) => void }) {
  const state = useAsync(() => drugApi.detail(id), [id]);
  return (
    <div className="stack drug-sheet">
      <button type="button" className="back-link drug-sheet__back" onClick={() => open(null)}>
        <Icon name="back" size={16} /> All medicines
      </button>
      <Async state={state} loadingLabel="Loading the label" rows={5}>
        {(d) => (
          <>
            <Card>
              <div className="drug-head">
                <span className="drug-head__icon" aria-hidden="true">
                  <Icon name="pill" size={24} />
                </span>
                <div>
                  <h2 lang="en">{d.name}</h2>
                  <p>
                    {kindOf(d)} · {known(DRUG_GROUP[d.group])}
                  </p>
                </div>
                <Button variant="soft" icon={<Icon name="shield" size={18} />} onClick={() => check(d.name)}>
                  Check with others
                </Button>
              </div>
              <OtherNames drug={d} />
            </Card>
            <Interactions drug={d} open={open} />
            {d.label ? (
              <Card title="Official label" subtitle={<LabelLine label={d.label} />} padded={false}>
                {SECTIONS.filter(([key]) => d.sections[key]).map(([key, title]) => (
                  <details key={key} className={cx('label-section', key === 'boxed' && 'label-section--boxed')} open={key === 'boxed' || key === 'uses'}>
                    <summary>{title}</summary>
                    <p lang="en" dir="ltr">
                      {d.sections[key]}
                    </p>
                  </details>
                ))}
              </Card>
            ) : (
              <Card title="No official US label">
                <p className="muted">There is no FDA label for this medicine: it is not on the US market, or only as a food supplement. Its interactions come from the rules for its group, the labels of the other medicines and the French interaction guide. For the dose and the warnings, read the leaflet approved in your country.</p>
              </Card>
            )}
            <Source updated={d.label?.effective} own />
          </>
        )}
      </Async>
    </div>
  );
}

function OtherNames({ drug }: { drug: DrugDetail }) {
  const names = [drug.name, drug.usName, ...drug.aliases].filter((n, i, all) => i > 0 && all.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i);
  return (
    <>
      {names.length > 0 && (
        <p className="drug-head__names">
          <span>Also known as</span>
          {names.map((n) => (
            <span key={n} className="tag" dir="auto">
              {capital(n)}
            </span>
          ))}
        </p>
      )}
      {drug.partOf.length > 0 && (
        <p className="drug-head__names">
          <span>Also inside</span>
          {drug.partOf.map((p) => (
            <span key={p.name} className="tag" dir="ltr">
              {p.name} · {[drug.name, ...p.with].join(' + ')}
            </span>
          ))}
        </p>
      )}
    </>
  );
}

function Interactions({ drug, open }: { drug: DrugDetail; open: (id: string) => void }) {
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const wanted = filter.trim().length < 2 ? '' : filter.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(wanted), 160);
    return () => window.clearTimeout(timer);
  }, [wanted]);
  // The list has the generic names; the server also knows the brands and the Arabic spellings.
  const search = useAsync(async () => ({ query, found: query ? await drugApi.search(query) : null }), [query], { keepPrevious: true });
  const answer = search.data?.query === wanted ? search.data.found : undefined;
  const ids = answer && !answer.close ? answer.drugs.flatMap((d) => d.parts?.map((p) => p.id) ?? [d.id]) : [];
  const list = drug.interactions.filter((i) => !wanted || i.with.name.toLowerCase().includes(wanted.toLowerCase()) || ids.includes(i.with.id));
  const shown = all || wanted ? list : list.slice(0, 8);
  if (!drug.interactions.length)
    return (
      <Card title="Interactions">
        <p className="muted">The reference knows no interaction between this medicine and the others in it. This is not proof of safety.</p>
      </Card>
    );
  return (
    <Card title={`Interactions (${drug.interactions.length})`} subtitle="With the other medicines of the reference, the most serious first." padded={false}>
      {drug.interactions.length > 8 && (
        <div className="medicines__search">
          <SearchField label="Find in the interactions" value={filter} onChange={setFilter} placeholder="Generic or brand name" />
        </div>
      )}
      <ul className="interaction-list">
        {shown.map((i) => (
          <li key={i.with.id}>
            <LevelBadge level={i.level} />
            <div>
              <button type="button" className="link-button" onClick={() => open(i.with.id)}>
                {i.with.name}
              </button>
              <p>
                {i.effect && <strong>{known(i.effect)}. </strong>}
                {known(i.detail)}
              </p>
              <LabelQuotes quotes={i.quotes} />
            </div>
          </li>
        ))}
      </ul>
      {list.length === 0 && (
        <div className="medicines__none" role="status">
          <p>
            {search.status === 'error'
              ? errorMessage(search.error)
              : !answer
                ? 'Searching…'
                : ids.length
                  ? 'The reference names no interaction with it. This is not proof of safety.'
                  : 'Not in the reference: not checked'}
          </p>
          {answer?.close && <DidYouMean typed={wanted} similar={answer.drugs} onUse={(_, d) => setFilter(d.alias ?? d.name)} />}
        </div>
      )}
      {!all && !wanted && list.length > shown.length && (
        <div className="medicines__more">
          <Button variant="link" onClick={() => setAll(true)}>
            Show all {list.length}
          </Button>
        </div>
      )}
    </Card>
  );
}

function LabelLine({ label }: { label: NonNullable<DrugDetail['label']> }): ReactNode {
  return (
    <>
      <span dir="ltr">
        {label.product}, {label.maker}
      </span>
      {' · '}
      <a className="link-out" href={label.url} target="_blank" rel="noreferrer">
        Open the full label <Icon name="referral" size={13} />
      </a>
    </>
  );
}

/** Where the answers come from and what they are not. */
function Source({ updated, own = false }: { updated?: string; own?: boolean }) {
  const date = updated && (updated.includes('-') ? updated : `${updated.slice(0, 4)}-${updated.slice(4, 6)}-${updated.slice(6, 8)}`);
  return (
    <p className="note">
      Rule-based, not AI. Sources: official US product labels (FDA) and the French interaction guide (ANSM, 2023). {date && (own ? `This label is of ${formatDate(date)}. ` : `Collected on ${formatDate(date)}. `)}
      Names, strengths and advice in your country can differ: confirm in the reference that your clinic approves.
      <small className="note__legal">Data provided by the U.S. Food and Drug Administration (https://open.fda.gov).</small>
      <small className="note__legal">
        This product uses publicly available data from the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product.
      </small>
    </p>
  );
}
