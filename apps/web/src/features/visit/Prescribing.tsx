import { drugApi, type UsualPrescription, type UsualPrescriptions as Usual } from '../../data/drugs';
import { cx } from '../../components/ui/Button';
import { ChipMultiSelect, RadioChips } from '../../components/ui/Choice';
import { TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { useAsync } from '../../lib/useAsync';
import { AMOUNTS, DAYS, TIMES, WHEN, chooseWhen, type Directions } from './directions';

/** The prescriptions to offer: a few of each medicine, or those of the medicine that is being typed. */
export function offered(usual: readonly UsualPrescription[], typed: string, prescribed: readonly string[]) {
  const text = typed.trim().toLowerCase();
  const taken = new Set(prescribed.map((p) => p.toLowerCase()));
  const times = new Map<string, number>();
  return usual
    .filter((u) => {
      const name = u.medication.toLowerCase();
      if (taken.has(name) || (text && !name.includes(text) && !text.includes(name))) return false;
      const n = (times.get(name) ?? 0) + 1;
      times.set(name, n);
      return n <= (text ? 4 : 2);
    })
    .slice(0, 6);
}

const AGES: Record<Usual['age'], string> = {
  adult: 'Press one to fill it in. It is checked for this patient before you add it.',
  teen: 'Written for patients aged 12 to 17. Press one to fill it in, and check that the dose fits.',
  child: 'Written for children under 12. Press one to fill it in, and check the dose against the weight.',
  unknown: 'Written for adults, because this patient has no date of birth. Press one to fill it in, and check that the dose fits.',
};

/** What the doctor signs most often, for patients of the same age group: one press instead of typing. Without an answer the page works as before. */
export function UsualPrescriptions({ patientId, medication, instructions, prescribed, onChoose }: {
  patientId: string;
  medication: string;
  instructions: string;
  prescribed: readonly string[];
  onChoose: (p: UsualPrescription) => void;
}) {
  const { data } = useAsync(() => drugApi.usual(patientId), [patientId]);
  const cards = offered(data?.usual ?? [], medication, prescribed);
  const leftOut = medication.trim() ? [] : (data?.leftOut ?? []);
  if (!data || (!cards.length && !leftOut.length)) return null;
  const title = data.scope === 'mine' ? 'Your usual prescriptions' : 'Often prescribed in this clinic';
  return (
    <section className="stack stack--sm" aria-label={title}>
      <div>
        <h3>{title}</h3>
        {cards.length > 0 && <p className="field__hint">{AGES[data.age]}</p>}
      </div>
      {cards.length > 0 && (
        <ul className="usual">
          {cards.map((u) => {
            const chosen = u.medication === medication.trim() && u.instructions === instructions.trim();
            return (
              <li key={`${u.medication}|${u.instructions}`}>
                <button type="button" className={cx('usual__card', chosen && 'usual__card--on')} aria-pressed={chosen} onClick={() => onChoose(u)}>
                  <Icon name={chosen ? 'check' : 'pill'} size={18} />
                  <span>
                    <strong dir="auto">{u.medication}</strong>
                    <span className="usual__how" dir="auto">
                      {u.instructions}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {leftOut.length > 0 && (
        <p className="usual__out">
          <Icon name="alert" size={16} />
          <span>
            Not offered because of this patient's record: <bdi>{leftOut.map((m) => m.medication).join(', ')}</bdi>
          </span>
        </p>
      )}
    </section>
  );
}

/** Dose, times and days by pressing. What is chosen appears in "Instructions" at once. */
export function DirectionsBuilder({ value, onChange }: { value: Directions; onChange: (d: Directions) => void }) {
  const set = (patch: Partial<Directions>) => onChange({ ...value, ...patch });
  // Pressing the chosen one again takes it back.
  const toggle = (key: 'amount' | 'times' | 'days') => (v: string) => set({ [key]: value[key] === v ? '' : v });
  return (
    <section className="subcard directions" aria-label="Write with buttons">
      <TextField className="directions__strength" label="Strength" placeholder="500 mg" autoComplete="off" maxLength={40} value={value.strength} onChange={(e) => set({ strength: e.target.value })} />
      <RadioChips label="How much" options={AMOUNTS} value={value.amount as (typeof AMOUNTS)[number] | ''} onChange={toggle('amount')} />
      <RadioChips label="How often" options={TIMES} value={value.times as (typeof TIMES)[number] | ''} onChange={toggle('times')} />
      <ChipMultiSelect label="When to take it" options={WHEN} value={value.when} onChange={(when) => set({ when: chooseWhen(value.when, when) })} />
      <RadioChips label="For how long" options={DAYS} value={value.days as (typeof DAYS)[number] | ''} onChange={toggle('days')} />
    </section>
  );
}
