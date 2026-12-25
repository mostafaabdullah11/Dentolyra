import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { recordQuestionApi, type RecordAnswer, type RecordFact } from '../../data/endpoints';
import { errorMessage } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Alert, Badge, Card, type Tone } from '../../components/ui/Display';
import { TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { useAuth } from '../../auth/AuthContext';
import { known } from '../../i18n/text';

const EXAMPLES = ['What allergies does this patient have?', 'What happened during the previous visits?', 'Which teeth have been treated?', 'What treatments are planned?', 'What has changed since the last appointment?', 'What information is missing?'];

const KIND: Record<RecordFact['kind'], { label: string; tone: Tone }> = {
  current: { label: 'Current', tone: 'success' },
  past: { label: 'Past', tone: 'neutral' },
  planned: { label: 'Planned', tone: 'sky' },
  missing: { label: 'Not documented', tone: 'warning' },
  conflict: { label: 'Entries disagree', tone: 'danger' },
};

/** The last answer, so that opening a source and coming back does not lose it. In memory only, for the same doctor and patient. */
let last: { owner: string; question: string; answer: RecordAnswer } | undefined;

/**
 * Questions about the open record. The entries appear at once (found by rules); the local AI then words a short answer
 * from them, and the server keeps only sentences the entries support. Every number opens the entry it comes from.
 */
export function AskRecord({ patientId }: { patientId: string }) {
  const { session } = useAuth();
  const owner = `${session?.user.id}/${patientId}`;
  const kept = last?.owner === owner ? last : undefined;
  const [question, setQuestion] = useState(kept?.question ?? '');
  const [asked, setAsked] = useState(kept?.question ?? '');
  const [answer, setAnswer] = useState<RecordAnswer | undefined>(kept?.answer);
  const [busy, setBusy] = useState<'entries' | 'ai' | null>(null);
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 3) return;
    abort.current?.abort();
    const run = new AbortController();
    abort.current = run;
    setQuestion(q);
    setAsked(q);
    setError(undefined);
    setAnswer(undefined);
    setBusy('entries');
    const show = (a: RecordAnswer) => {
      last = { owner, question: q, answer: a };
      setAnswer(a);
    };
    try {
      const entries = await recordQuestionApi.ask(patientId, q, false, run.signal);
      if (run.signal.aborted) return;
      show(entries);
      if (entries.canAskAi) {
        setBusy('ai');
        const worded = await recordQuestionApi.ask(patientId, q, true, run.signal);
        if (!run.signal.aborted) show(worded);
      }
    } catch (err) {
      if (!run.signal.aborted) setError(errorMessage(err));
    } finally {
      if (abort.current === run) setBusy(null);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void ask(question);
  }
  function stop() {
    abort.current?.abort();
    abort.current = null;
    setBusy(null);
  }
  function clear() {
    stop();
    last = undefined;
    setAnswer(undefined);
    setAsked('');
    setQuestion('');
    setError(undefined);
  }

  const searching = busy === 'ai' && answer !== undefined && !answer.understood;
  return (
    <Card title="Ask this record" subtitle="Answers come only from what is documented for this patient, with the source of each fact." className="ask">
      <form className="ask__form" onSubmit={submit}>
        <TextField label="Question" dir="auto" maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. Which teeth have been treated? · عنده حساسية من ايه؟" />
        <Button type="submit" icon={<Icon name="search" size={16} />} loading={busy === 'entries'} disabled={question.trim().length < 3}>
          Ask
        </Button>
      </form>
      {!answer && !busy && (
        <div className="chip-group" role="group" aria-label="Example questions">
          {EXAMPLES.map((q) => (
            <button key={q} type="button" className="chip" onClick={() => void ask(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      {error && (
        <Alert tone="error" title="No answer">
          {error}
        </Alert>
      )}
      {answer && (
        <section className="ask__result stack stack--sm" aria-label="Answer" aria-live="polite" aria-busy={busy === 'ai'}>
          <div className="row row--between">
            <strong dir="auto">{asked}</strong>
            <Button size="sm" variant="ghost" onClick={clear}>
              Clear
            </Button>
          </div>
          {answer.answer.length > 0 && (
            <div className="ask__answer">
              <p>
                {answer.answer.map((s) => (
                  <span key={s.text}>
                    {known(s.text)}
                    {s.sources.map((n) => (
                      <Citation key={n} fact={answer.facts[n - 1]} />
                    ))}{' '}
                  </span>
                ))}
              </p>
              <p className="field__hint">
                Worded by AI ({answer.model}) and checked against the entries below{covered(answer) < answer.facts.length && `. It covers ${covered(answer)} of ${answer.facts.length}`}.
              </p>
            </div>
          )}
          {busy === 'ai' && (
            <div className="row">
              <span className="spinner" aria-hidden="true" /> <span className="muted">{answer.external ? 'The outside AI service' : 'The local AI'} {searching ? 'is looking through the record…' : 'is wording a short answer…'}</span>
              <Button size="sm" variant="ghost" onClick={stop}>
                Stop
              </Button>
            </div>
          )}
          {answer.problem && <p className="field__hint">{known(answer.problem)}</p>}
          {!searching && answer.notes.map((n) => (
            <Alert key={n} tone={n.startsWith('These answers') || n.startsWith('This only') ? 'warning' : 'info'}>
              <span dir="auto">{known(n)}</span>
            </Alert>
          ))}
          {answer.suggested && (
            <Alert tone="info" title="Possibly related entries">
              The AI picked these; they may not answer the question. Open the source to check.
            </Alert>
          )}
          {answer.facts.length > 0 && (
            <ol className="ask__facts" aria-label="Record entries">
              {answer.facts.map((f) => (
                <li key={f.number} className={`ask__fact ask__fact--${f.kind}`}>
                  <span className="ask__number">{f.number}</span>
                  <div>
                    <span dir="auto">{known(f.text)}</span>
                    <p className="field__hint">
                      {[f.date, f.link ? null : known(f.source)].filter(Boolean).join(' · ')}
                      {f.link && (
                        <>
                          {f.date && ' · '}
                          <Link to={f.link}>{known(f.source)}</Link>
                        </>
                      )}
                    </p>
                  </div>
                  <Badge tone={KIND[f.kind].tone} dot={false}>
                    {KIND[f.kind].label}
                  </Badge>
                </li>
              ))}
            </ol>
          )}
          {answer.more > 0 && <p className="field__hint">{answer.more} more {answer.more === 1 ? 'entry is' : 'entries are'} not listed. Ask about a tooth or a word, or use the timeline.</p>}
        </section>
      )}
    </Card>
  );
}

const covered = (a: RecordAnswer) => new Set(a.answer.flatMap((s) => s.sources)).size;

function Citation({ fact }: { fact: RecordFact | undefined }) {
  if (!fact) return null;
  const label = `Source ${fact.number}: ${fact.source}`;
  return fact.link ? (
    <Link className="ask__cite" to={fact.link} title={label} aria-label={label}>
      {fact.number}
    </Link>
  ) : (
    <span className="ask__cite">{fact.number}</span>
  );
}
