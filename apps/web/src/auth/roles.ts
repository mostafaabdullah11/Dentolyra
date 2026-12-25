/** The only four roles in Dental Clinic. Mirrors Clinic.Domain.Roles on the server. */
export const ROLES = ['Doctor', 'Reception', 'Manager', 'Patient'] as const;
export const STAFF_ROLES: Role[] = ['Doctor', 'Reception', 'Manager'];
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Landing route for each role after sign-in. */
export const ROLE_HOME: Record<Role, string> = {
  Doctor: '/doctor',
  Reception: '/reception',
  Manager: '/manager',
  Patient: '/patient',
};

export function homeFor(role: Role) {
  return ROLE_HOME[role];
}

/** True when `path` belongs to the role's own area (used to honour ?from= safely). */
export function pathAllowedFor(role: Role, path: string) {
  const home = ROLE_HOME[role];
  return path === home || path.startsWith(`${home}/`);
}
