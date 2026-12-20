import { specialtyApi } from '../../data/endpoints';
import type { SpecialtyDef } from './specialtyModel';

let cache: Promise<SpecialtyDef[]> | null = null;

/** The specialty forms, fetched once per page load. They change only when the server is updated. */
export function loadSpecialtyForms(): Promise<SpecialtyDef[]> {
  cache ??= specialtyApi.forms().then(
    (forms) => (Array.isArray(forms) ? forms : []),
    (err: unknown) => {
      cache = null; // allow retry
      throw err;
    },
  );
  return cache;
}

/** Forget the forms (between tests). */
export function resetSpecialtyForms() {
  cache = null;
}
