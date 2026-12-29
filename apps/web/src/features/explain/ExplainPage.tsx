import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { explanationApi, type ExplainDraft, type ExplainFact, type SavedExplanation } from '../../data/endpoints';
import { EntrySource } from '../../components/domain/EntrySource';
import { formatDate } from '../../data/dates';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button, buttonClass } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { CheckboxField, TextareaField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { known, listOf } from '../../i18n/text';

const GROUPS: { title: string; kinds: ExplainFact['kind'][] }[] = [
  { title: 'Findings', kinds: ['found', 'noted'] },
  { title: 'Planned treatment', kinds: ['planned'] },
  { title: 'Proposed, waiting for the patient’s decision', kinds: ['proposed'] },
  { title: 'Done', kinds: ['done'] },
];
const TEXT_MAX = 6000;
type Wording = 'ai' | 'standard';
type Language = 'en' | 'ar';

/** Phase 5f: documented entries → explanation in everyday words → the dentist edits and approves → saved, then shared or printed. */
export function ExplainPage() {
  const { patientId = '' } = useParams();
  const state = useAsync(() => explanationApi.page(patientId), [patientId]);
  return (
    <>
      <Link to={`/doctor/patients/${patientId}`} className="back-link">
        <Icon name="back" size={16} /> Patient record
      </Link>
      <Async state={state} loadingLabel="Loading the record" rows={4}>
        {(page) => (
          <>
            <PageHeader eyebrow={`${page.patient.fullName} · ${page.patient.code}`} title="Explain to the patient" subtitle="Choose documented entries. You read, edit and approve the text before anything is saved." />
            <div className="stack">
              <Writer patientId={patientId} facts={page.facts} maxItems={page.maxItems} aiAvailable={page.aiAvailable} aiExternal={page.aiExternal === true} onSaved={state.reload} />
              <SavedList list={page.saved} hasPortal={page.hasPortal} onChanged={state.reload} />
            </div>
          </>
        )}
      </Async>
    </>
  );
}

function Writer({ patientId, facts, maxItems, aiAvailable, aiExternal, onSaved }: { patientId: string; facts: ExplainFact[]; maxItems: number; aiAvailable: boolean; aiExternal: boolean; onSaved: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [language, setLanguage] = useState<Language>('en');
  const [draft, setDraft] = useState<ExplainDraft>();
  const [wording, setWording] = useState<Wording>('standard');
  const [texts, setTexts] = useState<Record<Wording, string>>({ ai: '', standard: '' });
  const [busy, setBusy] = useState<'writing' | 'saving' | null>(null);
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  // A saved explanation reloads the page: entries that no longer exist are no longer chosen.
  const keys = chosen.filter((k) => facts.some((f) => f.key === k));
  const text = texts[wording];
  const original = draft ? (wording === 'ai' ? draft.worded : draft.standard) : null;

  async function write() {
    const run = new AbortController();
    abort.current = run;
    setBusy('writing');
    setError(undefined);
    try {
      const d = await explanationApi.draft(patientId, keys, language, run.signal);
      if (run.signal.aborted) return;
      setDraft(d);
      setTexts({ ai: d.worded ?? '', standard: d.standard });
      setWording(d.worded ? 'ai' : 'standard');
    } catch (err) {
      if (!run.signal.aborted) setError(errorMessage(err));
    } finally {
      if (abort.current === run) setBusy(null);
    }
  }
  function stop() {
    abort.current?.abort();
    abort.current = null;
    setBusy(null);
  }
  function discard() {
    setDraft(undefined);
    setError(undefined);
  }
  async function approve() {
    if (!draft) return;
    setBusy('saving');
    setError(undefined);
    try {
      await explanationApi.approve(patientId, draft.draft, text, wording === 'ai');
      setDraft(undefined);
      setChosen([]);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (draft)
    return (
      <Card title="Read, edit and approve" subtitle="Nothing is saved yet, and the patient sees nothing.">
        <div className="stack stack--sm">
          {draft.worded ? (
            <div className="row">
              <Segmented label="Wording" value={wording} onChange={setWording} options={[{ value: 'ai', label: 'AI wording' }, { value: 'standard', label: 'Standard wording' }]} />
              <span className="field__hint">
                {wording === 'ai'
                  ? `The lines about the patient are worded by ${draft.model} and checked against the record. The general information is the clinic’s fixed text.`
                  : 'The clinic’s fixed text, not AI.'}
              </span>
            </div>
          ) : (
            <p className="field__hint">
              {known(draft.problem) ?? (draft.language === 'ar' ? 'This is the clinic’s fixed Egyptian Arabic wording, not AI: the local AI does not write Arabic reliably. A native speaker should read it before real use.' : 'The clinic’s fixed text, not AI.')}
            </p>
          )}
          {draft.gaps.length > 0 && (
            <Alert tone="warning" title="Not in the text">
              <ul className="explain-gaps">
                {draft.gaps.map((g) => (
                  <li key={g}>{known(g)}</li>
                ))}
              </ul>
            </Alert>
          )}
          <TextareaField
            key={wording}
            className="explain-text"
            label={draft.language === 'ar' ? 'Explanation (Egyptian Arabic)' : 'Explanation (English)'}
            dir={draft.language === 'ar' ? 'rtl' : 'ltr'}
            lang={draft.language}
            rows={16}
            maxLength={TEXT_MAX}
            value={text}
            onChange={(e) => setTexts((t) => ({ ...t, [wording]: e.target.value }))}
          />
          <div>
            <h3 className="explain-sources__title">From the record</h3>
            <ul className="explain-sources" aria-label="Sources">
              {draft.sources.map((s) => (
                <li key={`${s.kind}${s.text}`}>
                  {known(s.text)} · <Link to={s.link}>{known(s.source)}</Link>
                </li>
              ))}
            </ul>
          </div>
          {error && (
            <Alert tone="error" title="Not saved">
              {error}
            </Alert>
          )}
          <div className="row">
            <Button icon={<Icon name="check" size={16} />} loading={busy === 'saving'} disabled={text.trim().length < 30} onClick={() => void approve()}>
              Approve and save
            </Button>
            <Button variant="ghost" disabled={busy === 'saving'} onClick={discard}>
              Discard
            </Button>
            {original !== null && text !== original && <span className="field__hint">Edited by you</span>}
          </div>
        </div>
      </Card>
    );

  return (
    <Card title="Choose what to explain" subtitle={`Signed entries and plans only. Up to ${maxItems}.`}>
      {facts.length === 0 ? (
        <EmptyState compact bare icon="clipboard" title="Nothing to explain yet" body="Findings and treatment appear here after a visit is signed or a plan is presented." />
      ) : (
        <div className="stack stack--sm">
          {GROUPS.map(({ title, kinds }) => {
            const own = facts.filter((f) => kinds.includes(f.kind));
            if (!own.length) return null;
            return (
              <fieldset key={title} className="explain-group">
                <legend>{title}</legend>
                {own.map((f) => (
                  <div key={f.key} className="explain-choice">
                    <CheckboxField
                      checked={keys.includes(f.key)}
                      disabled={busy !== null || (!keys.includes(f.key) && keys.length >= maxItems)}
                      onChange={(on) => setChosen(on ? [...keys, f.key] : keys.filter((k) => k !== f.key))}
                      label={known(f.text)}
                    />
                    <p className="field__hint">
                      <EntrySource date={f.date} source={f.source} link={f.link} />
                      {!f.explained && ' · no standard explanation, add your own words'}
                    </p>
                    {f.conflict && <p className="explain-choice__conflict">{known(f.conflict)}. Sort this out before you explain it.</p>}
                  </div>
                ))}
              </fieldset>
            );
          })}
          {error && (
            <Alert tone="error" title="No explanation">
              {error}
            </Alert>
          )}
          <div className="row">
            <Segmented label="Language" value={language} onChange={setLanguage} options={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'العربية (مصري)' }]} />
            <Button icon={<Icon name="edit" size={16} />} loading={busy === 'writing'} disabled={keys.length === 0} onClick={() => void write()}>
              Write explanation
            </Button>
            {busy === 'writing' && (
              <Button variant="ghost" onClick={stop}>
                Stop
              </Button>
            )}
            {language === 'ar' ? (
              <span className="field__hint">Standard wording, not AI.</span>
            ) : (
              <span className="field__hint">{!aiAvailable ? 'The AI is not available: standard wording.' : aiExternal ? 'Worded by an outside AI service (the chosen entries are sent without names) and checked against the record.' : 'Worded by the local AI and checked against the record.'}</span>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function SavedList({ list, hasPortal, onChanged }: { list: SavedExplanation[]; hasPortal: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  async function change(id: string, action: 'share' | 'withdraw') {
    setBusy(id);
    setError(undefined);
    try {
      await explanationApi[action](id);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <Card title="Approved explanations" subtitle="Kept in the record. The patient sees one only after you show it in the portal.">
      {error && (
        <Alert tone="error" title="Not changed">
          {error}
        </Alert>
      )}
      {list.length === 0 ? (
        <EmptyState compact bare icon="file" title="None yet" />
      ) : (
        <ul className="explain-saved" aria-label="Approved explanations">
          {list.map((x) => {
            const shown = x.sharedAt !== null && x.withdrawnAt === null;
            return (
              <li key={x.id}>
                <details open={list[0] === x}>
                  <summary>
                    <strong>{formatDate(x.approvedAt.slice(0, 10))}</strong> · {x.language === 'ar' ? 'Egyptian Arabic' : 'English'} · {listOf(x.sources.map((s) => s.text))}
                    {shown && <Badge tone="success">In the portal</Badge>}
                    {x.withdrawnAt && <Badge tone="neutral">Withdrawn</Badge>}
                  </summary>
                  <p className="explain-body" lang={x.language} dir={x.language === 'ar' ? 'rtl' : 'ltr'}>
                    {x.text}
                  </p>
                  <p className="field__hint">
                    Approved by {x.approvedBy} · {x.model ? `AI wording (${x.model})` : 'standard wording'}
                    {x.editedByDoctor && ', edited by the dentist'}
                    {x.firstViewedAt && ` · opened by the patient ${formatDate(x.firstViewedAt.slice(0, 10))}`}
                  </p>
                </details>
                <div className="row">
                  <Link className={buttonClass('secondary', 'sm')} to={`/print/explanation/${x.id}`}>
                    <Icon name="printer" size={16} /> Print
                  </Link>
                  {shown ? (
                    <Button size="sm" variant="ghost" loading={busy === x.id} onClick={() => void change(x.id, 'withdraw')}>
                      Withdraw from the portal
                    </Button>
                  ) : (
                    !x.withdrawnAt &&
                    (hasPortal ? (
                      <Button size="sm" variant="secondary" loading={busy === x.id} onClick={() => void change(x.id, 'share')}>
                        Show in patient portal
                      </Button>
                    ) : (
                      <span className="field__hint">No portal account: print it for the patient.</span>
                    ))
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
