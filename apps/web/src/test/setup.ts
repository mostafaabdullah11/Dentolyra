import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { resetCatalogCache } from '../data/catalog';

beforeEach(() => {
  // jsdom does not implement scrolling; the router's scroll restoration calls it on every navigation.
  window.scrollTo = () => undefined;
  // Default: the API accepts the role (tests that need other behaviour re-stub fetch).
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ status: 'ready' }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
  );
});

afterEach(() => {
  cleanup();
  resetCatalogCache();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
