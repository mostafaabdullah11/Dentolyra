import { useMemo, useState } from 'react';
import { labels } from '../../data/catalog';
import { clinicalApi, type Catalog } from '../../data/endpoints';
import type { AllergyStatus, MedicalHistory, Medication } from '../../data/model';
import { errorMessage } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { ChipMultiSelect, RadioChips } from '../../components/ui/Choice';
import { TextField } from '../../components/ui/Field';
import { MedicineField } from '../../components/domain/MedicineField';
import { useToast } from '../../components/ui/Toast';

export function HistoryEditor({ patientId, history, catalog, fromFormId, onSaved, onCancel }: { patientId: string; history: MedicalHistory; catalog: Catalog; /** The patient's online answers this update is based on: they are marked as reviewed in the same step. */ fromFormId?: string; onSaved: (h: MedicalHistory) => void; onCancel: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<AllergyStatus>(history.allergyStatus);
  const [allergies, setAllergies] = useState<string[]>(history.allergies);
  const [conditions, setConditions] = useState<string[]>(history.conditions);
  const [other, setOther] = useState('');
  const [medications, setMedications] = useState<Medication[]>(history.medications ?? []);
  const [medName, setMedName] = useState('');
  const [medDose, setMedDose] = useState('');
  const [medFrequency, setMedFrequency] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const allergyOptions = useMemo(() => labels(catalog.allergy, allergies), [catalog.allergy, allergies]);
  const conditionOptions = useMemo(() => labels(catalog.condition, conditions), [catalog.condition, conditions]);
  const clinicMedicines = useMemo(() => catalog.medication.map((m) => m.label), [catalog.medication]);

  async function save() {
    // A medicine or allergy that was typed but not added must not be lost without a word.
    const typed = medName.trim() || (status === 'Known' ? other.trim() : '');
    if (typed) {
      setError(`“${typed}” is typed but not added yet. Add it, or empty the box.`);
      return;
    }
    if (status === 'Known' && !allergies.length) {
      setError('Select or add at least one allergy, or choose None / Unknown.');
      return;
    }
    setBusy(true);
    try {
      const saved = await clinicalApi.saveHistory(patientId, { allergyStatus: status, allergies: status === 'Known' ? allergies : [], conditions, medications, fromFormId });
      toast('Medical history updated');
      onSaved(saved);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="subcard stack" aria-label="Update medical history">
      <RadioChips
        label="Allergies"
        hint="Unknown means not yet asked — never the same as None."
        options={['Known', 'None', 'Unknown'] as const}
        value={status}
        onChange={setStatus}
        renderLabel={(o) => (o === 'Known' ? 'Has allergies' : o === 'None' ? 'No known allergies' : 'Unknown')}
      />
      {status === 'Known' && (
        <>
          <ChipMultiSelect label="Allergy to" options={allergyOptions} value={allergies} onChange={setAllergies} />
          <div className="row row--end">
            <TextField className="field--grow" label="Other allergy" value={other} onChange={(e) => setOther(e.target.value)} />
            <Button
              variant="secondary"
              disabled={!other.trim()}
              onClick={() => {
                setAllergies((a) => [...new Set([...a, other.trim()])]);
                setOther('');
              }}
            >
              Add
            </Button>
          </div>
        </>
      )}
      <ChipMultiSelect label="Relevant conditions" options={conditionOptions} value={conditions} onChange={setConditions} />
      <fieldset className="stack stack--sm">
        <legend className="field__label">Current medicines</legend>
        {medications.length ? (
          <ul className="list list--boxed">
            {medications.map((m) => (
              <li key={m.name} className="list__item">
                <div>
                  <div className="list__title">{m.name}</div>
                  <div className="list__meta">{[m.dose, m.frequency].filter(Boolean).join(' · ') || 'Dose not recorded'}</div>
                </div>
                <Button variant="link" size="sm" aria-label={`Remove ${m.name}`} onClick={() => setMedications((list) => list.filter((x) => x !== m))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No current medicines recorded.</p>
        )}
        <div className="form-grid">
          <MedicineField label="Medicine" placeholder="Generic or brand name" clinicList={clinicMedicines} value={medName} onChange={setMedName} />
          <TextField label="Dose" autoComplete="off" value={medDose} onChange={(e) => setMedDose(e.target.value)} />
          <TextField label="How often" autoComplete="off" value={medFrequency} onChange={(e) => setMedFrequency(e.target.value)} />
        </div>
        <div>
          <Button
            variant="secondary"
            disabled={medName.trim().length < 2}
            onClick={() => {
              const name = medName.trim();
              setMedications((list) => [...list.filter((x) => x.name.toLowerCase() !== name.toLowerCase()), { name, dose: medDose.trim() || null, frequency: medFrequency.trim() || null }]);
              setMedName('');
              setMedDose('');
              setMedFrequency('');
            }}
          >
            Add medicine
          </Button>
        </div>
        <p className="field__hint">Medicines of the drug reference and of the clinic's list are checked for interactions and risks. Any other name is recorded, and the check says that it does not know it.</p>
      </fieldset>
      {error && <span className="field__error">{error}</span>}
      <div className="row">
        <Button loading={busy} onClick={() => void save()}>
          Save history
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="field__hint">Each update is kept as a new dated version with your name; earlier versions are never overwritten.</p>
    </section>
  );
}
