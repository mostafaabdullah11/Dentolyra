import { expect, test } from '@playwright/test';
import { SARA, staffSignIn } from './helpers';

/** U03 deduplication, U04 calendar/reschedule/cancel, U10 follow-ups, walk-in registration. */
test('walk-in registration, booking, reschedule, cancel and follow-ups', async ({ page }) => {
  const run = Date.now().toString().slice(-5);
  const name = `Walk In ${run}`;
  await staffSignIn(page, SARA);

  // Walk-in: register (shared family phone → review), then book from the patient list.
  await page.getByRole('button', { name: 'New patient' }).click();
  const reg = page.getByRole('dialog', { name: 'Register a patient' });
  await reg.getByLabel('Full name').fill(name);
  await reg.getByLabel('Mobile number').fill('01000000101'); // Maya's family phone
  await reg.getByRole('button', { name: 'Register patient' }).click();
  await expect(reg.getByText('Possible existing patient with this phone')).toBeVisible();
  await expect(reg.getByRole('button', { name: 'Register patient' })).toBeDisabled();
  await reg.getByRole('checkbox', { name: /different person who shares this phone/ }).check();
  await reg.getByRole('button', { name: 'Register patient' }).click();
  await expect(page.getByText(new RegExp(`${name} registered as P-\\d+`))).toBeVisible();

  // Exact duplicates are blocked.
  await page.getByRole('button', { name: 'New patient' }).click();
  await reg.getByLabel('Full name').fill('Maya Hassan');
  await reg.getByLabel('Mobile number').fill('01000000101');
  await reg.getByRole('button', { name: 'Register patient' }).click();
  await expect(reg.getByText('Already registered')).toBeVisible();
  await reg.getByRole('button', { name: 'Cancel' }).click();

  // Book the walk-in from the calendar's free slot for Dr. Omar Ali.
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: /Next day/ }).click();
  await page.getByRole('button', { name: /^Book Dr\. Omar Ali at/ }).first().click();
  const book = page.getByRole('dialog', { name: 'Book an appointment' });
  await book.getByLabel('Find patient').fill(name);
  await expect(book.getByRole('combobox', { name: 'Patient' }).locator('option')).toHaveCount(2);
  await book.getByRole('combobox', { name: 'Patient' }).selectOption({ index: 1 });
  await book.getByRole('button', { name: 'Confirm appointment' }).click();
  await expect(page.getByText(new RegExp(`Booked ${name} with Dr\\. Omar Ali`))).toBeVisible();

  // Reschedule with a reason, then cancel with a reason — history is kept.
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  const details = page.getByRole('dialog', { name: 'Appointment details' });
  await details.getByRole('button', { name: 'Reschedule' }).click();
  const re = page.getByRole('dialog', { name: 'Reschedule appointment' });
  await re.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').last().click();
  await re.getByRole('radio', { name: 'Patient asked to change' }).click();
  await re.getByRole('button', { name: 'Save new time' }).click();
  await expect(page.getByText(/^Rescheduled to/)).toBeVisible();

  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await expect(details.getByText(/Rescheduled from/)).toBeVisible();
  await details.getByRole('button', { name: 'Cancel appointment' }).click();
  const cancel = page.getByRole('dialog', { name: 'Cancel appointment' });
  await cancel.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(cancel.getByText('Choose a cancellation reason.')).toBeVisible();
  await cancel.getByRole('radio', { name: 'Patient requested cancellation' }).click();
  await cancel.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByText('Appointment cancelled. The time is free again.')).toBeVisible();

  // Follow-ups: the cancellation shows up to call back; referrals show destination only.
  await page.getByRole('link', { name: 'Follow-ups' }).click();
  const rebook = page.getByRole('listitem').filter({ hasText: name });
  await expect(rebook).toBeVisible();
  await rebook.getByRole('button', { name: 'Mark contacted' }).click();
  await expect(page.getByText('Marked as contacted')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);
  const referral = page.getByRole('listitem').filter({ hasText: 'Karim Fawzi' });
  await expect(referral).toContainText('Orthodontics');
  await referral.getByRole('button', { name: 'Mark arranged' }).click();
  await expect(page.getByText('Referral marked as arranged')).toBeVisible();

  // Check-in desk: check in and send a seeded patient.
  await page.getByRole('link', { name: 'Check-in' }).click();
  const nora = page.getByRole('row', { name: /Nora Saleh/ });
  await nora.getByRole('button', { name: 'Check in' }).click();
  await expect(nora.getByText('Checked in')).toBeVisible();
  await nora.getByRole('button', { name: 'Send to doctor' }).click();
  await expect(nora.getByText('With doctor')).toBeVisible();
});
