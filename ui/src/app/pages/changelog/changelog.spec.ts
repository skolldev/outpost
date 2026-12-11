import { provideHttpClient } from '@angular/common/http';
import { render, screen } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { CHANGELOG_SAMPLE as sample } from '../../../../tools/changelog/fixtures/changelog-sample';
import { server } from '../../../mocks/node';
import { CHANGELOG_LAST_SEEN_KEY } from '../../core/changelog-seen';
import { ChangelogPage } from './changelog';

async function renderPage(response: () => Response) {
  server.use(http.get('*/CHANGELOG.md', response));
  return render(ChangelogPage, { providers: [provideHttpClient()] });
}

describe('ChangelogPage', () => {
  afterEach(() => localStorage.clear());

  it('renders the Outpost Versions and marks the latest one as seen', async () => {
    localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, '0.1.0');
    await renderPage(() => HttpResponse.text(sample));

    expect(
      await screen.findByRole('heading', { name: '0.2.0 — 14 October 2026' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '0.1.0 — 1 October 2026' })).toBeInTheDocument();
    expect(screen.getByText('Uptime retries a failed check before alerting.')).toBeInTheDocument();
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('0.2.0');
  });

  it('says so when nothing has been released yet', async () => {
    await renderPage(() => HttpResponse.text('# Changelog\n'));

    expect(await screen.findByText('No releases yet.')).toBeInTheDocument();
  });

  it('reports a changelog that cannot be loaded', async () => {
    await renderPage(() => new HttpResponse(null, { status: 404 }));

    expect(await screen.findByText('The changelog could not be loaded.')).toBeInTheDocument();
  });
});
