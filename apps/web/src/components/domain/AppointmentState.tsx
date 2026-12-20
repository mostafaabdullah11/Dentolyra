import { clinicNow } from '../../data/clinicClock';
import type { Appointment } from '../../data/model';
import { minutesLate, waitLine } from '../../features/reception/queue';
import { Badge } from '../ui/Display';
import { StatusBadge } from './StatusBadge';

/** Status plus one line about waiting or lateness. `all` is the day's list, used for the place in line. */
export function AppointmentState({ a, all }: { a: Appointment; all: Appointment[] }) {
  const now = clinicNow();
  const line = waitLine(a, all, now);
  const attention = a.status === 'Confirmed' && (minutesLate(a, now) > 0 || a.arrivalReportedAt !== null);
  return (
    <span className="appt-state">
      {a.status === 'WithDoctor' && a.visitStatus === 'Draft' ? <Badge tone="warning">In visit</Badge> : <StatusBadge status={a.status} />}
      {line && <span className={attention ? 'appt-state__line appt-state__line--attention' : 'appt-state__line'}>{line}</span>}
    </span>
  );
}
