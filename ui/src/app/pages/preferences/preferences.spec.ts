import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { PREFERENCES_STORAGE_KEY } from '../../core/preferences';
import { PreferencesPage } from './preferences';

beforeEach(() => localStorage.clear());

function chartChoice(name: string): HTMLInputElement {
  return screen.getByRole('radio', { name: new RegExp(`^${name}`) });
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

  it('saves a choice made with the keyboard', async () => {
    await render(PreferencesPage);
    const user = userEvent.setup();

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
