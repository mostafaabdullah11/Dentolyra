import { catalogApi, type Catalog, type CatalogTerm } from './endpoints';

let cache: Promise<Catalog> | null = null;

/** Active clinical terminology, fetched once per page load and shared by every screen (refresh after edits). */
export function loadCatalog(): Promise<Catalog> {
  cache ??= catalogApi.active().catch((err) => {
    cache = null; // allow retry
    throw err;
  });
  return cache;
}

/** Forget the cached terminology (after the clinical lead edits it, and between tests). */
export function resetCatalogCache() {
  cache = null;
}

/** Labels of a terminology list, keeping any values already in a record that are no longer active. */
export function labels(terms: CatalogTerm[] | undefined, keep: readonly string[] = []): string[] {
  return [...new Set([...(terms ?? []).map((t) => t.label), ...keep])];
}
