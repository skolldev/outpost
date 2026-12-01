import { provideHttpClient } from '@angular/common/http';
import { render, screen } from '@testing-library/angular';
import { http, HttpResponse } from 'msw';

import { server } from '../../../mocks/node';
import { CHANGELOG_LAST_SEEN_KEY } from '../../core/changelog-seen';
import { ChangelogPage } from './changelog';

async function renderPage(response: () => Response) {
  server.use(http.get('*/CHANGELOG.md', response));
  return render(ChangelogPage, { providers: [provideHttpClient()] });
}

describe('ChangelogPage', () => {
  afterEach(() => localStorage.clear());

  it('renders the releases and marks the latest one as seen', async () => {
    localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, '2026-10-01');
    await renderPage(() =>
      HttpResponse.text('# Changelog\n\n## 2026-10-14\n\n### Fixed\n\n- Uptime retries.\n'),
    );

    expect(await screen.findByRole('heading', { name: '14 October 2026' })).toBeInTheDocument();
    expect(screen.getByText('Uptime retries.')).toBeInTheDocument();
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('2026-10-14');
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
