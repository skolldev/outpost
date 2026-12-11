import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { PREFERENCES_STORAGE_KEY } from '../../core/preferences';
import { PreferencesPage } from './preferences';

beforeEach(() => localStorage.clear());

function chartChoice(name: string): HTMLInputElement {
  return within(screen.getByRole('group', { name: 'Log volume chart' })).getByRole('radio', {
    name: new RegExp(`^${name}`),
  });
}

describe('PreferencesPage', () => {
  it('says the preferences apply to this browser only', async () => {
    await render(PreferencesPage);

    expect(screen.getByRole('heading', { level: 1, name: 'Preferences' })).toBeInTheDocument();
    expect(screen.getByText(/Saved in this browser only/)).toBeInTheDocument();
  });

  it('offers the Log volume chart as full, slim or hidden, with the saved choice checked', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ log_chart: 'slim' }));
    await render(PreferencesPage);

    const group = screen.getByRole('group', { name: 'Log volume chart' });
    expect(group).toHaveAccessibleDescription(/applies straight away/);
    expect(chartChoice('Full')).not.toBeChecked();
    expect(chartChoice('Slim strip')).toBeChecked();
    expect(chartChoice('Hidden')).not.toBeChecked();
    expect(chartChoice('Hidden')).toHaveAccessibleDescription(/still shows as a filter/);
  });

  it('offers Page width as centred or full width, with the saved choice checked', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ page_width: 'full' }));
    await render(PreferencesPage);

    const group = screen.getByRole('group', { name: 'Page width' });
    expect(group).toHaveAccessibleDescription(/applies straight away/);
    const centred = within(group).getByRole('radio', { name: /^Centred/ });
    const full = within(group).getByRole('radio', { name: /^Full width/ });
    expect(centred).not.toBeChecked();
    expect(full).toBeChecked();
    expect(centred).toHaveAccessibleDescription(/middle of wide screens/);
    expect(full).toHaveAccessibleDescription(/whole window/);
  });

  it('checks Centred when no page width has been saved, and saves it once chosen again', async () => {
    await render(PreferencesPage);
    const user = userEvent.setup();
    const centred = (): HTMLElement => screen.getByRole('radio', { name: /^Centred/ });
    expect(centred()).toBeChecked();

    await user.click(screen.getByText('Full width'));
    await user.click(screen.getByText('Centred'));

    expect(centred()).toBeChecked();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      page_width: 'centred',
    });
  });

  it('saves a choice made with the keyboard', async () => {
    await render(PreferencesPage);
    const user = userEvent.setup();

    await user.tab();
    await user.tab();
    expect(chartChoice('Full')).toHaveFocus();
    await user.keyboard('{ArrowDown}');

    expect(chartChoice('Slim strip')).toBeChecked();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      log_chart: 'slim',
    });
  });

  it('saves a choice made by clicking its label', async () => {
    await render(PreferencesPage);
    const user = userEvent.setup();

    await user.click(screen.getByText('Hidden'));

    expect(chartChoice('Hidden')).toBeChecked();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      log_chart: 'hidden',
    });
  });
});
