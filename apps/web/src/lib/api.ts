import { plain } from '../i18n/language';
import { known } from '../i18n/text';

/**
 * Fetch wrapper for the Dental Clinic API (proxied at /api in development).
 * Sessions are HttpOnly cookies (never readable by JavaScript). State-changing requests carry
 * the X-Requested-With header the server requires for CSRF protection.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly body: ProblemBody | undefined;

  constructor(status: number, message: string, body?: ProblemBody) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }

  get isUnauthorized() {
    return this.status === 401;
  }
  get isForbidden() {
    return this.status === 403;
  }
  get isConflict() {
    return this.status === 409;
  }
  /** Network failure or server unavailable — worth a retry. */
  get isUnavailable() {
    return this.status === 0 || this.status >= 500;
  }
  /** First validation message for a field (camelCase name), if any. */
  field(name: string): string | undefined {
    const errors = this.body?.errors;
    if (!errors) return undefined;
    const key = Object.keys(errors).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? errors[key]?.[0] : undefined;
  }
}

export interface ProblemBody {
  title?: string;
  detail?: string;
  errors?: Record<string, string[]>;
  [key: string]: unknown;
}

/** The server writes its messages in English; the reader sees them in their own language. */
function inReadersLanguage(p: ProblemBody | undefined): ProblemBody | undefined {
  if (!p) return p;
  const errors = p.errors && Object.fromEntries(Object.entries(p.errors).map(([k, v]) => [k, Array.isArray(v) ? v.map(known) : v]));
  return { ...p, title: known(p.title), detail: known(p.detail), ...(errors && { errors }) };
}

/** Titles the web server writes by itself when the clinic has nothing to add; a person needs a sentence instead. */
const BARE_TITLE = /^(?:Bad Request|Forbidden|Not Found)$/;
const PLAIN_WORDS: Record<number, string | undefined> = {
  403: 'You do not have access to this.',
  404: 'This was not found. It may have been removed, or it is not yours to open.',
};

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** Registered by AuthProvider: a 401 on an authenticated call ends the session gracefully. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorized = handler;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Sends this file as the request body instead of JSON (its type becomes the content type). */
  file?: Blob;
  signal?: AbortSignal;
  /** Don't trigger the global sign-out on 401 (sign-in endpoints). */
  quiet401?: boolean;
  /** Give up after this many ms (default: 30 s for reads, 60 s for writes; 0 = no client limit, e.g. AI generation). */
  timeoutMs?: number;
}

export const READ_TIMEOUT_MS = 30_000;
export const WRITE_TIMEOUT_MS = 60_000;

/** Text copied from an Arabic page can carry the invisible marks that keep a number or date together: they are never stored. */
const withoutIsolates = (_key: string, value: unknown) => (typeof value === 'string' ? plain(value) : value);

export async function apiRequest<T>(path: string, { method = 'GET', body, file, signal, quiet401, timeoutMs }: RequestOptions = {}): Promise<T> {
  // A request must never hang forever: a stalled connection becomes a clear, retryable error.
  const limit = timeoutMs ?? (method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  const timer = limit > 0 ? AbortSignal.timeout(limit) : undefined;
  const combined = signal && timer ? AbortSignal.any([signal, timer]) : (signal ?? timer);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (file) headers['Content-Type'] = file.type;
  else if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-Requested-With'] = 'DentalClinic';

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: file ? file : body === undefined ? (method === 'GET' ? undefined : '{}') : JSON.stringify(body, withoutIsolates),
      signal: combined,
    });
  } catch (err) {
    if (timer?.aborted && !signal?.aborted)
      throw new ApiError(0, 'The clinic server took too long to respond. Check your connection and try again.');
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'The clinic server could not be reached. Check your connection and try again.');
  }

  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    if (timer?.aborted && !signal?.aborted) throw new ApiError(0, 'The clinic server took too long to respond. Check your connection and try again.');
    throw err;
  }
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text };
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !quiet401) onUnauthorized?.();
    const problem = inReadersLanguage(data as ProblemBody | undefined);
    const message =
      problem?.detail ??
      (problem?.errors ? Object.values(problem.errors)[0]?.[0] : undefined) ??
      (problem?.title && !BARE_TITLE.test(problem.title) ? problem.title : undefined) ??
      PLAIN_WORDS[res.status] ??
      `Request failed (${res.status})`;
    throw new ApiError(res.status, message, problem);
  }
  return data as T;
}

export const api = {
  get: <T,>(path: string, signal?: AbortSignal) => apiRequest<T>(path, { signal }),
  post: <T,>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) => apiRequest<T>(path, { ...opts, method: 'POST', body }),
  put: <T,>(path: string, body: unknown) => apiRequest<T>(path, { method: 'PUT', body }),
  del: <T,>(path: string) => apiRequest<T>(path, { method: 'DELETE' }),
};

/** Human message for any thrown error. */
export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.') {
  return err instanceof ApiError ? err.message : fallback;
}
