import { formatDate } from '../../data/dates';
import { explanationApi } from '../../data/endpoints';
import { useAsync } from '../../lib/useAsync';
import { Badge, Card } from '../../components/ui/Display';

/** What the dentist wrote for this patient and chose to show. Nothing is drawn when there is none. */
export function PortalExplanations({ patientId }: { patientId: string }) {
  const state = useAsync(() => explanationApi.portal(patientId), [patientId]);
  if (state.status !== 'success' || state.data.length === 0) return null;
  return (
    <Card title="Explained by your dentist">
      <ul className="explain-saved" aria-label="Explanations from your dentist">
        {state.data.map((x) => (
          <li key={x.id}>
            <p className="explain-body" lang={x.language} dir={x.language === 'ar' ? 'rtl' : 'ltr'}>
              {x.text}
            </p>
            <p className="field__hint">
              {x.dentist} · written {formatDate(x.writtenOn)} {x.isNew && <Badge tone="sky">New</Badge>}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
