import { useEffect, useRef, useState } from 'react';
import { speechApi, type SpeechLine } from '../../data/endpoints';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert } from '../../components/ui/Display';
import { CheckboxField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { toWav } from './audio';
import { useRecorder } from './useRecorder';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export type SpeechLanguage = 'auto' | 'ar' | 'en';

/**
 * Record → listen → turn into text. The audio stays in this tab until "Turn into text", is processed on the clinic
 * server and is never saved. The text goes back to the dentist for correction; nothing else happens by itself.
 */
export function VoiceRecorder({ visitId, purpose, onLines }: { visitId: string; purpose: 'conversation' | 'chart'; onLines: (lines: SpeechLine[]) => void }) {
  const status = useAsync(() => speechApi.status(visitId), [visitId]);
  const maxSeconds = (purpose === 'chart' ? status.data?.maxChartSeconds : status.data?.maxConversationSeconds) ?? 60;
  const recorder = useRecorder(maxSeconds);
  const [consent, setConsent] = useState(false);
  const [language, setLanguage] = useState<SpeechLanguage>(purpose === 'chart' ? 'en' : 'auto');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function transcribe() {
    if (!recorder.recording) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      let wav: Blob;
      try {
        wav = await toWav(recorder.recording.blob, maxSeconds);
      } catch {
        setError('This recording could not be read. Record it again.');
        return;
      }
      const result = await speechApi.transcribe(visitId, purpose, language, purpose === 'conversation' && consent, wav, controller.signal);
      recorder.discard(); // the audio is not needed any more
      setConsent(false);
      onLines(result.lines);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError(errorMessage(err));
    } finally {
      if (abort.current === controller) abort.current = null;
      setBusy(false);
    }
  }

  if (status.status === 'loading') return <p className="field__hint">Checking voice input…</p>;
  if (status.status === 'error') return <Alert tone="warning">{errorMessage(status.error)}</Alert>;
  if (!status.data.available) return <p className="field__hint">Voice input is not installed on this server. Type or paste the text instead. (Setup: run setup-speech-model.ps1 once.)</p>;

  const needsConsent = purpose === 'conversation' && !consent;
  return (
    <div className="voice" role="group" aria-label={purpose === 'chart' ? 'Dictate charting commands' : 'Record the conversation'}>
      {recorder.state !== 'recording' && (
        <Segmented
          label="Spoken language"
          value={language}
          onChange={setLanguage}
          options={[...(purpose === 'conversation' ? [{ value: 'auto' as const, label: 'Detect' }] : []), { value: 'en' as const, label: 'English' }, { value: 'ar' as const, label: 'العربية' }]}
        />
      )}
      {purpose === 'conversation' && (recorder.state === 'idle' || recorder.state === 'asking') && (
        <CheckboxField label="The patient agreed to be recorded. The recording is turned into text on this clinic server and is not saved." checked={consent} onChange={setConsent} />
      )}
      {(recorder.state === 'idle' || recorder.state === 'asking') && (
        <div className="row">
          <Button icon={<Icon name="mic" size={18} />} disabled={needsConsent} loading={recorder.state === 'asking'} loadingLabel="Waiting for the microphone…" onClick={() => void recorder.start()}>
            Start recording
          </Button>
          {recorder.state === 'asking' && (
            <Button variant="secondary" onClick={recorder.discard}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {recorder.state === 'recording' && (
        <div className="row">
          <span className="voice__live" role="status">
            <span className="voice__dot" aria-hidden="true" /> Recording
          </span>
          <span className="voice__time">
            {clock(recorder.seconds)} / {clock(maxSeconds)}
          </span>
          <span className="voice__level" aria-hidden="true">
            <span style={{ transform: `scaleX(${recorder.level})` }} />
          </span>
          <Button icon={<Icon name="stop" size={18} />} onClick={recorder.stop}>
            Stop
          </Button>
          <Button variant="secondary" onClick={recorder.discard}>
            Cancel
          </Button>
        </div>
      )}
      {recorder.state === 'recorded' && recorder.recording && (
        <>
          <audio controls src={recorder.recording.url} aria-label="Your recording" />
          <div className="row">
            <Button icon={<Icon name="file" size={18} />} loading={busy} loadingLabel="Turning speech into text…" onClick={() => void transcribe()}>
              Turn into text
            </Button>
            {busy ? (
              <Button variant="secondary" onClick={() => abort.current?.abort()}>
                Cancel
              </Button>
            ) : (
              <Button variant="secondary" icon={<Icon name="trash" size={18} />} onClick={recorder.discard}>
                Delete recording
              </Button>
            )}
          </div>
          {busy && <p className="field__hint">Usually a few seconds. The very first use on a computer can take about a minute.</p>}
        </>
      )}
      {(error ?? recorder.error) && <Alert tone="warning">{error ?? recorder.error}</Alert>}
    </div>
  );
}
