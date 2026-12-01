import { Link } from 'react-router';
import type { Appointment } from '../../data/types';
import { buttonClass } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';

/** One consistent primary action per appointment row, matched to its status. */
export function DoctorAppointmentAction({ appointment, size = 'sm' }: { appointment: Appointment; size?: 'sm' | 'md' }) {
  if (appointment.status === 'checked_in' || appointment.status === 'with_doctor') {
    return (
      <Link className={buttonClass('primary', size)} to={`/doctor/visits/${appointment.id}`}>
        {appointment.status === 'checked_in' ? 'Start visit' : 'Continue visit'} <Icon name="arrow" size={16} />
      </Link>
    );
  }
  return (
    <Link className={buttonClass('secondary', size)} to={`/doctor/patients/${appointment.patientId}`}>
      View record
    </Link>
  );
}
