import type { ReactNode } from 'react';
import type { Doctor } from '../../data/types';
import { initials } from '../ui/Display';

export function DoctorCard({ doctor, action }: { doctor: Doctor; action?: ReactNode }) {
  return (
    <article className="doctor-card">
      <span className="doctor-card__photo" aria-hidden="true">
        {initials(doctor.name)}
      </span>
      <div className="doctor-card__body">
        <h3 className="doctor-card__name">{doctor.name}</h3>
        <p className="doctor-card__specialty">{doctor.specialty}</p>
        <p className="doctor-card__bio">{doctor.bio}</p>
      </div>
      {action}
    </article>
  );
}
