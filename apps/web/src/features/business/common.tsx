import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Alert } from '../../components/ui/Display';
import { SearchField, TextareaField, TextField } from '../../components/ui/Field';
import { businessApi, type PatientRef } from '../../data/business';
import { ApiError, errorMessage } from '../../lib/api';
import { amountProblem, formatMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';

/** The signed-in person's workspace root, e.g. "/reception". Business pages live under every staff workspace. */
export function useBase() {
  const { session } = useAuth();
  return `/${(session?.user.role ?? 'manager').toLowerCase()}`;
}

/** True when the person has at least one of the permissions (navigation and buttons only; the API checks again). */
export function useCan() {
  const { session } = useAuth();
  const granted = session?.user.permissions ?? [];
  return (...keys: string[]) => keys.some((k) => granted.includes(k));
}

export function useBusinessOptions() {
  return useAsync(() => businessApi.options(), []);
}

/** A tab kept in the address (?tab=), so Back and reload return to it. */
export function useTab<T extends string>(tabs: readonly T[], fallback: T) {
  const [params, setParams] = useSearchParams();
  const value = (tabs as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as T) : fallback;
  const set = (t: T) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (t === fallback) next.delete('tab');
        else next.set('tab', t);
        return next;
      },
      { replace: true },
    );
  return [value, set] as const;
}

export function Money({ value, strong, signed }: { value: number | null | undefined; strong?: boolean; signed?: boolean }) {
  const text = formatMoney(Math.abs(value ?? 0));
  const sign = signed && (value ?? 0) < 0 ? '−' : signed && (value ?? 0) > 0 ? '+' : '';
  return strong ? <strong className="money">{sign + text}</strong> : <span className="money">{sign + text}</span>;
}

/** Message for a failed request on one field, or the general message. */
export function problemOf(err: unknown, ...fields: string[]): string {
  if (err instanceof ApiError)
    for (const f of fields) {
      const m = err.field(f);
      if (m) return m;
    }
  return errorMessage(err);
}

/** Amount input: digits and at most two decimals, checked before sending. */
export function MoneyField({
  label,
  value,
  onChange,
  error,
  hint,
  required = true,
  allowZero,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  allowZero?: boolean;
}) {
  return (
    <TextField
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={error}
      hint={hint}
      required={required}
      onBlur={() => value.trim() && !amountProblem(value, { allowZero }) && onChange(value.trim().replace(/,/g, ''))}
    />
  );
}

/** Find a patient by name, file number or phone. */
export function PatientPicker({ label = 'Find a patient', onPick, autoFocus }: { label?: string; onPick: (p: PatientRef) => void; autoFocus?: boolean }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<(PatientRef & { phone: string | null })[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const t = term.trim();
    if (t.length < 2) {
      setResults([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      businessApi.patients(t).then(
        (r) => active && (setResults(r), setError(undefined)),
        (e) => active && setError(errorMessage(e)),
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [term]);
  useEffect(() => {
    if (autoFocus) document.querySelector<HTMLInputElement>('.patient-picker input')?.focus();
  }, [autoFocus]);
  return (
    <div className="patient-picker stack stack--sm">
      <SearchField label={label} value={term} onChange={setTerm} placeholder="Name, file number or phone" />
      {error && <Alert tone="error">{error}</Alert>}
      {term.trim().length >= 2 && results.length === 0 && !error && <p className="muted">No patient found.</p>}
      {results.length > 0 && (
        <ul className="pick-list" aria-label="Patients found">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)}>
                <strong>{p.fullName}</strong>
                <span className="muted">
                  {p.code}
                  {p.phone ? ` · ${p.phone}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Asks for a reason before an action that is kept in the history (cancel, correct, end). */
export function ReasonDialog({
  open,
  onClose,
  title,
  description,
  label = 'Reason',
  confirmLabel,
  danger,
  minLength = 3,
  onConfirm,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  label?: string;
  confirmLabel: string;
  danger?: boolean;
  minLength?: number;
  onConfirm: (reason: string) => Promise<unknown>;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setReason('');
      setError(undefined);
    }
  }, [open]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < minLength) {
      setError('Please write a short reason.');
      return;
    }
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(problemOf(err, 'reason'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep as it is
          </Button>
          <Button type="submit" form="reason-form" variant={danger ? 'danger' : 'primary'} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id="reason-form" className="stack" onSubmit={submit} noValidate>
        {children}
        <TextareaField label={label} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} error={error} required />
      </form>
    </Dialog>
  );
}

export function MonthNav({ month, onChange, label }: { month: string; onChange: (m: string) => void; label: (m: string) => string }) {
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    onChange(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  };
  return (
    <div className="row month-nav" role="group" aria-label="Month">
      <Button variant="secondary" size="sm" onClick={() => shift(-1)} aria-label="Previous month">
        ‹
      </Button>
      <strong aria-live="polite">{label(month)}</strong>
      <Button variant="secondary" size="sm" onClick={() => shift(1)} aria-label="Next month">
        ›
      </Button>
    </div>
  );
}

/** Small label/value list used on business cards. */
export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="facts">
      {items.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
