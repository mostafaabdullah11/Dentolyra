import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { resetCatalogCache } from '../data/catalog';
import { resetSpecialtyForms } from '../features/specialty/forms';

// The first visit to a page also loads its code: on a busy computer that takes longer than the usual second.
configure({ asyncUtilTimeout: 4000 });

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
  resetSpecialtyForms();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
