import { describe, expect, it } from 'vitest';
import { auditActions } from '../../i18n/server.mjs';
import type { AuditItem } from '../data/endpoints';
import { actionLabel, actorLabel, detailLabel, hasActionLabel, permissionsLabel, subjectLabel } from '../lib/audit';

const row = (r: Partial<AuditItem>): AuditItem => ({ id: 1, at: '2026-12-02T08:00:00Z', actorType: 'Doctor', actorName: 'Dr. Omar Ali', action: 'VisitViewed', entity: 'Visit', entityId: null, patientCode: null, detail: null, ...r });

describe('Audit log in plain words', () => {
  it('has words for every action the server can record', () => {
    const actions = [...auditActions()];
    expect(actions).toEqual(expect.arrayContaining(['StaffLogin', 'AppointmentNoShow', 'InvoiceIssued', 'ImageDownloaded', 'BackupVerified'])); // the search reads the real code
    expect(actions.filter((a) => !hasActionLabel(a))).toEqual([]);
    expect(actionLabel('SomethingNew')).toBe('Something new'); // an entry from a newer server is still readable
  });

  it('names who did it, and never guesses who a failed sign-in was', () => {
    const signIn = { actorType: 'Anonymous', actorName: null, entity: 'StaffUser', staffName: 'Sara Ahmed' };
    expect(actorLabel(row({}))).toBe('Dr. Omar Ali');
    expect(actorLabel(row({ ...signIn, action: 'StaffLogin' }))).toBe('Sara Ahmed');
    expect(actorLabel(row({ ...signIn, action: 'StaffLoginFailed' }))).toBe('Not signed in');
    expect(actorLabel(row({ actorType: 'Patient', actorName: null }))).toBe('Patient');
    expect(subjectLabel(row({ ...signIn, action: 'StaffLogin' }))).toBe('Staff account');
    expect(subjectLabel(row({ ...signIn, action: 'StaffLoginFailed' }))).toBe('Staff account · Sara Ahmed');
  });

  it('names what it was about', () => {
    expect(subjectLabel(row({ entity: 'Patient', entityId: 'p1', patientCode: 'P-1001' }))).toBe('Patient P-1001');
    expect(subjectLabel(row({ entityId: 'f8d28890-c24f-4ff8-8376-a07f1a13af6c' }))).toBe('Visit f8d28890');
    expect(subjectLabel(row({ entity: 'visit-summary' }))).toBe('Visit summary');
  });

  it.each([
    [null, ''],
    ['grant:5f1c0a52-0000-0000-0000-000000000000', ''],
    ['superseded by 5f1c0a52-0000-0000-0000-000000000000', ''],
    ['TooManyAttempts', 'Too many wrong codes'],
    ['FullName,DateOfBirth', 'Full name · Date of birth'],
    ['version 3', 'Version 3'],
    ['1 form(s)', 'One form'],
    ['3 form(s)', '3 forms'],
    ['30 → 45 minutes', 'From 30 to 45 minutes'],
    ['2026-12', 'December 2026'],
    ['ledger 2026-12-01 to 2026-12-27', 'Money history, Dec 1, 2026 to Dec 27, 2026'],
    ['endodontics:Completed', 'Endodontics: Completed'],
    ['LAB-2026-0004: Sent', 'LAB-2026-0004: Sent'],
    ['INV-2026-00001', 'INV-2026-00001'],
  ])('detail %s reads "%s"', (detail, words) => expect(detailLabel(detail)).toBe(words));

  it('permissions carry the names of the permission list', () => {
    const names = new Map([['billing.refund', 'Give money back'], ['stock.manage', 'Manage stock']]);
    expect(permissionsLabel('+billing.refund -stock.manage', names)).toBe('Added: Give money back\nRemoved: Manage stock');
    expect(permissionsLabel('+billing.new', names)).toBe('Added: billing.new');
  });
});
