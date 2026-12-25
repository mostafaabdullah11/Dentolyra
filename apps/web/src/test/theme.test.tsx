import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeSwitch } from '../components/ui/ThemeSwitch';
import { setThemeChoice, startTheme, themeChoice } from '../lib/theme';

afterEach(() => {
  localStorage.removeItem('clinic.theme');
  delete document.documentElement.dataset.theme;
});

describe('colour theme', () => {
  it('follows the device by default, remembers a choice and works with the keyboard', async () => {
    startTheme();
    expect(themeChoice()).toBe('auto');
    expect(document.documentElement.dataset.theme).toBe('light'); // jsdom reports no dark device setting

    render(<ThemeSwitch />);
    const button = screen.getByRole('button', { name: 'Colour theme' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    const menu = screen.getByRole('menu', { name: 'Colour theme' });
    const device = within(menu).getByRole('menuitemradio', { name: 'Same as this device' });
    expect(device).toHaveAttribute('aria-checked', 'true');
    expect(device).toHaveFocus();

    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('clinic.theme')).toBe('dark');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    // The menu opens on the current choice; arrows move round; Escape closes and gives the focus back.
    await userEvent.click(button);
    expect(screen.getByRole('menuitemradio', { name: 'Dark' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: 'Same as this device' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: 'Light' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(document.documentElement.dataset.theme).toBe('dark'); // Escape changes nothing

    act(() => setThemeChoice('auto'));
    expect(localStorage.getItem('clinic.theme')).toBeNull();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('prints on white paper whatever the theme', () => {
    act(() => setThemeChoice('dark'));
    startTheme();
    window.dispatchEvent(new Event('beforeprint'));
    expect(document.documentElement.dataset.theme).toBe('light');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
