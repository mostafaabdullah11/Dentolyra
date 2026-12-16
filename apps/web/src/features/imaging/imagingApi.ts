import type { PatientSummary } from '../../data/model';
import { api } from '../../lib/api';
import { downloadFile, uploadForm } from '../../lib/transfer';
import type { AnnotationContent } from './annotations';
import { toRequest } from './annotations';
import { decodeDicom, parseDicom, renderWindow, type DicomInfo } from './dicom';

/** A radiograph, photo or document in the patient record (Phase 4). */
export interface PatientImage {
  id: string;
  kind: ImageKind;
  kindLabel: string;
  radiograph: boolean;
  teeth: number[];
  takenOn: string;
  note: string | null;
  fileName: string;
  format: ImageFormat;
  mediaType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  /** EXIF orientation (1–8) of a photo, kept after its metadata was removed. */
  orientation: number;
  metadataRemoved: boolean;
  dicom: {
    modality: string | null;
    transferSyntax: string | null;
    syntaxName: string | null;
    photometric: string | null;
    bitsStored: number | null;
    frames: number | null;
    pixelSpacing: [number, number] | null;
  } | null;
  viewable: boolean;
  /** DICOM only: match, absent (no name in the file) or confirmed (a mismatch the doctor confirmed with a reason). */
  patientCheck: 'match' | 'absent' | 'confirmed' | null;
  mismatchReason: string | null;
  hasThumb: boolean;
  visitId: string | null;
  visitLabel: string | null;
  sha256: string;
  uploadedBy: string;
  uploadedAt: string;
  version: number;
  corrections: number;
  /** Newest saved measurement version (0: none) and how many measurements and notes it holds. */
  annotationVersion: number;
  measurements: number;
  canRemove: boolean;
  /** Active shares with the patient that show this image (as the image or as its "before"), Phase 4d. */
  sharedWithPatient: number;
  /** An X-ray or photo the browser can show: it can be shared with the patient. */
  shareable: boolean;
}

/** A dentist's decision to show an image in the patient portal (Phase 4d); kept after withdrawal. */
export interface ImageShareRecord {
  id: string;
  imageId: string;
  compareImageId: string | null;
  annotationVersion: number | null;
  note: string;
  sharedBy: string;
  sharedAt: string;
  withdrawnAt: string | null;
  withdrawnBy: string | null;
  withdrawnReason: string | null;
  firstViewedAt: string | null;
  /** Shown in the portal now: not withdrawn and both images still in the record. */
  visible: boolean;
}

export interface ShareRequest {
  note: string;
  compareWithId: string | null;
  annotationVersion: number | null;
}

export const SHARE_NOTE_MIN = 10;
export const SHARE_NOTE_MAX = 600;

/** One saved version of the measurements over an image (Phase 4b). */
export interface AnnotationVersion {
  version: number;
  author: string;
  createdAt: string;
  itemCount: number;
  content: AnnotationContent;
}

export interface AnnotationHistory {
  latest: AnnotationVersion | null;
  versions: Omit<AnnotationVersion, 'content'>[];
}

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'pdf' | 'dicom';

export type ImageKind = 'periapical' | 'bitewing' | 'panoramic' | 'cephalometric' | 'occlusal' | 'cbct' | 'intraoral-photo' | 'extraoral-photo' | 'document' | 'other';

export const IMAGE_KINDS: { value: ImageKind; label: string; group: 'xray' | 'photo' | 'document' }[] = [
  { value: 'periapical', label: 'Periapical X-ray', group: 'xray' },
  { value: 'bitewing', label: 'Bitewing X-ray', group: 'xray' },
  { value: 'panoramic', label: 'Panoramic X-ray', group: 'xray' },
  { value: 'cephalometric', label: 'Cephalometric X-ray', group: 'xray' },
  { value: 'occlusal', label: 'Occlusal X-ray', group: 'xray' },
  { value: 'cbct', label: 'CBCT', group: 'xray' },
  { value: 'intraoral-photo', label: 'Intra-oral photo', group: 'photo' },
  { value: 'extraoral-photo', label: 'Face photo', group: 'photo' },
  { value: 'document', label: 'Document', group: 'document' },
  { value: 'other', label: 'Other', group: 'document' },
];
export const kindGroup = (k: ImageKind) => IMAGE_KINDS.find((x) => x.value === k)?.group ?? 'document';

export interface ImageList {
  patient: PatientSummary;
  images: PatientImage[];
  removed: number;
}

