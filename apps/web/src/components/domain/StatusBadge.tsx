import type { AppointmentStatus } from '../../data/model';
import { Badge, type Tone } from '../ui/Display';

/** Same wording everywhere. Status = label + colour + dot, never colour alone. */
export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  Confirmed: 'Confirmed',
  CheckedIn: 'Checked in',
  WithDoctor: 'With doctor',
  Completed: 'Completed',
  Cancelled: 'Cancelled',
  NoShow: 'No-show',
};

const TONE: Record<AppointmentStatus, Tone> = {
  Confirmed: 'info',
  CheckedIn: 'accent',
  WithDoctor: 'sky',
  Completed: 'success',
  Cancelled: 'danger',
  NoShow: 'warning',
};

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  return <Badge tone={TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}
