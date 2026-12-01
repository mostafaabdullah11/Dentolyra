/** Shared client-side validation. The server re-validates everything (Phase 2+). */

export function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, ' ');
}

export function normalizePhone(value: string) {
  return value.replace(/[\s-]/g, '');
}

/** Egyptian mobile: 11 digits starting 010/011/012/015. */
export function isMobile(value: string) {
  return /^01[0125]\d{8}$/.test(normalizePhone(value));
}

export function isEmail(value: string) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
}

export function validateContact(values: { name: string; phone: string; email: string }, emailRequired: boolean) {
  const errors: Partial<Record<'name' | 'phone' | 'email', string>> = {};
  if (normalizeName(values.name).length < 3) errors.name = 'Enter the full name.';
  if (!isMobile(values.phone)) errors.phone = 'Enter an 11-digit mobile number starting with 010, 011, 012 or 015.';
  if (emailRequired ? !isEmail(values.email) : values.email.trim() !== '' && !isEmail(values.email)) {
    errors.email = 'Enter a valid email address.';
  }
  return errors;
}
