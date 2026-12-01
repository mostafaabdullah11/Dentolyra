import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PendingButton } from '../components/ui/Button';
import { RadioChips } from '../components/ui/Choice';
import { Dialog } from '../components/ui/Dialog';
import { TextField } from '../components/ui/Field';
import { fakeSession, renderApp } from './renderApp';

describe('Public booking wizard', () => {
  it('validates each step, hides booked slots and is honest at confirmation', async () => {
    renderApp('/book?doctor=D01');
    const next = await screen.findByRole('button', { name: 'Continue' });
    expect(screen.getByRole('radio', { name: /dr\. layla ahmed/i })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(next);

    // Step 2: default date is tomorrow; D01 already has 11:30 booked tomorrow.
    expect(await screen.findByRole('radio', { name: '11:30 AM' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Choose an available time.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: '9:00 AM' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 3: contact validation.
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Enter the full name.')).toBeInTheDocument();
    expect(screen.getByLabelText(/mobile number/i)).toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(screen.getByLabelText(/full name/i), 'Test  Patient');
    await userEvent.type(screen.getByLabelText(/mobile number/i), '010 1234 5678');
    await userEvent.type(screen.getByLabelText(/email for verification/i), 'test@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Review.
    expect(screen.getByText('Test Patient')).toBeInTheDocument();
    expect(screen.getByText('9:00 AM')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /verify email & confirm/i })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Not booked yet')).toBeInTheDocument();
  });
});

describe('Reception', () => {
  it('warns about a shared phone and requires confirming a different person', async () => {
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /register patient/i }));
    const dialog = screen.getByRole('dialog', { name: 'Register a patient' });
    await userEvent.type(within(dialog).getByLabelText(/full name/i), 'New Person');
    await userEvent.type(within(dialog).getByLabelText(/mobile number/i), '01000000101');
    expect(within(dialog).getByText(/possible existing patients with this phone/i)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check details' }));
    expect(within(dialog).getByText(/confirm this is a different person/i, { selector: '.field__error' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('checkbox'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check details' }));
    expect(within(dialog).getByRole('button', { name: 'Register patient' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('blocks an exact duplicate registration', async () => {
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /register patient/i }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/full name/i), 'maya hassan');
    await userEvent.type(within(dialog).getByLabelText(/mobile number/i), '01000000101');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check details' }));
    expect(within(dialog).getByText(/already registered with this phone/i)).toBeInTheDocument();
  });

  it('keeps clinical data out of reception and marks check-in as pending', async () => {
    renderApp('/reception/check-in', fakeSession('Reception'));
    expect(await screen.findByText('Clinical boundary')).toBeInTheDocument();
    expect(screen.queryByText(/penicillin/i)).not.toBeInTheDocument();
    const checkIn = screen.getAllByRole('button', { name: 'Check in' })[0]!;
    expect(checkIn).toHaveAttribute('aria-disabled', 'true');
    expect(checkIn).toHaveAccessibleDescription(/phase 3/i);
  });

  it('opens appointment details from the calendar and books into a free slot', async () => {
    renderApp('/reception/calendar', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /maya hassan/i }));
    const details = screen.getByRole('dialog', { name: 'Appointment details' });
    expect(within(details).getByText('Maya Hassan · P1001')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /book dr\. layla ahmed at 4:30 pm/i }));
    const book = screen.getByRole('dialog', { name: 'Book an appointment' });
    expect(within(book).getByRole('radio', { name: '4:30 PM' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Patient portal', () => {
  it('shows only the patient’s own appointments and pending actions', async () => {
    renderApp('/patient/appointments', fakeSession('Patient'));
    expect(await screen.findByText(/planned restoration|filling/i)).toBeInTheDocument();
    expect(screen.queryByText(/omar maher/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Cancel appointment' });
    expect(within(dialog).getByRole('button', { name: 'Cancel appointment' })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByLabelText(/reason/i), 'Schedule conflict');
    expect(within(dialog).getByRole('button', { name: 'Cancel appointment' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('Shared components', () => {
  it('TextField links hint and error for assistive technology', () => {
    render(<TextField label="Email" hint="We send a code here" error="Enter a valid email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('We send a code here Enter a valid email');
  });

  it('RadioChips move selection with arrow keys and skip disabled options', async () => {
    function Harness() {
      const [v, setV] = useState<'A' | 'B' | 'C' | ''>('A');
      return <RadioChips label="Pick" options={['A', 'B', 'C'] as const} value={v} onChange={setV} disabledOptions={['B']} />;
    }
    render(<Harness />);
    screen.getByRole('radio', { name: 'A' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'C' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'C' })).toHaveFocus();
  });

  it('PendingButton is focusable, explains why, and does nothing', async () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    render(
      <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
        <PendingButton phase={3}>Confirm</PendingButton>
      </form>,
    );
    const btn = screen.getByRole('button', { name: 'Confirm' });
    expect(btn).not.toBeDisabled();
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAccessibleDescription(/available in phase 3/i);
    await userEvent.click(btn);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Dialog traps focus, closes on Escape and restores focus', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Example" footer={<button>Done</button>}>
            <input aria-label="First" />
          </Dialog>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    expect(screen.getByLabelText('First')).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