export interface ImageDetail {
  image: PatientImage;
  corrections: { id: string; changedAt: string; changedBy: string; changes: string[] }[];
}

export interface ImageUpload {
  file: File;
  kind: ImageKind;
  takenOn: string;
  teeth: number[];
  note?: string;
  visitId?: string;
  thumbnail?: Blob | null;
  mismatchReason?: string;
}

export interface ImageCorrection {
  kind: ImageKind;
  teeth: number[];
  takenOn: string;
  visitId: string | null;
  note: string | null;
  version: number;
}

export const MAX_IMAGE_BYTES = 60 * 1024 * 1024;
export const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf,.dcm,.dicom,image/jpeg,image/png,image/webp,application/pdf,application/dicom';

export const imageFileUrl = (id: string, download = false) => `/api/doctor/images/${id}/file${download ? '?download=1' : ''}`;
export const imageThumbUrl = (id: string) => `/api/doctor/images/${id}/thumb`;

export const imagingApi = {
  list: (patientId: string) => api.get<ImageList>(`/api/doctor/patients/${patientId}/images`),
  detail: (id: string) => api.get<ImageDetail>(`/api/doctor/images/${id}`),
  correct: (id: string, body: ImageCorrection) => api.put<{ version: number; changed: boolean }>(`/api/doctor/images/${id}`, body),
  remove: (id: string, reason: string) => api.post<void>(`/api/doctor/images/${id}/remove`, { reason }),
  upload: (patientId: string, u: ImageUpload, onProgress?: (fraction: number) => void, signal?: AbortSignal) => {
    const form = new FormData();
    form.append('file', u.file, u.file.name);
    form.append('kind', u.kind);
    form.append('takenOn', u.takenOn);
    if (u.teeth.length) form.append('teeth', u.teeth.join(','));
    if (u.note) form.append('note', u.note);
    if (u.visitId) form.append('visitId', u.visitId);
    if (u.mismatchReason) form.append('mismatchReason', u.mismatchReason);
    if (u.thumbnail) form.append('thumbnail', u.thumbnail, 'preview');
    return uploadForm<PatientImage>(`/api/doctor/patients/${patientId}/images`, form, onProgress, signal);
  },
  annotations: (id: string) => api.get<AnnotationHistory>(`/api/doctor/images/${id}/annotations`),
  annotationVersion: (id: string, version: number) => api.get<AnnotationVersion>(`/api/doctor/images/${id}/annotations/${version}`),
  saveAnnotations: (id: string, baseVersion: number, content: AnnotationContent) =>
    api.post<AnnotationVersion>(`/api/doctor/images/${id}/annotations`, { baseVersion, content: toRequest(content) }),
  shares: (patientId: string) => api.get<ImageShareRecord[]>(`/api/doctor/patients/${patientId}/image-shares`),
  share: (imageId: string, body: ShareRequest) => api.post<{ id: string }>(`/api/doctor/images/${imageId}/shares`, body),
  withdrawShare: (shareId: string, reason: string) => api.post<void>(`/api/doctor/image-shares/${shareId}/withdraw`, { reason }),
  download: (id: string, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal) => downloadFile(imageFileUrl(id), 'image', onProgress, signal),
};

/** Recognises a file by its first bytes, like the server (the name is not trusted). */
export async function sniffFormat(file: Blob): Promise<ImageFormat | null> {
  const head = new Uint8Array(await file.slice(0, 132).arrayBuffer());
  const ascii = (from: number, n: number) => String.fromCharCode(...head.subarray(from, from + n));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head[0] === 0x89 && ascii(1, 3) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
  if (ascii(0, 5) === '%PDF-') return 'pdf';
  if (head.length >= 132 && ascii(128, 4) === 'DICM') return 'dicom';
  return null;
}

/** Checks a chosen file before uploading (the server checks it again, fully). */
export function precheckImage(file: File, format: ImageFormat | null): string | null {
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_IMAGE_BYTES) return 'The file is larger than 60 MB.';
  if (!format) return 'Choose a JPEG, PNG, WebP, PDF or DICOM file. (TIFF and other formats: export as PNG or DICOM from the imaging software.)';
  return null;
}

