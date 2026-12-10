import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { held } from '../../../mocks/deferred';
import { provideGlobalFilters } from '../../../mocks/global-filters';
import { startAt } from '../../../mocks/initial-route';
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
  return render(TracesPage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters()],
    ...startAt(queryParams, [{ path: '', children: [] }]),
  });
}

describe('TracesPage', () => {
  it('lists traces loaded on init', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));
    await renderTraces();

    expect(await screen.findByText('/checkout')).toBeInTheDocument();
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

  it('reports a failed list instead of saying no traces match, and loads it on Try again', async () => {
    const retried = held();
    let calls = 0;
    server.use(
      http.get(`${BASE}/traces`, () =>
        calls++ === 0
          ? new HttpResponse(null, { status: 500 })
          : retried.answer(() => HttpResponse.json(page([TRACE]))),
      ),
    );
    await renderTraces();
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Couldn’t load traces.' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No traces match/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await retried.requested;
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Couldn’t load traces.' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/No traces match/)).not.toBeInTheDocument();
    retried.release();

    await retried.answered;
    expect(screen.getByText('/checkout')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Couldn’t load traces.' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the shown traces when the next page fails, and loads it on Try again', async () => {
    let failures = 1;
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        if (!new URL(request.url).searchParams.has('cursor'))
          return HttpResponse.json(page([TRACE], 'cursor-2'));
        return failures-- > 0
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(page([{ ...TRACE, id: 'txn-2', name: '/cart' }]));
      }),
    );
    await renderTraces();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Couldn’t load more traces.')).toBeInTheDocument();
    expect(screen.getByText('/checkout')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('/cart')).toBeInTheDocument();
    expect(screen.getByText('/checkout')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more traces.')).not.toBeInTheDocument();
  });

  it('names the page and its search box for assistive technology', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));
    await renderTraces();

    expect(await screen.findByRole('heading', { level: 1, name: 'Traces' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search traces' })).toBeInTheDocument();
  });

  it('shows each trace’s release, a relative start time with the full time on hover, and its error count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-01T03:00:00Z'));
    try {
      server.use(
        http.get(`${BASE}/traces`, () =>
          HttpResponse.json(
            page([TRACE, { ...TRACE, id: 'txn-2', name: '/cart', release: null, error_count: 0 }]),
          ),
        ),
      );
      await renderTraces();

      const row = (await screen.findByText('/checkout')).closest('tr')!;
      expect(within(row).getByText('shop-frontend@1.0.0')).toHaveAttribute(
        'title',
        'shop-frontend@1.0.0',
      );
      expect(within(row).getByText('3h ago')).toHaveAttribute('title', 'Jul 1, 2026, 05:30:00');
      expect(within(row).getByText('2')).toHaveAttribute('data-variant', 'error');

      const bare = screen.getByText('/cart').closest('tr')!;
      expect(within(bare).getAllByText('—')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns on the errors-only filter from its label text', async () => {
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

    await user.click(screen.getByText('With errors only'));

    await waitFor(() => expect(seen).toContain('true'));
    expect(screen.getByRole('switch', { name: 'With errors only' })).toBeChecked();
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

  it('filters by an exact transaction name and op carried in the URL', async () => {
    const seen: Record<string, string | null>[] = [];
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        seen.push({ name: params.get('name'), op: params.get('op'), no_op: params.get('no_op') });
        return HttpResponse.json(page([TRACE]));
      }),
    );

    await renderTraces({ name: 'GET /orders', op: 'http.server' });

    await waitFor(() =>
      expect(seen).toContainEqual({ name: 'GET /orders', op: 'http.server', no_op: null }),
    );
  });

  it('filters to Traces with no op when the URL says so', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/traces`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('no_op'));
        return HttpResponse.json(page([TRACE]));
      }),
    );

    await renderTraces({ name: 'GET /orders', no_op: 'true' });

    await waitFor(() => expect(seen).toContain('true'));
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

    it('shows chips for the transaction name and op', async () => {
      server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));

      await renderTraces({ name: 'GET /orders', op: 'http.server' });

      expect(await screen.findByRole('button', { name: 'Remove name filter' })).toHaveTextContent(
        'name = GET /orders',
      );
      expect(screen.getByRole('button', { name: 'Remove op filter' })).toHaveTextContent(
        'op = http.server',
      );
    });

    it('shows a chip saying the op is not set', async () => {
      server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));

      await renderTraces({ name: 'GET /orders', no_op: 'true' });

      expect(await screen.findByRole('button', { name: 'Remove no_op filter' })).toHaveTextContent(
        'op is not set',
      );
    });

    it('drops the name and op from the request when their chips are removed', async () => {
      const seen: Record<string, string | null>[] = [];
      server.use(
        http.get(`${BASE}/traces`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({ name: params.get('name'), op: params.get('op'), no_op: params.get('no_op') });
          return HttpResponse.json(page([TRACE]));
        }),
      );
      await renderTraces({ name: 'GET /orders', op: 'http.server' });
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Remove op filter' }));
      await waitFor(() =>
        expect(seen.at(-1)).toEqual({ name: 'GET /orders', op: null, no_op: null }),
      );

      await user.click(screen.getByRole('button', { name: 'Remove name filter' }));
      await waitFor(() => expect(seen.at(-1)).toEqual({ name: null, op: null, no_op: null }));
    });

    it('drops no_op from the request when its chip is removed', async () => {
      const seen: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/traces`, ({ request }) => {
          seen.push(new URL(request.url).searchParams.get('no_op'));
          return HttpResponse.json(page([TRACE]));
        }),
      );
      await renderTraces({ no_op: 'true' });
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Remove no_op filter' }));

      await waitFor(() => expect(seen.at(-1)).toBeNull());
      expect(seen).toContain('true');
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
