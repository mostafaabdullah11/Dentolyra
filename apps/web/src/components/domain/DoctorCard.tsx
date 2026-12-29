import type { ReactNode } from 'react';
import type { Doctor } from '../../data/model';
import { initials, usePortrait } from '../ui/Avatar';

export function DoctorCard({ doctor, action }: { doctor: Doctor; action?: ReactNode }) {
  const portrait = usePortrait(doctor.name, 'large');
  return (
    <article className="doctor-card">
      {portrait ? (
        <img className="doctor-card__photo" src={portrait} alt="" width={560} height={560} loading="lazy" decoding="async" />
      ) : (
        <span className="doctor-card__photo" aria-hidden="true">
          {initials(doctor.name)}
        </span>
      )}
      <div className="doctor-card__body">
        <h3 className="doctor-card__name">{doctor.name}</h3>
        <p className="doctor-card__specialty">{doctor.specialty}</p>
        <p className="doctor-card__bio">{doctor.bio}</p>
      </div>
      {action}
    </article>
  );
}
