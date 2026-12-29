import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from './Button';
import { Icon } from './Icon';

interface FieldMeta {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  className?: string;
}

/** Shared label/hint/error wiring so every form control is announced the same way. */
function useFieldIds(id?: string, hint?: ReactNode, error?: string) {
  const auto = useId();
  const controlId = id ?? auto;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  return { controlId, hintId, errorId, describedBy: [hintId, errorId].filter(Boolean).join(' ') || undefined };
}

function FieldShell({
  meta,
  ids,
  children,
  after,
}: {
  meta: FieldMeta;
  ids: ReturnType<typeof useFieldIds>;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <div className={cx('field', meta.className)}>
      <label className="field__label" htmlFor={ids.controlId}>
        {meta.label}
        {meta.required && (
          <span className="req" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {meta.hint && (
        <span id={ids.hintId} className="field__hint">
          {meta.hint}
        </span>
      )}
      {meta.error && (
        <span id={ids.errorId} className="field__error">
          {meta.error}
        </span>
      )}
      {after}
    </div>
  );
}

export type TextFieldProps = FieldMeta & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>;

export function TextField({ label, hint, error, required, className, id, ...rest }: TextFieldProps) {
  const ids = useFieldIds(id, hint, error);
  return (
    <FieldShell meta={{ label, hint, error, required, className }} ids={ids}>
      <input
        id={ids.controlId}
        className="input"
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        {...rest}
      />
    </FieldShell>
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };

export type SelectFieldProps = FieldMeta &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> & {
    options: SelectOption[];
    /** Optional first, empty option such as "Select a doctor". */
    placeholder?: string;
  };

export function SelectField({ label, hint, error, required, className, id, options, placeholder, ...rest }: SelectFieldProps) {
  const ids = useFieldIds(id, hint, error);
  return (
    <FieldShell meta={{ label, hint, error, required, className }} ids={ids}>
      <select
        id={ids.controlId}
        className="select"
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        {...rest}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export type TextareaFieldProps = FieldMeta & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'>;

export function TextareaField({ label, hint, error, required, className, id, maxLength, value, ...rest }: TextareaFieldProps) {
  const ids = useFieldIds(id, hint, error);
  const length = typeof value === 'string' ? value.length : 0;
  return (
    <FieldShell
      meta={{ label, hint, error, required, className }}
      ids={ids}
      after={
        maxLength ? (
          <span className="field__counter" aria-live="polite">
            {length} / {maxLength}
          </span>
        ) : undefined
      }
    >
      <textarea
        id={ids.controlId}
        className="textarea"
        required={required}
        maxLength={maxLength}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        {...rest}
      />
    </FieldShell>
  );
}

export function CheckboxField({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  id,
  showLabel = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
  /** Between other fields of a form the label is read by everybody, not only by a screen reader. */
  showLabel?: boolean;
}) {
  const auto = useId();
  const inputId = id ?? auto;
  const name = (
    <label htmlFor={inputId} className={showLabel ? 'field__label' : 'visually-hidden'}>
      {label}
    </label>
  );
  const box = (
    <div className="search">
      {!showLabel && name}
      <span className="search__icon">
        <Icon name="search" size={18} />
      </span>
      <input
        id={inputId}
        type="search"
        className="input"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
  if (!showLabel) return box;
  return (
    <div className="field">
      {name}
      {box}
    </div>
  );
}
