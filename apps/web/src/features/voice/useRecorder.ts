import { useCallback, useEffect, useRef, useState } from 'react';

export type RecorderState = 'idle' | 'asking' | 'recording' | 'recorded';

/** Why the microphone could not be used, in words the dentist can act on. */
export function microphoneProblem(err: unknown): string {
  switch ((err as { name?: string } | undefined)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'The browser is not allowed to use the microphone. Allow it in the address bar (the lock or microphone icon), then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Connect one and try again, or type the text.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The microphone is in use by another program or stopped responding. Close the other program and try again.';
    default:
      return 'The recording could not be started. Try again, or type the text.';
  }
}

/**
 * Records from the microphone into this tab's memory only. The microphone is released on stop, cancel, error and when
 * the component goes away; the recording is gone as soon as it is discarded.
 */
export function useRecorder(maxSeconds: number) {
  const [state, setState] = useState<RecorderState>('idle');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [recording, setRecording] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState<string>();
  const live = useRef<{ stop: () => void; release: () => void } | null>(null);
  /** Invalidates a permission prompt answered after the dentist gave up on it. */
  const attempt = useRef(0);
  const url = useRef<string | null>(null);

  const forget = useCallback(() => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setRecording(null);
  }, []);

  const discard = useCallback(() => {
    attempt.current++;
    live.current?.release();
    live.current = null;
    forget();
    setState('idle');
    setSeconds(0);
    setLevel(0);
  }, [forget]);

  useEffect(
    () => () => {
      attempt.current++;
      live.current?.release();
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );

  const start = useCallback(async () => {
    discard();
    setError(undefined);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record here. Recording needs a secure (https) address and a current browser. You can type the text instead.');
      return;
    }
    const mine = attempt.current;
    setState('asking');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      if (mine !== attempt.current) return;
      setError(microphoneProblem(err));
      setState('idle');
      return;
    }
    if (mine !== attempt.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    const began = Date.now();
    let meter: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    try {
      meter = new AudioContext();
      analyser = meter.createAnalyser();
      analyser.fftSize = 512;
      meter.createMediaStreamSource(stream).connect(analyser);
    } catch {
      analyser = undefined; // the level bar is a convenience; recording works without it
    }
    const wave = new Uint8Array(512);
    const timer = window.setInterval(() => {
      const elapsed = (Date.now() - began) / 1000;
      setSeconds(elapsed);
      if (analyser) {
        analyser.getByteTimeDomainData(wave);
        setLevel(Math.min(1, Math.max(...wave.map((v) => Math.abs(v - 128))) / 64));
      }
      if (elapsed >= maxSeconds) stop();
    }, 100);
    const release = () => {
      window.clearInterval(timer);
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (recorder.state !== 'inactive') recorder.stop();
      stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      void meter?.close().catch(() => undefined);
    };
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop(); // onstop finishes
    };
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onstop = () => {
      release();
      live.current = null;
      if (!chunks.length) {
        setError('Nothing was recorded. Check the microphone and try again.');
        setState('idle');
        return;
      }
      const blob = new Blob(chunks, { type: recorder.mimeType });
      url.current = URL.createObjectURL(blob);
      setRecording({ blob, url: url.current });
      setLevel(0);
      setState('recorded');
    };
    recorder.onerror = () => {
      discard();
      setError('The recording stopped because of a device problem. Try again.');
    };
    // An unplugged microphone ends its track: keep what was recorded so far.
    stream.getTracks().forEach((t) => {
      t.onended = () => {
        setError('The microphone was disconnected. What was recorded until then is kept.');
        stop();
      };
    });
    live.current = { stop, release };
    recorder.start(1000);
    setSeconds(0);
    setState('recording');
  }, [discard, maxSeconds]);

  const stop = useCallback(() => live.current?.stop(), []);
  return { state, seconds, level, recording, error, start, stop, discard };
}
