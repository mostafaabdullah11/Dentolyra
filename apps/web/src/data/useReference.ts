import { useMemo } from 'react';
import { useAsync } from '../lib/useAsync';
import { clinic } from './clinic';
import type { Doctor, Patient, Service } from './types';

export interface Reference {
  doctors: Doctor[];
  services: Service[];
  doctor: (id: string) => Doctor | undefined;
  service: (id: string) => Service | undefined;
}

/** Public reference data (doctors, services) used across all roles. */
export function useReference() {
  const state = useAsync(async () => {
    const [doctors, services] = await Promise.all([clinic.listDoctors(), clinic.listServices()]);
    const ref: Reference = {
      doctors,
      services,
      doctor: (id) => doctors.find((d) => d.id === id),
      service: (id) => services.find((s) => s.id === id),
    };
    return ref;
  }, []);
  return state;
}

/** Staff-only patient directory lookup (Doctor/Reception). */
export function usePatientIndex(query = '') {
  const state = useAsync(() => clinic.listPatients(query), [query]);
  const byId = useMemo(() => {
    const map = new Map<string, Patient>();
    state.data?.forEach((p) => map.set(p.id, p));
    return map;
  }, [state.data]);
  return { ...state, byId };
}
