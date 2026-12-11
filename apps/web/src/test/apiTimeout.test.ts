import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest } from '../lib/api';

afterEach(() => vi.unstubAllGlobals());

/** A fetch that never answers unless aborted (a stalled proxy or server). */
function stalledFetch() {
  return vi.fn((_input: string, init: RequestInit = {}) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }),
  );
}

describe('API client time limits', () => {
  it('a stalled request becomes a clear, retryable error instead of loading forever', async () => {
    vi.stubGlobal('fetch', stalledFetch());
    const err = await apiRequest('/api/visits/v1', { timeoutMs: 50 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(0);
    expect((err as ApiError).message).toMatch(/took too long to respond/);
  });

  it('a caller cancelling the request is not reported as a timeout', async () => {
    vi.stubGlobal('fetch', stalledFetch());
    const controller = new AbortController();
    const pending = apiRequest('/api/visits/v1', { signal: controller.signal, timeoutMs: 10_000 }).catch((e: unknown) => e);
    controller.abort();
    const err = await pending;
    expect(err).not.toBeInstanceOf(ApiError);
    expect((err as Error).name).toBe('AbortError');
  });

  it('timeoutMs 0 sets no client limit (long AI generation)', async () => {
    const fetchMock = vi.fn(async (_input: string, _init: RequestInit = {}) => new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiRequest('/api/visits/v1/assistant/generate', { method: 'POST', timeoutMs: 0 })).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0]![1]!.signal).toBeUndefined();
  });
});
