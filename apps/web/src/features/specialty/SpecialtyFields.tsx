import { useId, type ReactNode } from 'react';
import { formatDate } from '../../data/dates';
import { ALL_PRIMARY_TEETH, ALL_TEETH, toothName } from '../../components/domain/ToothChart';
import { Button, cx } from '../../components/ui/Button';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { DEFAULT_TEXT, showValue, type CellValue, type FieldDef, type FieldValue, type TableRow } from './specialtyModel';

export interface FieldProps {
  field: FieldDef;
  value: FieldValue | undefined;
  /** undefined clears the field: what was not recorded is absent, never "normal". */
  onChange: (value: FieldValue | undefined) => void;
  error?: string;
  /** Needed at this stage before the visit can be signed. */
  required?: boolean;
  /** What an earlier visit recorded here. */
  last?: { value: FieldValue; date: string | null };
  primaryTeethFirst?: boolean;
}

/** Few short options are one click; longer lists stay compact as a menu. */
const asChips = (f: FieldDef) => f.type === 'choice' && f.options!.length <= 4 && f.options!.join('').length <= 44;
/** A chosen diagnosis must be readable in full. */
const wide = (values: readonly string[]) => values.some((v) => v.length > 22);
const isLong = (f: FieldDef) => (f.maxLength ?? DEFAULT_TEXT) >= 200;
const options = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));
const labelOf = (f: FieldDef) => (f.unit ? `${f.label} (${f.unit})` : f.label);

/** An empty box clears the number; a half-typed one ("-") is empty for the browser too. */
const toNumber = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

const toothOptions = (primaryFirst: boolean) => (primaryFirst ? [...ALL_PRIMARY_TEETH, ...ALL_TEETH] : [...ALL_TEETH, ...ALL_PRIMARY_TEETH]).map((n) => ({ value: String(n), label: toothName(n) }));
const PERMANENT_FIRST = toothOptions(false);
const PRIMARY_FIRST = toothOptions(true);

/** One thing to record, drawn by its type. Every field of every specialty goes through here. */
export function FieldInput({ field: f, value, onChange, error, required, last, primaryTeethFirst = false }: FieldProps) {
  const lastText = last && f.type !== 'table' ? `Last${last.date ? `, ${formatDate(last.date)}` : ''}: ${showValue(f, last.value)}` : null;
  const hint: ReactNode = f.hint || lastText ? (
    <>
      {f.hint}
      {f.hint && lastText && <br />}
      {lastText && <span className="spec-last">{lastText}</span>}
    </>
  ) : undefined;
  const base = { label: labelOf(f), hint, error, required };
  switch (f.type) {
    case 'number':
      return (
        <TextField
          {...base}
          className="spec-field--number"
          type="number"
          inputMode="decimal"
          min={f.min}
          max={f.max}
          step={f.step}
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(toNumber(e.target.value))}
        />
      );
    case 'date':
      return <TextField {...base} className="spec-field--date" type="date" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} />;
    case 'text': {
      const props = { ...base, maxLength: f.maxLength ?? DEFAULT_TEXT, value: typeof value === 'string' ? value : '' };
      return isLong(f) ? (
        <TextareaField {...props} className="spec-field--wide" rows={2} onChange={(e) => onChange(e.target.value || undefined)} />
      ) : (
        <TextField {...props} className="spec-field--text" onChange={(e) => onChange(e.target.value || undefined)} />
      );
    }
    case 'flag':
      return (
        <div className="field spec-field--flag">
          <CheckboxField
            checked={value === true}
            onChange={(on) => onChange(on || undefined)}
            label={
              <>
                {f.label}
                {required && <Star />}
              </>
            }
          />
          {hint && <span className="field__hint">{hint}</span>}
        </div>
      );
    case 'multi': {
      const chosen = Array.isArray(value) ? (value as string[]) : [];
      return <Chips {...base} className="spec-field--wide" options={f.options!} isOn={(o) => chosen.includes(o)} onToggle={(o, on) => onChange(on ? [...chosen, o] : chosen.length > 1 ? chosen.filter((x) => x !== o) : undefined)} />;
    }
    case 'table':
      return <TableInput field={f} value={value} onChange={onChange} error={error} required={required} last={last} primaryTeethFirst={primaryTeethFirst} />;
    default:
      return asChips(f) ? (
        <Chips {...base} options={f.options!} isOn={(o) => value === o} onToggle={(o, on) => onChange(on ? o : undefined)} />
      ) : (
        <SelectField {...base} className={cx('spec-field--select', wide(f.options!) && 'is-wide')} placeholder="Not recorded" value={typeof value === 'string' ? value : ''} options={options(f.options!)} onChange={(e) => onChange(e.target.value || undefined)} />
      );
  }
}

