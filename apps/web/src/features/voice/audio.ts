/** The server accepts only 16 kHz mono 16-bit WAV, so the browser converts its own recording before sending it. */
export const SAMPLE_RATE = 16_000;

export function encodeWav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/** Decodes what MediaRecorder produced (any format this browser records) and resamples it. */
export async function toWav(recording: Blob, maxSeconds: number): Promise<Blob> {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE); // decodeAudioData resamples to the context's rate
  const audio = await decoder.decodeAudioData(await recording.arrayBuffer());
  const length = Math.min(audio.length, Math.floor(maxSeconds * SAMPLE_RATE));
  const mono = new Float32Array(length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i]! += data[i]! / audio.numberOfChannels;
  }
  return encodeWav(mono);
}
