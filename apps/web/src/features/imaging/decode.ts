import { useEffect, useState } from 'react';
import { errorMessage } from '../../lib/api';
import { decodeDicom, DicomError, parseDicom, type DecodedImage } from './dicom';
import { imagingApi, type PatientImage } from './imagingApi';

/** Turns a downloaded file into pixels: DICOM by our own decoder, photos by the browser (shared by the viewer and comparison). */
export async function decodeFile(image: Pick<PatientImage, 'format' | 'mediaType'>, buffer: ArrayBuffer): Promise<DecodedImage> {
  if (image.format === 'dicom') return decodeDicom(buffer, parseDicom(buffer));
  if (typeof createImageBitmap !== 'function') throw new Error('This browser cannot show images.');
  const bitmap = await createImageBitmap(new Blob([buffer], { type: image.mediaType }));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser cannot draw the image.');
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    return { width: bitmap.width, height: bitmap.height, grey: null, rgba, min: 0, max: 255, window: { center: 127.5, width: 256 }, fullWindow: { center: 127.5, width: 256 }, invert: false };
  } finally {
    bitmap.close();
  }
}

export type LoadPhase = { step: 'download' | 'decode' | 'ready' | 'error'; loaded?: number; total?: number; message?: string; ms?: number };

/** Downloads (no caching, audited by the server) and decodes one image, with progress. */
export function useDecodedImage(image: PatientImage) {
  const [phase, setPhase] = useState<LoadPhase>({ step: 'download' });
  const [decoded, setDecoded] = useState<DecodedImage | null>(null);
  useEffect(() => {
    setDecoded(null);
    if (!image.viewable || image.format === 'pdf') {
      setPhase({ step: 'error', message: 'The browser cannot show this file. Download it to open it in the imaging software.' });
      return;
    }
    setPhase({ step: 'download' });
    const ctl = new AbortController();
    (async () => {
      try {
        const buffer = await imagingApi.download(image.id, (loaded, total) => setPhase({ step: 'download', loaded, total }), ctl.signal);
        setPhase({ step: 'decode' });
        const t0 = performance.now();
        const img = await decodeFile(image, buffer);
        if (ctl.signal.aborted) return;
        setDecoded(img);
        setPhase({ step: 'ready', ms: Math.round(performance.now() - t0) });
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setPhase({ step: 'error', message: e instanceof DicomError ? e.message : errorMessage(e) });
      }
    })();
    return () => ctl.abort();
  }, [image]);
  return { phase, decoded };
}
