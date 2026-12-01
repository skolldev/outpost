import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { provideGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { Project, TracePage, TraceSummary } from '../../core/models';
import { TracesPage } from './traces';

const BASE = '*/api/internal';

const PROJECTS: Project[] = [
  {
    id: 1,
    slug: 'shop-frontend',
    name: 'shop-frontend',
    platform: 'javascript',
    created_at: '2026-06-01T00:00:00Z',
  },
];

const TRACE: TraceSummary = {
  id: 'txn-1',
  project_id: 1,
  environment: 'prod',
  release: 'shop-frontend@1.0.0',
  trace_id: 'trace-abc',
  name: '/checkout',
  op: 'pageload',
  start_ts: '2026-07-01T00:00:00Z',
  end_ts: '2026-07-01T00:00:00.500Z',
  duration_ms: 500,
  status: 'ok',
  span_count: 4,
  error_count: 2,
};

function page(traces: TraceSummary[], next: string | null = null): TracePage {
  return { traces, next_cursor: next };
}

async function renderTraces(queryParams: Record<string, string> = {}) {
  server.use(http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)));
  const query = Object.entries(queryParams)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return render(TracesPage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters()],
    routes: [{ path: '', children: [] }],
    initialRoute: query ? `/?${query}` : '/',
  });
}

describe('TracesPage', () => {
  it('lists traces loaded on init', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));
    await renderTraces();

    expect(await screen.findByText('/checkout')).toBeInTheDocument();
    // Error count badge is shown.
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows a legend with the project names', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));
    await renderTraces();

    await screen.findByText('/checkout');
    expect(await screen.findByText('shop-frontend')).toBeInTheDocument();
  });

  it('shows the empty state when no traces match', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([]))));
    await renderTraces();

    expect(await screen.findByText(/No traces match the current filters/)).toBeInTheDocument();
  });

  it('reloads with has_errors when the toggle is switched on', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('has_errors'));
        return HttpResponse.json(page([TRACE]));
      }),
    );
    await renderTraces();
    const user = userEvent.setup();
    await screen.findByText('/checkout');

    await user.click(screen.getByRole('switch', { name: /errors/i }));

    await waitFor(() => expect(seen).toContain('true'));
  });

  /**
   * The duration band arrives via URL from the Performance view (#162); its only control
   * here is the chip that clears it. `max_duration` bounds "typical" so it excludes cache hits.
   */
  it('filters by a duration band carried in the URL', async () => {
    const seen: Record<string, string | null>[] = [];
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        seen.push({ min: params.get('min_duration'), max: params.get('max_duration') });
        return HttpResponse.json(page([TRACE]));
      }),
    );

    await renderTraces({ min_duration: '42', max_duration: '310' });

    await waitFor(() => expect(seen).toContainEqual({ min: '42', max: '310' }));
  });

  /** A hand-edited URL is input; a bound that is not a number must not reach the server. */
  it('ignores a duration bound that is not a number', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('min_duration'));
        return HttpResponse.json(page([TRACE]));
      }),
    );

    await renderTraces({ min_duration: 'fast' });

    await screen.findByText('/checkout');
    expect(seen).toEqual([null]);
  });

  /** The Performance view's Traces links pass the group's release; the list must honour it. */
  it('filters by a release carried in the URL', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('release'));
        return HttpResponse.json(page([TRACE]));
      }),
    );

    await renderTraces({ release: 'shop-frontend@1.0.0' });

    await waitFor(() => expect(seen).toContain('shop-frontend@1.0.0'));
  });

  describe('filter chips', () => {
    it('shows a chip for each filter carried in the URL', async () => {
      server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));

      await renderTraces({
        min_duration: '1532.1999999999998',
        max_duration: '310',
        release: 'v2',
      });

      expect(
        await screen.findByRole('button', { name: 'Remove min_duration filter' }),
      ).toHaveTextContent('duration ≥ 1.53s');
      expect(screen.getByRole('button', { name: 'Remove max_duration filter' })).toHaveTextContent(
        'duration ≤ 310ms',
      );
      expect(screen.getByRole('button', { name: 'Remove release filter' })).toHaveTextContent(
        'release = v2',
      );
    });

    it('shows no chips when the URL carries no filters', async () => {
      server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));

      await renderTraces();

      await screen.findByText('/checkout');
      expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument();
    });

    it('drops a filter from the request when its chip is removed, keeping the others', async () => {
      const seen: Record<string, string | null>[] = [];
      server.use(
        http.get(`${BASE}/traces`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({
            min: params.get('min_duration'),
            max: params.get('max_duration'),
            release: params.get('release'),
          });
          return HttpResponse.json(page([TRACE]));
        }),
      );
      await renderTraces({ min_duration: '42', max_duration: '310', release: 'v2' });
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Remove min_duration filter' }));

      await waitFor(() => expect(seen.at(-1)).toEqual({ min: null, max: '310', release: 'v2' }));
      expect(
        screen.queryByRole('button', { name: 'Remove min_duration filter' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Remove max_duration filter' }),
      ).toBeInTheDocument();
    });

    it('drops the release from the request when its chip is removed', async () => {
      const seen: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/traces`, ({ request }) => {
          seen.push(new URL(request.url).searchParams.get('release'));
          return HttpResponse.json(page([TRACE]));
        }),
      );
      await renderTraces({ release: 'v2' });
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Remove release filter' }));

      await waitFor(() => expect(seen.at(-1)).toBeNull());
      expect(seen).toContain('v2');
    });
  });
});