/** Guesses what an image is from its name, its format and (for DICOM) its modality. The doctor confirms it. */
export function guessImageKind(fileName: string, format: ImageFormat | null, modality?: string | null): ImageKind | null {
  const n = fileName.toLowerCase();
  const word = (w: string) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(n);
  if (format === 'pdf') return 'document';
  if (/pano|opg|dpt|orthopan/.test(n)) return 'panoramic';
  if (/bitewing/.test(n) || word('bw')) return 'bitewing';
  if (/periapical/.test(n) || word('pa') || word('iopa')) return 'periapical';
  if (/ceph/.test(n)) return 'cephalometric';
  if (/occlusal/.test(n)) return 'occlusal';
  if (/cbct|cone.?beam/.test(n)) return 'cbct';
  if (format === 'dicom') {
    const m = (modality ?? '').toUpperCase();
    if (m === 'PX') return 'panoramic';
    if (m === 'CT') return 'cbct';
    if (m === 'IO') return 'periapical';
    return null;
  }
  if (/face|smile|portrait|profile|extra/.test(n)) return 'extraoral-photo';
  if (format === 'jpeg' || format === 'png' || format === 'webp') return 'intraoral-photo';
  return null;
}

/** Parses FDI tooth numbers ("16 17, 46") and reports anything that is not one. */
export function parseTeeth(value: string): { teeth: number[]; error: string | null } {
  const parts = value.split(/[\s,;]+/).filter(Boolean);
  const teeth: number[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    const t = /^\d{2}$/.test(p) ? Number(p) : NaN;
    const q = Math.floor(t / 10);
    const pos = t % 10;
    const ok = Number.isInteger(t) && ((q >= 1 && q <= 4 && pos >= 1 && pos <= 8) || (q >= 5 && q <= 8 && pos >= 1 && pos <= 5));
    if (ok) {
      if (!teeth.includes(t)) teeth.push(t);
    } else bad.push(p);
  }
  if (bad.length) return { teeth, error: `Not an FDI tooth number: ${bad.join(', ')}.` };
  if (teeth.length > 32) return { teeth, error: 'Choose at most 32 teeth.' };
  return { teeth: teeth.sort((a, b) => a - b), error: null };
}

/** Teeth as a short readable list grouped by quadrant ("17–15 · 46"). */
export function teethLabel(teeth: readonly number[]) {
  if (!teeth.length) return '';
  const byQ = new Map<number, number[]>();
  for (const t of teeth) byQ.set(Math.floor(t / 10), [...(byQ.get(Math.floor(t / 10)) ?? []), t]);
  return [...byQ.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, list]) => {
      const sorted = [...list].sort((a, b) => a - b);
      const runs: string[] = [];
      let start = sorted[0]!;
      let prev = start;
      for (const t of [...sorted.slice(1), Infinity]) {
        if (t === prev + 1) {
          prev = t;
          continue;
        }
        runs.push(start === prev ? String(start) : prev === start + 1 ? `${start}, ${prev}` : `${start}–${prev}`);
        start = t;
        prev = t;
      }
      return runs.join(', ');
    })
    .join(' · ');
}

/* ---------------- Previews made in the browser ---------------- */

const PREVIEW_SIDE = 320;

function canvasOf(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.82));

/**
 * A small JPEG preview (longest side 320 px) for the library: photos upright (EXIF orientation applied by the
 * browser), DICOM with its own window. Null when the browser cannot make one (the library then shows a symbol).
 */
export async function makePreview(file: File, format: ImageFormat, dicom?: { buffer: ArrayBuffer; info: DicomInfo }): Promise<Blob | null> {
  try {
    if (format === 'pdf') return null;
    let source: CanvasImageSource;
    let w: number;
    let h: number;
    if (format === 'dicom') {
      const buffer = dicom?.buffer ?? (await file.arrayBuffer());
      const img = await decodeDicom(buffer, dicom?.info ?? parseDicom(buffer));
      const full = canvasOf(img.width, img.height);
      const ctx = full.getContext('2d');
      if (!ctx) return null;
      const data = ctx.createImageData(img.width, img.height);
      renderWindow(img, img.window.center, img.window.width, img.invert, data.data);
      ctx.putImageData(data, 0, 0);
      source = full;
      w = img.width;
      h = img.height;
    } else {
      if (typeof createImageBitmap !== 'function') return null;
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      w = bitmap.width;
      h = bitmap.height;
    }
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(w, h));
    const out = canvasOf(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, out.width, out.height);
    if ('close' in source && typeof source.close === 'function') source.close();
    return await toBlob(out);
  } catch {
    return null;
  }
}

export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
