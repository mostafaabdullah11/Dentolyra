import { useRef, useState } from 'react';
import { speechApi, type ChartCommandResult, type SpeechLine } from '../../data/endpoints';
import { errorMessage } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Alert, Badge } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextareaField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { useToast } from '../../components/ui/Toast';
import { known, t } from '../../i18n/text';
import { conditionDef, describe, type ActiveCondition, type ChartStatus, type DraftChartEntry } from '../chart/chartModel';
import { VoiceRecorder } from './VoiceRecorder';

type Proposal = ChartCommandResult['commands'][number] & { key: number; chosen: boolean };
const STATUS: Record<ChartStatus, string> = { existing: 'Existing', planned: 'Planned', completed: 'Done today' };

/** Something the chart already says that the dentist should know before confirming. */
function notice(p: Proposal, chart: Map<number, ActiveCondition[]>): string | undefined {
  const now = chart.get(p.tooth) ?? [];
  if (now.some((a) => a.condition === p.condition && a.surfaces === p.surfaces && a.status === p.status && (a.material ?? null) === p.material)) return 'Already on the chart';
  const gone = now.find((a) => a.condition === 'missing' || (a.condition === 'extraction' && a.status === 'completed'));
  if (gone && !['missing', 'implant', 'pontic'].includes(p.condition)) return `Tooth ${p.tooth} is charted as ${gone.condition === 'missing' ? 'missing' : 'extracted'}`;
  return undefined;
}

/**
 * Dentist-only charting by voice: speak → read the text → see exactly what would be charted → confirm. Only chart
 * entries are added, through the visit's normal draft; diagnoses, allergies and the treatment plan are never touched.
 */
export function VoiceCharting({ visitId, chart, onAdd, onClose }: { visitId: string; chart: Map<number, ActiveCondition[]>; onAdd: (entries: DraftChartEntry[]) => void; onClose: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [unsure, setUnsure] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>();
  const [rejected, setRejected] = useState<ChartCommandResult['notUnderstood']>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // A delayed result must never replace the clinician's corrected text or a newer preview.
  const request = useRef(0);
  async function read(said: string) {
    const current = ++request.current;
    setProposals(undefined);
    setRejected([]);
    setBusy(true);
    setError(undefined);
    try {
      const r = await speechApi.chartCommands(visitId, said);
      if (current !== request.current) return;
      setProposals(r.commands.map((c, i) => ({ ...c, key: i, chosen: true })));
      setRejected(r.notUnderstood);
    } catch (err) {
      if (current === request.current) setError(errorMessage(err));
    } finally {
      if (current === request.current) setBusy(false);
    }
  }
  function heard(lines: SpeechLine[]) {
    const said = lines.map((l) => l.text).join('\n');
    setText(said);
    setUnsure(lines.some((l) => l.unsure));
    void read(said);
  }
  const edit = (key: number, change: Partial<Proposal>) => setProposals((all) => all?.map((p) => (p.key === key ? { ...p, ...change } : p)));
  const chosen = proposals?.filter((p) => p.chosen) ?? [];

  const seen = new Set<number>();
  const repeated = new Set<number>();
  for (const { tooth } of chosen) {
    if (seen.has(tooth)) repeated.add(tooth);
    seen.add(tooth);
  }

  function confirm() {
    onAdd(chosen.map((p) => ({ tooth: p.tooth, condition: p.condition, surfaces: p.surfaces, status: p.status, material: p.material, detail: null, finding: describe(p.tooth, p.condition, p.surfaces, p.status, p.material), note: '' })));
    toast(`${chosen.length} chart ${chosen.length === 1 ? 'entry' : 'entries'} added. Check the chart before signing.`);
    setProposals(undefined);
    setRejected([]);
    setText('');
    setUnsure(false);
  }

  return (
    <section className="subcard stack stack--sm voice-chart" aria-label="Voice charting">
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <h3>Voice charting</h3>
        <Button variant="link" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <p className="field__hint">
        For you alone, not the patient. Say the FDI tooth number, the surfaces and the condition: “Tooth 36, occlusal caries. Tooth 46, crown, planned.” or <span dir="rtl">«سن ستة وثلاثين، تسوس إطباقي»</span>.
      </p>
      <VoiceRecorder visitId={visitId} purpose="chart" onLines={heard} />
      <TextareaField
        label="Charting commands"
        hint="Spoken text appears here. You can correct it or type commands."
        rows={3}
        maxLength={2000}
        dir="auto"
        value={text}
        onChange={(e) => {
          request.current++;
          setBusy(false);
          setError(undefined);
          setText(e.target.value);
          setProposals(undefined); // the preview always belongs to the text shown
          setRejected([]);
          setUnsure(false);
        }}
      />
      {!proposals && (
        <div>
          <Button variant="secondary" loading={busy} loadingLabel="Reading…" disabled={!text.trim()} onClick={() => void read(text)}>
            Preview chart entries
          </Button>
        </div>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {proposals && (
        <div role="region" aria-label="Proposed chart entries" className="stack stack--sm">
          {unsure && <Alert tone="warning">Parts of the audio were unclear. Check every tooth number.</Alert>}
          {repeated.size > 0 && (
            <Alert tone="warning">{t('Multiple entries for the same tooth. Verify the FDI numbers before confirming: {0}.', [...repeated].join(', '))}</Alert>
          )}
          {proposals.length > 0 ? (
            <ul className="list list--boxed">
              {proposals.map((p) => {
                const statuses = conditionDef(p.condition)?.statuses ?? [];
                const note = notice(p, chart);
                return (
                  <li key={p.key} className="list__item voice-chart__item">
                    <CheckboxField label={<strong>{`Tooth ${p.tooth} · ${describe(p.tooth, p.condition, p.surfaces, p.status, p.material)}`}</strong>} checked={p.chosen} onChange={(v) => edit(p.key, { chosen: v })} />
                    {statuses.length > 1 && (
                      <SelectField label={`Status of tooth ${p.tooth} ${conditionDef(p.condition)!.label.toLowerCase()}${p.statusAssumed ? ' (not said)' : ''}`} value={p.status} onChange={(e) => edit(p.key, { status: e.target.value as ChartStatus, statusAssumed: false })} options={statuses.map((s) => ({ value: s, label: STATUS[s] }))} />
                    )}
                    {note && <Badge tone="warning">{note}</Badge>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No charting command was recognised.</p>
          )}
          {rejected.length > 0 && (
            <div className="voice-chart__rejected">
              <strong>Not charted</strong>
              <ul>
                {rejected.map((r, i) => (
                  <li key={i}>
                    <span dir="auto">“{r.heard}”</span> <span className="muted">{known(r.reason)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="row">
            <Button icon={<Icon name="check" size={18} />} disabled={!chosen.length} onClick={confirm}>
              {chosen.length ? `Confirm and add ${chosen.length} to the chart` : 'Confirm and add to the chart'}
            </Button>
            <Button variant="secondary" onClick={() => setProposals(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
