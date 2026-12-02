import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { clinicalApi } from '../../data/endpoints';
import type { Appointment } from '../../data/model';
import { errorMessage } from '../../lib/api';
import { Button, buttonClass } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { useToast } from '../../components/ui/Toast';

/** One consistent primary action per appointment row, matched to its status. One click opens the visit. */
export function DoctorAppointmentAction({ appointment: a, size = 'sm', block = false }: { appointment: Appointment; size?: 'sm' | 'md'; block?: boolean }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  if (a.visitId && (a.visitStatus === 'Draft' || a.status === 'WithDoctor')) {
    return (
      <Link className={buttonClass('primary', size, block)} to={`/doctor/visits/${a.visitId}`}>
        Continue visit <Icon name="arrow" size={16} />
      </Link>
    );
  }
  if (a.status === 'WithDoctor') {
    return (
      <Button
        size={size}
        block={block}
        loading={busy}
        loadingLabel="Opening"
        iconAfter={<Icon name="arrow" size={16} />}
        onClick={async () => {
          setBusy(true);
          try {
            const { visitId } = await clinicalApi.openVisit(a.id);
            navigate(`/doctor/visits/${visitId}`);
          } catch (err) {
            toast(errorMessage(err), 'error');
            setBusy(false);
          }
        }}
      >
        Start visit
      </Button>
    );
  }
  if (a.visitId && a.visitStatus === 'Signed') {
    return (
      <Link className={buttonClass('secondary', size, block)} to={`/doctor/visits/${a.visitId}`}>
        View visit
      </Link>
    );
  }
  if (!a.patientId) return <span className="muted">—</span>;
  return (
    <Link className={buttonClass('secondary', size, block)} to={`/doctor/patients/${a.patientId}`}>
      View record
    </Link>
  );
}
