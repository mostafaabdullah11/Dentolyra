import { useState } from 'react';
import type { SpeechLine } from '../../data/endpoints';
import { Button, cx } from '../../components/ui/Button';

/**
 * The recognised conversation, line by line. One microphone cannot tell who speaks, so the speakers are a guess the
 * dentist corrects here, together with the words, before the text is used for anything.
 */
export function TranscriptReview({ lines, onUse, onDiscard }: { lines: SpeechLine[]; onUse: (text: string) => void; onDiscard: () => void }) {
  const [rows, setRows] = useState(() => lines.map((l, i) => ({ ...l, key: i })));
  const patch = (key: number, change: Partial<SpeechLine>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const text = rows
    .filter((r) => r.text.trim())
    .map((r) => `${r.speaker === 'doctor' ? 'Doctor' : 'Patient'}: ${r.text.trim()}`)
    .join('\n');
  return (
    <section className="subcard stack stack--sm" aria-label="Check the recognised conversation">
      <h3>Check what was heard</h3>
      <p className="field__hint">Speech recognition makes mistakes. Correct the words and who said them; speakers are guessed.</p>
      <ol className="voice-lines">
        {rows.map((r, i) => (
          <li key={r.key} className={cx('voice-lines__row', r.unsure && 'is-unsure')}>
            <button type="button" className="chip" aria-label={`Line ${i + 1} speaker: ${r.speaker === 'doctor' ? 'Doctor' : 'Patient'}. Change`} onClick={() => patch(r.key, { speaker: r.speaker === 'doctor' ? 'patient' : 'doctor' })}>
              {r.speaker === 'doctor' ? 'Doctor' : 'Patient'}
            </button>
            <textarea
              className="input ai-list__edit"
              rows={1}
              dir="auto"
              maxLength={500}
              aria-label={`Line ${i + 1}${r.unsure ? ' (unclear audio)' : ''}`}
              value={r.text}
              onChange={(e) => patch(r.key, { text: e.target.value.replace(/\n/g, ' '), unsure: false })}
            />
            <Button variant="link" size="sm" aria-label={`Remove line ${i + 1}`} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
              Remove
            </Button>
            {r.unsure && <span className="voice-lines__unsure">Unclear audio: check this line</span>}
          </li>
        ))}
      </ol>
      <div className="row">
        <Button disabled={!text} onClick={() => onUse(text)}>
          Use this conversation
        </Button>
        <Button variant="secondary" onClick={onDiscard}>
          Discard
        </Button>
      </div>
    </section>
  );
}
