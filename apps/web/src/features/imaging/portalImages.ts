import { api } from '../../lib/api';
import { downloadFile } from '../../lib/transfer';
import { patientToothName } from '../section/sectionModel';
import type { AnnotationContent } from './annotations';
import type { ImageFormat, ImageKind } from './imagingApi';

/**
 * Images a dentist shared with the patient (Phase 4d), as the portal sees them: what the image is, when it was taken,
 * the dentist's note, and an optional "before" image and measurements. No file names, hashes or uploader.
 */
export interface PortalImage {
  kind: ImageKind;
  kindLabel: string;
  radiograph: boolean;
  teeth: number[];
  takenOn: string;
  format: ImageFormat;
  mediaType: string;
  width: number | null;
  height: number | null;
  orientation: number;
  pixelSpacing: [number, number] | null;
  hasThumb: boolean;
}

export interface PortalShare {
  id: string;
  note: string;
  sharedOn: string;
  dentist: string;
  image: PortalImage;
  compare: PortalImage | null;
  hasMeasurements: boolean;
  opened: boolean;
}

export type Which = 'image' | 'compare';

export const portalFileUrl = (shareId: string, which: Which = 'image') => `/api/portal/images/${shareId}/file?which=${which}`;
export const portalThumbUrl = (shareId: string, which: Which = 'image') => `/api/portal/images/${shareId}/thumb?which=${which}`;

export const portalImagesApi = {
  list: (patientId: string) => api.get<PortalShare[]>(`/api/portal/images?patientId=${encodeURIComponent(patientId)}`),
  measurements: (shareId: string) => api.get<{ version: number; content: AnnotationContent }>(`/api/portal/images/${shareId}/measurements`),
  download: (shareId: string, which: Which, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal) =>
    downloadFile(portalFileUrl(shareId, which), 'image', onProgress, signal),
};

/** What each kind of image is, in everyday words. */
export const KIND_EXPLAINED: Record<ImageKind, { title: string; text: string }> = {
  periapical: { title: 'Close-up X-ray', text: 'A close-up X-ray of one to three teeth, showing each tooth from its crown down to the tip of its root and the bone around it.' },
  bitewing: { title: 'Bite X-ray', text: 'An X-ray of the back teeth of both jaws taken while you bite. It shows decay between the teeth and the level of the bone.' },
  panoramic: { title: 'Full-mouth X-ray', text: 'One wide X-ray of both jaws and all the teeth, including teeth that have not come through yet.' },
  cephalometric: { title: 'Side X-ray of the head', text: 'A side view of the head and jaws, used to plan braces and follow growth.' },
  occlusal: { title: 'Jaw-floor X-ray', text: 'An X-ray taken from above or below, showing a larger part of the jaw than a close-up.' },
  cbct: { title: '3D X-ray (CBCT)', text: 'A slice from a 3D X-ray of the jaw, used for implants, wisdom teeth and root canals.' },
  'intraoral-photo': { title: 'Photo of your teeth', text: 'A photo taken inside your mouth with a dental camera.' },
  'extraoral-photo': { title: 'Photo of your smile', text: 'A photo of your face and smile.' },
  document: { title: 'Document', text: 'A document from your record.' },
  other: { title: 'Image', text: 'An image from your record.' },
};

const SIDES: Record<number, string> = { 1: 'upper right', 2: 'upper left', 3: 'lower left', 4: 'lower right', 5: 'upper right baby', 6: 'upper left baby', 7: 'lower left baby', 8: 'lower right baby' };

/** Consecutive numbers as ranges: [14, 15, 16, 17] → "14–17". */
function ranges(sorted: number[]) {
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    out.push(j > i ? `${sorted[i]}–${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return out.join(', ');
}

/** Up to three teeth by name ("lower left first molar (36)"); more by side of the mouth ("upper right 14–17 · lower right 44–47"). */
export function teethInWords(teeth: readonly number[]) {
  if (!teeth.length) return null;
  const sorted = [...teeth].sort((a, b) => a - b);
  if (sorted.length <= 3) return sorted.map((t) => `${patientToothName(t)} (${t})`).join(', ');
  const bySide = new Map<number, number[]>();
  for (const t of sorted) bySide.set(Math.floor(t / 10), [...(bySide.get(Math.floor(t / 10)) ?? []), t]);
  return [...bySide.entries()].map(([q, list]) => `${SIDES[q] ?? 'teeth'} ${ranges(list)}`).join(' · ');
}

/** The headline of a share: "Close-up X-ray of your lower left first molar". */
export function shareTitle(image: PortalImage) {
  const what = KIND_EXPLAINED[image.kind]?.title ?? image.kindLabel;
  if (image.teeth.length === 1) return `${what} of your ${patientToothName(image.teeth[0]!)}`;
  return what;
}
