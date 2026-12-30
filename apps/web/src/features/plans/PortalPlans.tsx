import { formatDate } from '../../data/dates';
import type { PortalPlan } from '../../data/endpoints';
import { Badge, Card, type Tone } from '../../components/ui/Display';
import { PlanProgress } from './PlanPage';

const STATUS: Record<PortalPlan['status'], { label: string; tone: Tone }> = {
  Presented: { label: 'To decide', tone: 'warning' },
  Accepted: { label: 'In progress', tone: 'success' },
  ConsentWithdrawn: { label: 'Stopped at your request', tone: 'neutral' },
};
/** An accepted plan with nothing left to do. */
const FINISHED = { label: 'Completed', tone: 'success' as Tone };

function subtitle(p: PortalPlan) {
  const on = (d: string | null) => (d ? ` on ${formatDate(d)}` : '');
  if (p.status === 'Accepted') return `You accepted this plan${on(p.decidedOn)}.`;
  if (p.status === 'ConsentWithdrawn') return 'You withdrew your consent. The remaining treatment will not be carried out unless you agree to a new plan.';
  return `Presented${on(p.presentedOn)}. Your dentist will go through the options with you.`;
}

/** The patient's own view of their presented, accepted or stopped treatment plans, with progress. Read-only. */
export function PortalPlans({ plans }: { plans: PortalPlan[] }) {
  if (!plans.length) return null;
  return (
    <>
      {plans.map((p) => {
        const items = p.options.flatMap((o) => o.items);
        const done = items.filter((i) => i.done).length;
        const status = p.status === 'Accepted' && items.length > 0 && done === items.length ? FINISHED : STATUS[p.status];
        return (
          <Card key={p.id} title={p.title} subtitle={subtitle(p)} actions={<Badge tone={status.tone}>{status.label}</Badge>}>
            <div className="stack" aria-label={`Treatment plan: ${p.title}`} role="group">
              {p.notes && <p>{p.notes}</p>}
              {p.status !== 'Presented' && <PlanProgress done={done} total={items.length} />}
              {p.options.map((o) => (
                <section key={o.id} className="stack stack--sm" aria-label={o.title}>
                  {p.options.length > 1 && (
                    <h3 className="row">
                      {o.title} {o.recommended && <Badge tone="accent">Recommended</Badge>}
                    </h3>
                  )}
                  {o.benefits && <p className="muted">Benefits: {o.benefits}</p>}
                  {o.considerations && <p className="muted">Things to consider: {o.considerations}</p>}
                  <ul className="list list--boxed">
                    {o.items.map((i) => (
                      <li key={i.id} className="list__item">
                        <div>
                          <div className="list__title">
                            {i.procedure}
                            {i.tooth ? ` · tooth ${i.tooth}` : ''}
                          </div>
                          <div className="list__meta">
                            {i.phase} · about {i.estimatedVisits === 1 ? '1 visit' : `${i.estimatedVisits} visits`}
                          </div>
                        </div>
                        {i.done ? (
                          <Badge tone="success">Done{i.completedOn ? ` ${formatDate(i.completedOn)}` : ''}</Badge>
                        ) : p.status === 'Accepted' ? (
                          <Badge tone="neutral">Coming up</Badge>
                        ) : p.status === 'ConsentWithdrawn' ? (
                          <Badge tone="neutral">Not carried out</Badge>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </Card>
        );
      })}
    </>
  );
}
