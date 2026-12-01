import type { AppointmentStatus } from '../../data/types';
import { Badge, type Tone } from '../ui/Display';

/** Same wording everywhere. Status = label + colour + dot, never colour alone. */
export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  with_doctor: 'With doctor',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

const TONE: Record<AppointmentStatus, Tone> = {
  scheduled: 'neutral',
  confirmed: 'info',
  checked_in: 'teal',
  with_doctor: 'sky',
  completed: 'success',
  cancelled: 'danger',
  no_show: 'warning',
};

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  return <Badge tone={TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}
