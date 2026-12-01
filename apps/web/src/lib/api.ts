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

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** Registered by AuthProvider: a 401 on an authenticated call ends the session gracefully. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorized = handler;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Don't trigger the global sign-out on 401 (sign-in endpoints). */
  quiet401?: boolean;
}

export async function apiRequest<T>(path: string, { method = 'GET', body, signal, quiet401 }: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-Requested-With'] = 'DentalClinic';

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? (method === 'GET' ? undefined : '{}') : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'The clinic server could not be reached. Check your connection and try again.');
  }

  const text = await res.text();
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
    const problem = data as ProblemBody | undefined;
    const message =
      problem?.detail ??
      (problem?.errors ? Object.values(problem.errors)[0]?.[0] : undefined) ??
      problem?.title ??
      (res.status === 403 ? 'You do not have access to this.' : `Request failed (${res.status})`);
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
