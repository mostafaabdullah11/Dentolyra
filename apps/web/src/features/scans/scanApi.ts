import type { PatientSummary } from '../../data/model';
import { api } from '../../lib/api';
import { downloadFile, uploadForm } from '../../lib/transfer';

/** A 3D scan in the patient record (Phase 3e). Sizes are in file units: millimetres for dental scanners. */
export interface PatientScan {
  id: string;
  kind: ScanKind;
  kindLabel: string;
  capturedOn: string;
  note: string | null;
  fileName: string;
  format: 'stl' | 'ply' | 'obj';
  encoding: 'binary' | 'ascii';
  sizeBytes: number;
  triangles: number;
  vertices: number;
  hasColor: boolean;
  size: [number, number, number];
  visitId: string | null;
  sha256: string;
  uploadedBy: string;
  uploadedAt: string;
  canRemove: boolean;
}

export type ScanKind = 'upper' | 'lower' | 'bite' | 'both' | 'other';

export const SCAN_KINDS: { value: ScanKind; label: string }[] = [
  { value: 'upper', label: 'Upper jaw' },
  { value: 'lower', label: 'Lower jaw' },
  { value: 'bite', label: 'Bite' },
  { value: 'both', label: 'Both jaws' },
  { value: 'other', label: 'Other' },
];

export const SCAN_EXTENSIONS = ['.stl', '.ply', '.obj'];
export const MAX_SCAN_BYTES = 100 * 1024 * 1024;

export interface ScanUpload {
  file: File;
  kind: ScanKind;
  capturedOn: string;
  note?: string;
  visitId?: string;
}

export interface ScanList {
  patient: PatientSummary;
  scans: PatientScan[];
  /** Scans removed from the record (kept, with the reason, for the audit trail). */
  removed: number;
}

export const scanFileUrl = (id: string, download = false) => `/api/doctor/scans/${id}/file${download ? '?download=1' : ''}`;

export const scanApi = {
  list: (patientId: string) => api.get<ScanList>(`/api/doctor/patients/${patientId}/scans`),
  remove: (id: string, reason: string) => api.post<void>(`/api/doctor/scans/${id}/remove`, { reason }),

  /**
   * Uploads with progress (fetch cannot report upload progress). Same rules as every other call: CSRF header,
   * same-origin cookies, a clear error for network failures, the server's validation message otherwise.
   */
  upload: (patientId: string, u: ScanUpload, onProgress?: (fraction: number) => void, signal?: AbortSignal) => {
    const form = new FormData();
    form.append('file', u.file, u.file.name);
    form.append('kind', u.kind);
    form.append('capturedOn', u.capturedOn);
    if (u.note) form.append('note', u.note);
    if (u.visitId) form.append('visitId', u.visitId);
    return uploadForm<PatientScan>(`/api/doctor/patients/${patientId}/scans`, form, onProgress, signal);
  },
};

/** Checks a chosen file before uploading (the server checks it again, fully). */
export function precheckScanFile(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!SCAN_EXTENSIONS.some((e) => name.endsWith(e))) return 'Choose an STL, PLY or OBJ file.';
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_SCAN_BYTES) return 'The file is larger than 100 MB.';
  return null;
}

export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const formatSize = (s: readonly number[]) => s.map((v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1))).join(' × ') + ' mm';

/**
 * Downloads a scan file with progress (the server sends its exact length). The bytes go straight to the viewer's
 * worker; nothing is cached (the server marks the file no-store).
 */
export function downloadScan(id: string, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  return downloadFile(scanFileUrl(id), 'scan', onProgress, signal);
}

/** Guesses what a file shows from its name ("…upper…", "maxilla", "lower", "mandible", "bite"). */
export function guessKind(fileName: string): ScanKind | null {
  const n = fileName.toLowerCase();
  const word = (w: string) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(n);
  if (/upper|maxill|oberkiefer/.test(n) || word('up') || word('ok')) return 'upper';
  if (/lower|mandib|unterkiefer/.test(n) || word('low') || word('uk')) return 'lower';
  if (/bite|occlus|buccal/.test(n)) return 'bite';
  return null;
}
