import { formatDate } from '../../data/dates';
import type { PortalPlan } from '../../data/endpoints';
import { Badge, Card } from '../../components/ui/Display';
import { PlanProgress } from './PlanPage';

/** The patient's own view of their presented or accepted treatment plans, with progress. Read-only. */
export function PortalPlans({ plans }: { plans: PortalPlan[] }) {
  if (!plans.length) return null;
  return (
    <>
      {plans.map((p) => {
        const items = p.options.flatMap((o) => o.items);
        return (
          <Card
            key={p.id}
            title={p.title}
            subtitle={p.status === 'Accepted' ? `You accepted this plan${p.decidedOn ? ` on ${formatDate(p.decidedOn)}` : ''}.` : `Presented${p.presentedOn ? ` on ${formatDate(p.presentedOn)}` : ''}. Your dentist will go through the options with you.`}
            actions={<Badge tone={p.status === 'Accepted' ? 'success' : 'warning'}>{p.status === 'Accepted' ? 'In progress' : 'To decide'}</Badge>}
          >
            <div className="stack" aria-label={`Treatment plan: ${p.title}`} role="group">
              {p.notes && <p>{p.notes}</p>}
              {p.status === 'Accepted' && <PlanProgress done={items.filter((i) => i.done).length} total={items.length} />}
              {p.options.map((o) => (
                <section key={o.id} className="stack stack--sm" aria-label={o.title}>
                  {p.options.length > 1 && (
                    <h3 className="row">
                      {o.title} {o.recommended && <Badge tone="teal">Recommended</Badge>}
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
                        {i.done ? <Badge tone="success">Done{i.completedOn ? ` ${formatDate(i.completedOn)}` : ''}</Badge> : p.status === 'Accepted' ? <Badge tone="neutral">Coming up</Badge> : null}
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
