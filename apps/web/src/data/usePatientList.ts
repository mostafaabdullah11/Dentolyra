import { useAsync } from '../lib/useAsync';
import type { PatientSummary } from './model';

type Search = (text: string) => Promise<{ patient: PatientSummary }[]>;

/**
 * Patients to choose from: the first fifty that match what was typed, and always the one already chosen. A clinic has
 * more patients than one list holds, and a form must never hide which patient it is about.
 */
export function usePatientList(search: Search, typed: string, chosenId: string) {
  const found = useAsync(async () => (await search(typed)).map((r) => r.patient), [typed]);
  // The search also finds one patient by id, within the same rights.
  const byId = useAsync(async () => (chosenId ? (await search(chosenId)).map((r) => r.patient) : []), [chosenId]);
  const list = found.data ?? [];
  const chosen = [...list, ...(byId.data ?? [])].find((p) => p.id === chosenId);
  return {
    chosen,
    patients: chosen && !list.includes(chosen) ? [chosen, ...list] : list,
    loading: found.status === 'loading' || (!!chosenId && !chosen && byId.status === 'loading'),
  };
}
