import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { planApi, type PlanListItem } from '../../data/endpoints';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Display';
import { TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { PLAN_STATUS, PlanProgress } from './PlanPage';

/** The patient's treatment plans on the record page: status, progress and a quick way to start a new one. */
export function PatientPlans({ patientId }: { patientId: string }) {
  const state = useAsync(() => planApi.list(patientId), [patientId]);
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function create() {
    if (title.trim().length < 3) return setError('Give the plan a title of 3–100 characters, for example “Lower left molar”.');
    setBusy(true);
    try {
      const plan = await planApi.create(patientId, title.trim());
      navigate(`/doctor/plans/${plan.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="plan-new">
        <TextField label="New treatment plan" placeholder="Plan title, e.g. Lower left molar" maxLength={100} value={title} error={error} onChange={(e) => setTitle(e.target.value)} />
        <Button icon={<Icon name="plus" size={18} />} loading={busy} onClick={() => void create()}>
          Create plan
        </Button>
      </div>
      <Async state={state} loadingLabel="Loading treatment plans" rows={2}>
        {(plans: PlanListItem[]) =>
          plans.length ? (
            <ul className="list list--boxed" aria-label="Treatment plans">
              {plans.map((p) => (
                <li key={p.id} className="list__item">
                  <div className="stack" style={{ gap: 'var(--sp-1)', flex: 1 }}>
                    <Link to={`/doctor/plans/${p.id}`} className="list__title">
                      {p.title}
                    </Link>
                    <span className="list__meta">
                      {p.acceptedOption ? `Accepted: ${p.acceptedOption}` : p.options === 1 ? '1 option' : `${p.options} options`} · {p.createdBy ?? '—'}
                    </span>
                    {p.progress && (p.status === 'Accepted' || p.status === 'ConsentWithdrawn') && <PlanProgress done={p.progress.done} total={p.progress.total} />}
                  </div>
                  <Badge tone={PLAN_STATUS[p.status].tone}>{PLAN_STATUS[p.status].label}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact bare icon="clipboard" title="No treatment plans yet" body="Create one to compare options with the patient and record their consent." />
          )
        }
      </Async>
    </div>
  );
}
