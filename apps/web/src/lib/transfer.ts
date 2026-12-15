import { ApiError, type ProblemBody } from './api';

const OFFLINE = 'The clinic server could not be reached. Check your connection and try again.';

/**
 * Uploads a form with progress (fetch cannot report upload progress). Same rules as every other call: CSRF header,
 * same-origin cookies, a clear error for network failures, the server's message otherwise (the problem body is kept
 * on the error, so callers can act on structured conflicts).
 */
export function uploadForm<T>(url: string, form: FormData, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Upload cancelled', 'AbortError'));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('X-Requested-With', 'DentalClinic');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, OFFLINE));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    xhr.onload = () => {
      let body: unknown;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        body = { detail: xhr.responseText };
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as T);
      const problem = body as ProblemBody | undefined;
      const message =
        problem?.detail ??
        (problem?.errors ? Object.values(problem.errors)[0]?.[0] : undefined) ??
        problem?.title ??
        (xhr.status === 413 ? 'The file is too large to upload.' : xhr.status === 403 ? 'You do not have access to this.' : `Upload failed (${xhr.status})`);
      reject(new ApiError(xhr.status, message, problem));
    };
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

/**
 * Downloads a file with progress (the server sends its exact length) and checks it arrived whole. Nothing is cached:
 * clinical files are served no-store.
 */
export async function downloadFile(
  url: string,
  what: string,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'DentalClinic' }, signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, OFFLINE);
  }
  if (!res.ok) {
    let detail: string | undefined;
    try {
      detail = ((await res.json()) as ProblemBody).detail;
    } catch {
      detail = undefined;
    }
    throw new ApiError(
      res.status,
      res.status === 404 ? `This ${what} is no longer in the record.` : res.status === 403 ? `You do not have access to this ${what}.` : (detail ?? `The ${what} could not be downloaded (${res.status}).`),
    );
  }
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onProgress?.(buf.byteLength, buf.byteLength);
    return buf;
  }
  const out = new Uint8Array(total);
  const reader = res.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.length > total) throw new ApiError(0, `The ${what} download was longer than expected. Try again.`);
    out.set(value, loaded);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  if (loaded !== total) throw new ApiError(0, `The ${what} download was cut short. Try again.`);
  return out.buffer;
}
