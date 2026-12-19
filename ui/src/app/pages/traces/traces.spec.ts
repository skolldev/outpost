import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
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

async function renderTraces(
  queryParams: Record<string, string> = {},
  filters = fakeGlobalFilters(),
) {
  server.use(http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)));
  return render(TracesPage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
    ...startAt(queryParams, [
      { path: '', children: [] },
      { path: 'traces/:id', children: [] },
    ]),
  });
}

const SECOND: TraceSummary = {
  ...TRACE,
  id: 'txn-2',
  trace_id: 'trace-def',
  name: '/cart',
  error_count: 0,
};

async function renderTwoTraces(queryParams: Record<string, string> = {}) {
  server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE, SECOND]))));
  await renderTraces(queryParams);
  await screen.findByRole('link', { name: '/checkout' });
  return userEvent.setup();
}

function traceLink(name: string): HTMLElement {
  return screen.getByRole('link', { name });
}

function errorsCell(): HTMLElement {
  const [, firstRow] = within(screen.getByRole('table')).getAllByRole('row');
  return within(firstRow).getAllByRole('cell')[4];
}

function currentUrl(): string {
  return TestBed.inject(Router).url;
}

describe('TracesPage', () => {
  it('lists traces loaded on init', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));
    await renderTraces();

    expect(await screen.findByText('/checkout')).toBeInTheDocument();
    expect(errorsCell()).toHaveTextContent(/^2 errors$/);
  });

  it('names a single error in the errors column with its unit', async () => {
    server.use(
      http.get(`${BASE}/traces`, () => HttpResponse.json(page([{ ...TRACE, error_count: 1 }]))),
    );
    await renderTraces();

    await screen.findByText('/checkout');
    expect(errorsCell()).toHaveTextContent(/^1 error$/);
  });

  it('shows a legend with the project names', async () => {
    server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([TRACE]))));
    await renderTraces();

    await screen.findByText('/checkout');
    expect(await screen.findByText('shop-frontend')).toBeInTheDocument();
  });

  describe('when no traces are shown', () => {
    const onlyUnfiltered = () =>
      http.get(`${BASE}/traces`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        return HttpResponse.json(page(params.size === 0 ? [TRACE] : []));
      });

    it('gives tracing setup advice when no trace was ever received', async () => {
      server.use(http.get(`${BASE}/traces`, () => HttpResponse.json(page([]))));
      await renderTraces();

      expect(await screen.findByRole('heading', { name: 'No traces yet.' })).toBeInTheDocument();
      expect(screen.getByText(/Enable tracing in the SDK/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Widen to/ })).not.toBeInTheDocument();
    });

    it('names a search that matched nothing, and clears it', async () => {
      server.use(onlyUnfiltered());
      await renderTraces({ query: 'zzzznomatch' }, fakeGlobalFilters({ range: 'all' }));
      const user = userEvent.setup();

      expect(
        await screen.findByRole('heading', { name: 'No traces match “zzzznomatch”.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(/ignoring case/)).toBeInTheDocument();
      expect(screen.queryByText(/Enable tracing in the SDK/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Widen to/ })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear search' }));

      expect(await screen.findByText('/checkout')).toBeInTheDocument();
    });

    it('names the filters, environments and range that matched nothing, and clears the filters', async () => {
      server.use(onlyUnfiltered());
      await renderTraces(
        { has_errors: 'true', release: 'shop-frontend@2.0.0' },
        fakeGlobalFilters({ environments: ['prod'], range: '24h' }),
      );
      const user = userEvent.setup();

      expect(
        await screen.findByRole('heading', {
          name: 'No traces with errors match the current filters in prod in the last 24 hours.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Enable tracing in the SDK/)).not.toBeInTheDocument();
      expect(screen.queryByText(/ignoring case/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show all environments' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Widen to last 7 days' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));

      await waitFor(() =>
        expect(
          screen.getByRole('heading', { name: 'No traces in prod in the last 24 hours.' }),
        ).toBeInTheDocument(),
      );
      expect(screen.getByRole('switch', { name: 'With errors only' })).not.toBeChecked();
    });

    it('says only “with errors” when that toggle alone matched nothing', async () => {
      server.use(onlyUnfiltered());
      await renderTraces({ has_errors: 'true' }, fakeGlobalFilters({ range: 'all' }));

      expect(
        await screen.findByRole('heading', { name: 'No traces with errors.' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    });

    it('gives setup advice when the selected projects never received a trace', async () => {
      server.use(
        http.get(`${BASE}/traces`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          return HttpResponse.json(page(params.size === 0 ? [TRACE] : []));
        }),
      );
      await renderTraces({}, fakeGlobalFilters({ project: [1] }));

      expect(await screen.findByRole('heading', { name: 'No traces yet.' })).toBeInTheDocument();
    });

    it('treats a search of only spaces as no search', async () => {
      server.use(onlyUnfiltered());
      await renderTraces({ query: '  ' }, fakeGlobalFilters({ range: 'all' }));

      expect(await screen.findByRole('heading', { name: 'No traces.' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      expect(screen.queryByText(/ignoring case/)).not.toBeInTheDocument();
    });

    it('offers Clear filters for a filter chip alone', async () => {
      server.use(onlyUnfiltered());
      await renderTraces({ release: 'shop-frontend@2.0.0' }, fakeGlobalFilters({ range: 'all' }));

      expect(
        await screen.findByRole('heading', { name: 'No traces match the current filters.' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    });

    it('names a search and filters that matched nothing together', async () => {
      server.use(onlyUnfiltered());
      await renderTraces(
        { query: 'cart', release: 'shop-frontend@2.0.0' },
        fakeGlobalFilters({ range: 'all' }),
      );

      expect(
        await screen.findByRole('heading', {
          name: 'No traces match “cart” and the current filters.',
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    });

    it('shows every environment and widens the range from the empty state', async () => {
      const filters = fakeGlobalFilters({ environments: ['prod'], range: '24h' });
      server.use(onlyUnfiltered());
      await renderTraces({}, filters);
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Widen to last 7 days' }));
      expect(filters.setRange).toHaveBeenCalledWith('7d');
      await user.click(screen.getByRole('button', { name: 'Show all environments' }));
      expect(filters.setEnvironments).toHaveBeenCalledWith([]);
      expect(await screen.findByText('/checkout')).toBeInTheDocument();
    });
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
    expect(screen.queryByText(/No traces/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await retried.requested;
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Couldn’t load traces.' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/No traces/)).not.toBeInTheDocument();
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

  describe('keyboard and screen reader access', () => {
    it('links each trace name to its trace, keeping the page filters', async () => {
      await renderTwoTraces({ has_errors: 'true' });

      expect(traceLink('/checkout')).toHaveAttribute('href', '/traces/trace-abc?has_errors=true');
    });

    it('names the project and says when a trace has no errors', async () => {
      await renderTwoTraces();

      const [, second] = within(screen.getByRole('table')).getAllByRole('row').slice(1);
      expect(within(second).getByRole('img', { name: 'shop-frontend' })).toBeInTheDocument();
      expect(within(second).getByText('None')).toBeInTheDocument();
    });

    it('steps down and up the rows with j and k, stopping at the ends', async () => {
      const user = await renderTwoTraces();

      await user.keyboard('j');
      expect(traceLink('/checkout')).toHaveFocus();
      await user.keyboard('jj');
      expect(traceLink('/cart')).toHaveFocus();
      await user.keyboard('kk');
      expect(traceLink('/checkout')).toHaveFocus();
    });

    it('starts from the last row when k is pressed first', async () => {
      const user = await renderTwoTraces();

      await user.keyboard('k');

      expect(traceLink('/cart')).toHaveFocus();
    });

    it('moves with the arrow keys once a row has focus', async () => {
      const user = await renderTwoTraces();

      await user.keyboard('{ArrowDown}');
      expect(document.body).toHaveFocus();

      await user.keyboard('j{ArrowDown}');
      expect(traceLink('/cart')).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(traceLink('/checkout')).toHaveFocus();
    });

    it('opens the focused trace with Enter', async () => {
      const user = await renderTwoTraces({ has_errors: 'true' });

      await user.keyboard('jj{Enter}');

      await waitFor(() => expect(currentUrl()).toBe('/traces/trace-def?has_errors=true'));
    });

    it('opens a trace from a click anywhere on its row', async () => {
      const user = await renderTwoTraces();

      const [firstOp] = within(screen.getByRole('table')).getAllByText('pageload', {
        selector: 'td',
      });
      await user.click(firstOp);

      await waitFor(() => expect(currentUrl()).toBe('/traces/trace-abc'));
    });

    it('focuses the search with / and moves to the first trace with ↓', async () => {
      const user = await renderTwoTraces();
      const search = screen.getByRole('searchbox', { name: 'Search traces' });

      await user.keyboard('/');
      expect(search).toHaveFocus();
      await user.keyboard('jk');
      expect(search).toHaveValue('jk');

      await user.keyboard('{ArrowDown}');
      expect(traceLink('/checkout')).toHaveFocus();
    });

    it('clears the search with Escape and leaves an empty search to the browser', async () => {
      const user = await renderTwoTraces();
      const search = screen.getByRole('searchbox', { name: 'Search traces' });

      await user.click(search);
      await user.keyboard('cart');
      await waitFor(() => expect(currentUrl()).toBe('/?query=cart'));
      expect(fireEvent.keyDown(search, { key: 'Escape' })).toBe(false);

      await waitFor(() => expect(search).toHaveValue(''));
      await waitFor(() => expect(currentUrl()).toBe('/'));
      expect(search).toHaveFocus();
      expect(fireEvent.keyDown(search, { key: 'Escape' })).toBe(true);
    });

    it('lists Escape for clearing the search among the shortcuts', async () => {
      const user = await renderTwoTraces();

      await user.keyboard('?');

      const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      const clear = within(dialog).getByText('Clear the search').parentElement!;
      expect(within(clear).getByText('Esc')).toBeInTheDocument();
    });

    it('leaves shortcuts held with a modifier to the browser', async () => {
      const user = await renderTwoTraces();

      await user.keyboard('{Control>}j{/Control}{Meta>}/{/Meta}');

      expect(document.body).toHaveFocus();
    });

    it('lists the shortcuts on ?', async () => {
      const user = await renderTwoTraces();

      await user.keyboard('?');

      const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      expect(within(dialog).getByText('Open the trace')).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Traces list' })).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Help' })).toBeInTheDocument();
      expect(within(dialog).getByText('Show these shortcuts')).toBeInTheDocument();
    });

    it('leaves a modified click on a trace name to the browser', async () => {
      const user = await renderTwoTraces();
      const before = currentUrl();

      await user.keyboard('{Meta>}');
      await user.click(traceLink('/checkout'));
      await user.keyboard('{/Meta}');
      await new Promise((resolve) => setTimeout(resolve));

      expect(currentUrl()).toBe(before);
    });

    it('stays on the list when a click ends a text selection in a row', async () => {
      await renderTwoTraces();
      const before = currentUrl();
      const [op] = within(screen.getByRole('table')).getAllByText('pageload', { selector: 'td' });
      window.getSelection()?.selectAllChildren(op);

      fireEvent.click(op);
      await new Promise((resolve) => setTimeout(resolve));

      window.getSelection()?.removeAllRanges();
      expect(currentUrl()).toBe(before);
    });
  });

  describe('a time window', () => {
    const WINDOW = '2026-07-01T10:00:00.000Z..2026-07-01T10:30:00.000Z';

    function recordRequests(traces: TraceSummary[]): URLSearchParams[] {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get(`${BASE}/traces`, ({ request }) => {
          requests.push(new URL(request.url).searchParams);
          return HttpResponse.json(page(traces));
        }),
      );
      return requests;
    }

    it('replaces the range and shows as a chip that clears it', async () => {
      const requests = recordRequests([TRACE]);
      await renderTraces({ window: WINDOW }, fakeGlobalFilters({ from: '2026-06-20T00:00:00Z' }));
      await screen.findByText('/checkout');

      expect(requests[0].get('from')).toBe('2026-07-01T10:00:00.000Z');
      expect(requests[0].get('to')).toBe('2026-07-01T10:30:00.000Z');
      const chip = screen.getByRole('button', { name: 'Clear the selected time window' });
      expect(chip).toHaveTextContent('Jul 1, 15:30:00 – 16:00:00');

      await userEvent.setup().click(chip);

      await waitFor(() => expect(requests.at(-1)!.get('from')).toBe('2026-06-20T00:00:00Z'));
      expect(requests.at(-1)!.has('to')).toBe(false);
      expect(
        screen.queryByRole('button', { name: 'Clear the selected time window' }),
      ).not.toBeInTheDocument();
    });

    it('sends no end for a window that is still open', async () => {
      const requests = recordRequests([TRACE]);
      await renderTraces({ window: '2026-07-01T10:00:00.000Z..' });
      await screen.findByText('/checkout');

      expect(requests[0].get('from')).toBe('2026-07-01T10:00:00.000Z');
      expect(requests[0].has('to')).toBe(false);
    });

    it('names the window that emptied the list and offers to clear it instead of widening', async () => {
      server.use(
        http.get(`${BASE}/traces`, ({ request }) =>
          HttpResponse.json(page(new URL(request.url).searchParams.has('from') ? [] : [TRACE])),
        ),
      );
      await renderTraces({ window: WINDOW });

      expect(
        await screen.findByRole('heading', { name: 'No traces in the selected time window.' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Widen to/ })).not.toBeInTheDocument();

      await userEvent.setup().click(screen.getByRole('button', { name: 'Clear time window' }));

      await waitFor(() => expect(currentUrl()).not.toContain('window='));
    });

    it('offers to widen the range when no window is set', async () => {
      server.use(
        http.get(`${BASE}/traces`, ({ request }) =>
          HttpResponse.json(page(new URL(request.url).searchParams.has('from') ? [] : [TRACE])),
        ),
      );
      await renderTraces({}, fakeGlobalFilters({ from: '2026-06-20T00:00:00Z' }));

      expect(await screen.findByRole('button', { name: /^Widen to/ })).toBeInTheDocument();
    });
  });

  describe('the lead into Performance', () => {
    function performanceLink(name: string): URL {
      const href = screen.getByRole('link', { name }).getAttribute('href') ?? '';
      return new URL(href, 'http://localhost');
    }

    it('offers the list grouped by transaction, carrying the search and Release', async () => {
      await renderTwoTraces({ query: 'check', release: 'shop@2', has_errors: 'true' });

      const link = performanceLink('Group by transaction');

      expect(link.pathname).toBe('/performance');
      expect(link.searchParams.get('query')).toBe('check');
      expect(link.searchParams.get('release')).toBe('shop@2');
      expect(link.searchParams.get('has_errors')).toBeNull();
    });

    it('opens the Transaction Group once the list is narrowed to one', async () => {
      await renderTwoTraces({ name: '/checkout', op: 'pageload', min_duration: '300' });

      const link = performanceLink('Open Transaction Group');

      expect(link.pathname).toBe('/performance/group');
      expect(link.searchParams.get('group_project')).toBe('1');
      expect(link.searchParams.get('name')).toBe('/checkout');
      expect(link.searchParams.get('op')).toBe('pageload');
      expect(link.searchParams.get('min_duration')).toBeNull();
    });

    it('opens the group with no op when the list is narrowed to Traces without one', async () => {
      await renderTwoTraces({ name: '/checkout', no_op: 'true' });

      const link = performanceLink('Open Transaction Group');

      expect(link.searchParams.get('name')).toBe('/checkout');
      expect(link.searchParams.get('op')).toBeNull();
    });

    it('searches the groups by name when no op picks one group out', async () => {
      await renderTwoTraces({ name: '/checkout' });

      const link = performanceLink('Group by transaction');

      expect(link.pathname).toBe('/performance');
      expect(link.searchParams.get('query')).toBe('/checkout');
    });

    it('cannot name one group while the Traces span more than one Project', async () => {
      server.use(
        http.get(`${BASE}/traces`, () =>
          HttpResponse.json(page([TRACE, { ...SECOND, project_id: 2 }])),
        ),
      );
      await renderTraces({ name: '/checkout', op: 'pageload' });
      await screen.findByRole('link', { name: '/cart' });

      expect(performanceLink('Group by transaction').pathname).toBe('/performance');
    });
  });
});