const Star = () => (
  <span className="req" aria-hidden="true">
    *
  </span>
);

/** Toggle buttons for one or several options. Pressing the chosen one again clears it. */
function Chips({ label, hint, error, required, className, options: list, isOn, onToggle }: { label: ReactNode; hint?: ReactNode; error?: string; required?: boolean; className?: string; options: readonly string[]; isOn: (o: string) => boolean; onToggle: (o: string, on: boolean) => void }) {
  const id = useId();
  return (
    <div className={cx('field', className)}>
      <span id={id} className="field__label">
        {label}
        {required && <Star />}
      </span>
      <div className="chip-group" role="group" aria-labelledby={id} aria-describedby={hint ? `${id}-hint` : undefined}>
        {list.map((o) => (
          <button key={o} type="button" className="chip" aria-pressed={isOn(o)} onClick={() => onToggle(o, !isOn(o))}>
            {isOn(o) && <Icon name="check" size={14} className="chip__tick" />}
            {o}
          </button>
        ))}
      </div>
      {hint && (
        <span id={`${id}-hint`} className="field__hint">
          {hint}
        </span>
      )}
      {error && <span className="field__error">{error}</span>}
    </div>
  );
}

/** Rows of the same few things: canals, bridge units, treated teeth. */
function TableInput({ field: f, value, onChange, error, required, last, primaryTeethFirst }: FieldProps) {
  const id = useId();
  const rows = Array.isArray(value) ? (value as TableRow[]) : [];
  const columns = f.columns!;
  const thing = columns[0]!.label.toLowerCase();
  const set = (next: TableRow[]) => onChange(next.length ? next : undefined);
  const setCell = (i: number, key: string, cell: CellValue | undefined) =>
    set(
      rows.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r };
        if (cell === undefined) delete next[key];
        else next[key] = cell;
        return next;
      }),
    );
  const before = last && Array.isArray(last.value) && last.value.length ? (last.value as TableRow[]) : null;
  return (
    <div className="field spec-field--wide spec-table">
      <span id={id} className="field__label">
        {f.label}
        {required && <Star />}
      </span>
      {f.hint && <span className="field__hint">{f.hint}</span>}
      {rows.length > 0 && (
        <div className="spec-table__scroll">
          <table aria-labelledby={id}>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} scope="col">
                    {labelOf(c)}
                  </th>
                ))}
                <th scope="col">
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key}>
                      <Cell column={c} name={`${c.label}, row ${i + 1}`} value={row[c.key]} onChange={(v) => setCell(i, c.key, v)} primaryTeethFirst={primaryTeethFirst} />
                    </td>
                  ))}
                  <td>
                    <button type="button" className="spec-table__remove" aria-label={`Remove row ${i + 1}`} onClick={() => set(rows.filter((_, j) => j !== i))}>
                      <Icon name="trash" size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <span className="field__error">{error}</span>}
      <div className="row">
        {rows.length < (f.maxRows ?? 20) && (
          <Button variant="secondary" size="sm" icon={<Icon name="plus" size={16} />} onClick={() => onChange([...rows, {}])}>
            Add {thing}
          </Button>
        )}
        {before && rows.length === 0 && (
          <Button variant="soft" size="sm" onClick={() => onChange(before.map((r) => ({ ...r })))}>
            Copy from {last!.date ? formatDate(last!.date) : 'the last visit'}
          </Button>
        )}
      </div>
      {before && <span className="field__hint spec-last">{`Last${last!.date ? `, ${formatDate(last!.date)}` : ''}: ${showValue(f, before)}`}</span>}
    </div>
  );
}

function Cell({ column: c, name, value, onChange, primaryTeethFirst }: { column: FieldDef; name: string; value: CellValue | undefined; onChange: (v: CellValue | undefined) => void; primaryTeethFirst?: boolean }) {
  if (c.type === 'flag') return <input type="checkbox" aria-label={name} checked={value === true} onChange={(e) => onChange(e.target.checked || undefined)} />;
  if (c.type === 'choice' || c.key === 'tooth') {
    const tooth = c.key === 'tooth';
    const list = tooth ? (primaryTeethFirst ? PRIMARY_FIRST : PERMANENT_FIRST) : options(c.options!);
    return (
      <select className="select" aria-label={name} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value ? (tooth ? Number(e.target.value) : e.target.value) : undefined)}>
        <option value="">—</option>
        {list.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (c.type === 'number')
    return <input className="input" type="number" inputMode="decimal" aria-label={name} min={c.min} max={c.max} step={c.step} value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(toNumber(e.target.value))} />;
  return <input className="input" aria-label={name} maxLength={c.maxLength ?? DEFAULT_TEXT} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} />;
}
