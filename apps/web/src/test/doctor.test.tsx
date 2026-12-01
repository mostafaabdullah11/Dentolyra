import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeSession, renderApp } from './renderApp';

const doctor = () => fakeSession('Doctor');
const stepLink = (name: string) => within(screen.getByRole('navigation', { name: 'Visit steps' })).getByRole('link', { name: new RegExp(`^${name}`) });

describe('Doctor: Today', () => {
  it('shows the queue, the next patient and allergy reminders', async () => {
    renderApp('/doctor', doctor());
    const queue = await screen.findByRole('table', { name: "Today's queue" });
    expect(within(queue).getByText('Maya Hassan')).toBeInTheDocument();
    // Next patient = the one already in a visit (Omar Maher), one click to continue.
    expect(screen.getByRole('heading', { name: 'Omar Maher' })).toBeInTheDocument();
    expect(screen.getByText(/allergy · maya hassan/i)).toBeInTheDocument();
    expect(screen.getByText(/incomplete history · youssef adel/i)).toBeInTheDocument();
  });

  it('filters the queue by status and search', async () => {
    renderApp('/doctor', doctor());
    await screen.findByRole('table', { name: "Today's queue" });
    await userEvent.click(screen.getByRole('button', { name: 'Upcoming' }));
    const queue = screen.getByRole('table', { name: "Today's queue" });
    expect(within(queue).queryByText('Maya Hassan')).not.toBeInTheDocument();
    expect(within(queue).getByText('Youssef Adel')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/search patients/i), 'zzz');
    expect(screen.getByText('No patients match')).toBeInTheDocument();
  });
});

describe('Doctor: visit workspace', () => {
  it('always shows patient identity and allergy while documenting', async () => {
    renderApp('/doctor/visits/A2001/diagnosis', doctor());
    const bar = await screen.findByRole('region', { name: 'Current patient' });
    expect(within(bar).getByText('Maya Hassan')).toBeInTheDocument();
    expect(within(bar).getByText(/P1001/)).toBeInTheDocument();
    expect(within(bar).getByText(/allergy: penicillin/i)).toBeInTheDocument();
    expect(stepLink('Diagnosis')).toHaveAttribute('aria-current', 'step');
  });

  it('uses guided chips for Diagnosis and lists finalize blockers until complete', async () => {
    renderApp('/doctor/visits/A2001/review', doctor());
    expect(await screen.findByText('Confirm the medical history review.')).toBeInTheDocument();
    const confirm = screen.getByRole('checkbox', { name: /these entries belong to maya hassan/i });
    expect(confirm).toBeDisabled();

    await userEvent.click(stepLink('History'));
    await userEvent.click(screen.getByRole('checkbox', { name: /i reviewed the available history/i }));
    await userEvent.click(stepLink('Diagnosis'));
    const pain = screen.getByRole('button', { name: 'Tooth pain' });
    await userEvent.click(pain);
    expect(pain).toHaveAttribute('aria-pressed', 'true');
    await userEvent.selectOptions(screen.getByLabelText('2. Clinical assessment'), 'Dental caries');
    await userEvent.click(screen.getByRole('radio', { name: 'Moderate' }));

    await userEvent.click(stepLink('Review & finalize'));
    expect(await screen.findByText('Required documentation is complete.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /these entries belong to maya hassan/i })).toBeEnabled();
    // Finalizing is honest about not being connected yet.
    const finalize = screen.getByRole('button', { name: /finalize visit/i });
    expect(finalize).toHaveAttribute('aria-disabled', 'true');
    expect(finalize).toHaveAccessibleDescription(/available in phase 4/i);
  });

  it('records a tooth finding from the accessible chart with keyboard', async () => {
    renderApp('/doctor/visits/A2001/chart', doctor());
    const tooth46 = await screen.findByRole('button', { name: /tooth 46 · lower right molar/i });
    expect(tooth46).toHaveAttribute('aria-pressed', 'true');
    tooth46.focus();
    await userEvent.keyboard('{ArrowRight}');
    const tooth45 = screen.getByRole('button', { name: /tooth 45/i });
    expect(tooth45).toHaveFocus();
    expect(tooth45).toHaveAttribute('aria-pressed', 'true');
    await userEvent.selectOptions(screen.getByLabelText('Finding'), 'Caries (observed)');
    await userEvent.click(screen.getByRole('button', { name: 'Record finding' }));
    expect(screen.getByRole('button', { name: /tooth 45 .*finding: caries/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recorded teeth (1)' })).toBeInTheDocument();
  });

  it('keeps the allergy visible on the prescription step and allows no prescription', async () => {
    renderApp('/doctor/visits/A2003/prescription', doctor());
    const alerts = await screen.findAllByRole('note', { name: 'Allergy alert' });
    expect(alerts.length).toBeGreaterThanOrEqual(2); // sidebar + prescribing context
    alerts.forEach((a) => expect(a).toHaveTextContent(/latex/i));
    expect(screen.getByText('No medication added')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /add to prescription/i }));
    expect(screen.getAllByText('Required to add a prescription item.').length).toBe(2);
  });

  it('warns before leaving a visit with unsaved entries', async () => {
    renderApp('/doctor/visits/A2001/diagnosis', doctor());
    await userEvent.click(await screen.findByRole('button', { name: 'Swelling' }));
    await userEvent.click(screen.getByRole('link', { name: /today's queue/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave this visit?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay on visit' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Swelling' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not open a visit for a patient who has not checked in', async () => {
    renderApp('/doctor/visits/A2004', doctor());
    expect(await screen.findByRole('heading', { name: /youssef adel has not checked in/i })).toBeInTheDocument();
  });

  it('does not open another doctor’s appointment', async () => {
    renderApp('/doctor/visits/A2005', doctor());
    expect(await screen.findByRole('heading', { name: 'Visit not found' })).toBeInTheDocument();
  });
});

describe('Doctor: patient record', () => {
  it('shows history, allergy status and record integrity', async () => {
    renderApp('/doctor/patients/P1004', doctor());
    expect(await screen.findByText('Youssef Adel')).toBeInTheDocument();
    expect(screen.getByRole('note', { name: 'Allergy status unknown' })).toBeInTheDocument();
    expect(screen.getByText('Record integrity')).toBeInTheDocument();
  });
});
