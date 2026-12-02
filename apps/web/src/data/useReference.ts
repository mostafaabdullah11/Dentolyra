import { useAsync } from '../lib/useAsync';
import { publicApi } from './endpoints';
import type { Doctor, Service } from './model';

export interface Reference {
  doctors: Doctor[];
  services: Service[];
  doctor: (id: string) => Doctor | undefined;
  service: (id: string) => Service | undefined;
}

let cache: Promise<Reference> | null = null;

/** Public reference data (doctors, services), fetched once per page load and shared by all screens. */
export function loadReference(): Promise<Reference> {
  cache ??= Promise.all([publicApi.doctors(), publicApi.services()])
    .then(([doctors, services]) => ({
      doctors,
      services,
      doctor: (id: string) => doctors.find((d) => d.id === id),
      service: (id: string) => services.find((s) => s.id === id),
    }))
    .catch((err) => {
      cache = null; // allow retry
      throw err;
    });
  return cache;
}

/** Test hook: forget cached reference data. */
export function resetReferenceCache() {
  cache = null;
}

export function useReference() {
  return useAsync(loadReference, []);
}
