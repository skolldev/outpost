import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { deferred, held } from '../../../mocks/deferred';
import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { PREFERENCES_STORAGE_KEY } from '../../core/preferences';
import {
  BASE,
  SHOP,
  LOG,
  page,
  FakeEventSource,
  latestSource,
  liveStatus,
  recordRows,
  chartHeader,
  shortcutGroups,
  timeline,
  timelineSvg,
  brush,
  captureLogWindows,
  renderLogs,
  startLive,
  SECOND,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  it('lists log records loaded on init', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();

    expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
  });

  it('says no log records arrived when the list is empty', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
    await renderLogs();

    expect(await screen.findByRole('heading', { name: /No log records/ })).toBeInTheDocument();
  });

  it('reports a failed list instead of saying no logs match, and loads it on Try again', async () => {
    const retried = held();
    let calls = 0;
    server.use(
      http.get(`${BASE}/logs`, () =>
        calls++ === 0
          ? new HttpResponse(null, { status: 500 })
          : retried.answer(() => HttpResponse.json(page([LOG]))),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Couldn’t load log records.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The Outpost server answered the log search with HTTP 500. Try again in a moment.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No log records/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await retried.requested;
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Couldn’t load log records.' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/No log records/)).not.toBeInTheDocument();
    retried.release();

    await retried.answered;
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Couldn’t load log records.' }),
    ).not.toBeInTheDocument();
  });

  it('names an HTTP 400 answer as the status the server sent', async () => {
    server.use(http.get(`${BASE}/logs`, () => new HttpResponse(null, { status: 400 })));
    await renderLogs();

    expect(
      await screen.findByText(
        'The Outpost server answered the log search with HTTP 400. Try again in a moment.',
      ),
    ).toBeInTheDocument();
  });

  it('says the server sent no response when the log search gets none', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.error()));
    await renderLogs();

    expect(
      await screen.findByText(
        'The Outpost server sent no response to the log search. Check your connection, then try again.',
      ),
    ).toBeInTheDocument();
    expect(liveStatus().textContent?.trim()).toBe('');
  });

  it('says the server’s answer couldn’t be read when it isn’t valid JSON', async () => {
    server.use(
      http.get(
        `${BASE}/logs`,
        () =>
          new HttpResponse('<html>proxy error</html>', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    await renderLogs();

    expect(
      await screen.findByText(
        'The Outpost server’s answer to the log search couldn’t be read. Try again in a moment.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps the shown logs when the next page fails, and loads it on Try again', async () => {
    let failures = 1;
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        if (!new URL(request.url).searchParams.has('cursor'))
          return HttpResponse.json(page([LOG], 'cursor-2'));
        return failures-- > 0
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(page([{ ...LOG, id: 'log-2', body: 'second page record' }]));
      }),
    );
    await renderLogs();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Couldn’t load more log records.')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('second page record')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more log records.')).not.toBeInTheDocument();
  });

  it('drops the failure report and streams records when live tail starts after a failed list', async () => {
    server.use(http.get(`${BASE}/logs`, () => new HttpResponse(null, { status: 500 })));
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Couldn’t load log records.' });

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-4', body: 'streamed after failure' });

    expect(await screen.findByText('streamed after failure')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Couldn’t load log records.' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more log records.')).not.toBeInTheDocument();
  });

  it('reloads with a level filter when a level chip is toggled', async () => {
    const seen: string[][] = [];
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.getAll('level'));
        return HttpResponse.json(page([LOG]));
      }),
    );
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');

    await user.click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(seen.some((levels) => levels.includes('error'))).toBe(true));
  });

  it('expands a row to reveal attributes and trace id', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));

    expect(await screen.findByText('cart.size')).toBeInTheDocument();
    expect(screen.getByText('trace-abc')).toBeInTheDocument();
    expect(screen.getByText('span-1')).toBeInTheDocument();
  });

  it('shows the full body in the detail row exactly as received, line breaks and indentation included', async () => {
    const body = '  Traceback (most recent call last):\n    File "app.py", line 3';
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, body }]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText(/Traceback/));

    const detailId = screen.getByRole('button', { expanded: true }).getAttribute('aria-controls');
    const detail = document.getElementById(detailId!)!;
    expect(detail.querySelector('p')?.textContent).toBe(body);
  });

  it('leaves a one-line body that fits its row out of the detail row', async () => {
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, body: 'one line\n' }]))),
    );
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('one line'));

    const detail = document.getElementById('log-detail-log-1')!;
    expect(screen.getByText('cart.size')).toBeInTheDocument();
    expect(detail.querySelector('p')).toBeNull();
  });

  it('shows a one-line body in the detail row when its row cuts it off', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();
    const rowBody = await screen.findByText('checkout failed for user');
    Object.defineProperty(rowBody, 'scrollWidth', { value: 900 });
    Object.defineProperty(rowBody, 'clientWidth', { value: 300 });

    await user.click(rowBody);

    const detail = document.getElementById('log-detail-log-1')!;
    expect(await within(detail).findByText('checkout failed for user')).toBeInTheDocument();
  });

  it('shows a one-line body in the open detail row once a resize cuts it off', async () => {
    interface Watcher {
      callback: ResizeObserverCallback;
      elements: Element[];
    }
    const watchers: Watcher[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly watcher: Watcher;
        constructor(callback: ResizeObserverCallback) {
          this.watcher = { callback, elements: [] };
          watchers.push(this.watcher);
        }
        observe(element: Element): void {
          this.watcher.elements.push(element);
        }
        unobserve(): void {
          return;
        }
        disconnect(): void {
          return;
        }
      },
    );
    try {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      const rowBody = await screen.findByText('checkout failed for user');
      await user.click(rowBody);
      const detail = document.getElementById('log-detail-log-1')!;
      expect(detail.querySelector('p')).toBeNull();

      Object.defineProperty(rowBody, 'scrollWidth', { value: 900 });
      Object.defineProperty(rowBody, 'clientWidth', { value: 300 });
      for (const watcher of watchers.filter((w) => w.elements.includes(rowBody))) {
        watcher.callback([], {} as ResizeObserver);
      }

      expect(await within(detail).findByText('checkout failed for user')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lists the record’s fields, leaving out the ones it lacks', async () => {
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json(
          page([
            LOG,
            {
              ...LOG,
              id: 'bare',
              body: 'bare record',
              trace_id: null,
              span_id: null,
              release: null,
              severity_number: null,
              attributes: {},
            },
          ]),
        ),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));
    expect(screen.getAllByRole('term').map((term) => term.textContent?.trim())).toEqual([
      'environment',
      'trace_id',
      'span_id',
      'release',
      'severity_number',
      'cart.size',
    ]);
    expect(screen.getAllByRole('definition')[4]).toHaveTextContent('17 (OpenTelemetry, 1–24)');
    await user.click(screen.getAllByText('checkout failed for user')[0]);

    await user.click(screen.getByText('bare record'));
    expect(screen.getAllByRole('term').map((term) => term.textContent?.trim())).toEqual([
      'environment',
    ]);
    expect(screen.queryByRole('button', { name: /^Filter logs by/ })).not.toBeInTheDocument();
  });

  it('lists SDK attributes after the others, leaving out an SDK release or environment that repeats the record’s', async () => {
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json(
          page([
            {
              ...LOG,
              trace_id: null,
              span_id: null,
              severity_number: null,
              attributes: {
                'sentry.sdk.name': 'sentry.python',
                'sentry.release': 'shop@1.0.0',
                'logger.name': 'checkout',
                'sentry.environment': 'prod',
                'cart.size': 3,
              },
            },
            {
              ...SECOND,
              trace_id: null,
              span_id: null,
              severity_number: null,
              attributes: { 'sentry.release': 'shop@0.9.0', 'sentry.environment': 'staging' },
            },
          ]),
        ),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();
    const terms = () => screen.getAllByRole('term').map((term) => term.textContent?.trim());

    await user.click(await screen.findByText('checkout failed for user'));
    expect(terms()).toEqual([
      'environment',
      'release',
      'logger.name',
      'cart.size',
      'sentry.sdk.name',
    ]);
    await user.click(screen.getByText('checkout failed for user'));

    await user.click(screen.getByText('payment declined'));
    expect(terms()).toEqual(['environment', 'release', 'sentry.release', 'sentry.environment']);
  });

  it('keeps an attribute that only shares its value with the release or environment, and shows objects as JSON without a filter', async () => {
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json(
          page([
            {
              ...LOG,
              attributes: {
                'service.version': 'shop@1.0.0',
                'deployment.environment': 'prod',
                ctx: { nested: true },
              },
            },
          ]),
        ),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));

    expect(screen.getAllByRole('term').map((term) => term.textContent?.trim())).toEqual(
      expect.arrayContaining(['service.version', 'deployment.environment']),
    );
    expect(screen.getByText('{"nested":true}')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Filter logs by ctx = / }),
    ).not.toBeInTheDocument();
  });

  it('shows values as plain text and filters only from each value’s own control', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));

    for (const value of ['trace-abc', 'span-1', 'shop@1.0.0', '3']) {
      expect(screen.queryByRole('button', { name: value })).not.toBeInTheDocument();
    }
    expect(
      screen
        .getAllByRole('button', { name: /^Filter logs by / })
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Filter logs by trace_id = trace-abc',
      'Filter logs by release = shop@1.0.0',
      'Filter logs by cart.size = 3',
    ]);
  });

  it('asks the list for nothing while live tail streams, even when a filter changes', async () => {
    let listRequests = 0;
    server.use(
      http.get(`${BASE}/logs`, () => {
        listRequests++;
        return HttpResponse.json(page([LOG]));
      }),
    );
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    const before = listRequests;

    await user.click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(listRequests).toBe(before);
  });

  it('keeps already-fetched rows when entering live and prepends streamed records', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();

    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-2', body: 'streamed while live' });
    expect(await screen.findByText('streamed while live')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
  });

  it('clears the stale buffer and reconnects when a filter changes while live', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-3', body: 'streamed under old filter' });
    expect(await screen.findByText('streamed under old filter')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(FakeEventSource.instances[1].url).toContain('level=error');
    await waitFor(() =>
      expect(screen.queryByText('streamed under old filter')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Waiting for new log records…')).toBeInTheDocument();
    expect(recordRows()).toHaveLength(0);
  });

  it('narrows the stream to the bucket that was clicked', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');

    await brush(container, 100);

    await waitFor(() =>
      expect(windows).toContainEqual({
        from: '2026-07-01T00:10:00.000Z',
        to: '2026-07-01T00:11:00.000Z',
      }),
    );
  });

  it('selects the whole dragged span, snapped to bucket edges', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');

    await brush(container, 100, 200);

    await waitFor(() =>
      expect(windows).toContainEqual({
        from: '2026-07-01T00:10:00.000Z',
        to: '2026-07-01T00:21:00.000Z',
      }),
    );
  });

  it('does not feed the selection back into the chart request', async () => {
    const chartRequests: { from: string | null; to: string | null }[] = [];
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      http.get(`${BASE}/logs/timeline`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        chartRequests.push({ from: params.get('from'), to: params.get('to') });
        return HttpResponse.json(timeline());
      }),
    );
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');
    const before = chartRequests.length;

    await brush(container, 100);

    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());
    expect(before).toBeGreaterThan(0);
    expect(chartRequests).toHaveLength(before);
    expect(chartRequests.every((request) => request.to === null)).toBe(true);
  });

  it('keeps the chart mounted when the selection changes', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');
    const svg = await timelineSvg(container);

    await brush(container, 100);

    await waitFor(() => expect(windows.at(-1)?.to).toBe('2026-07-01T00:11:00.000Z'));
    expect(container.querySelector('app-log-timeline svg')).toBe(svg);
  });

  it('keeps the chart drawn while a filter change refetches it', async () => {
    const refetch = deferred();
    let requests = 0;
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      http.get(`${BASE}/logs/timeline`, async () => {
        if (++requests > 1) await refetch.promise;
        return HttpResponse.json(timeline());
      }),
    );
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');
    const svg = await timelineSvg(container);

    await userEvent.setup().click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(requests).toBe(2));
    expect(container.querySelector('app-log-timeline svg')).toBe(svg);
    refetch.resolve();
  });

  it('sets the selection aside while live and applies it again when live stops', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await brush(container, 100);
    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());

    await startLive();

    expect(latestSource().url).not.toContain('to=');
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    expect(container.querySelector('app-log-timeline svg')).toBeNull();

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));

    expect(await screen.findByTitle('Clear the selected time window')).toBeVisible();
    await waitFor(() => expect(windows.at(-1)?.to).toBe('2026-07-01T00:11:00.000Z'));
  });

  it.each([
    ['Project', (filters: ReturnType<typeof fakeGlobalFilters>) => filters.project.set([2])],
    [
      'Environment',
      (filters: ReturnType<typeof fakeGlobalFilters>) => filters.environments.set(['staging']),
    ],
    ['time range', (filters: ReturnType<typeof fakeGlobalFilters>) => filters.range.set('24h')],
  ])('clears the selected window when the %s changes', async (_, change) => {
    const windows = captureLogWindows();
    const filters = fakeGlobalFilters();
    await renderLogs({
      filters,
      queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
    });
    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());

    change(filters);

    await waitFor(() => expect(TestBed.inject(Router).url).not.toContain('window='));
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    await waitFor(() => expect(windows.at(-1)?.to).toBeNull());
  });

  it('offers no window chip while no window is selected', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    const { container } = await renderLogs();
    await timelineSvg(container);

    expect(
      screen.queryByRole('button', { name: 'Clear the selected time window' }),
    ).not.toBeInTheDocument();
  });

  it('shows a selected window once, among the filter chips beside the search box, while the chart is drawn', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    const { container } = await renderLogs({
      queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
    });
    await timelineSvg(container);

    const chips = screen.getAllByRole('button', { name: 'Clear the selected time window' });
    expect(chips).toHaveLength(1);
    expect(
      within(chartHeader()).queryByRole('button', { name: 'Clear the selected time window' }),
    ).toBeNull();
    const filterCluster = screen.getByRole('searchbox', { name: 'Search log body' }).parentElement!
      .parentElement!;
    expect(filterCluster).toContainElement(chips[0]);
  });

  it('restores the unbrushed window when the selection is cleared', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await brush(container, 100);
    const chip = await screen.findByTitle('Clear the selected time window');

    await user.click(chip);

    await waitFor(() => expect(windows.at(-1)?.to).toBeNull());
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
  });
});

describe('LogsPage Log volume chart preference', () => {
  const WINDOW = '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z';

  function saveChartDisplay(display: string): void {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ log_chart: display }));
  }

  function savedChartDisplay(): string | undefined {
    return JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}').log_chart;
  }

  function chartCard(container: Element): HTMLElement | null {
    return container.querySelector<HTMLElement>('[data-log-chart]');
  }

  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
      http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP])),
    );
  });

  afterEach(() => localStorage.removeItem(PREFERENCES_STORAGE_KEY));

  it('draws the full chart when nothing is saved', async () => {
    const { container } = await renderLogs();
    await timelineSvg(container);

    expect(chartCard(container)).toHaveAttribute('data-display', 'full');
    expect(screen.getByRole('slider', { name: 'Log volume by level' })).toHaveClass('h-16');
  });

  it('draws a slim strip when that is the saved preference', async () => {
    saveChartDisplay('slim');
    const { container } = await renderLogs();
    await timelineSvg(container);

    expect(chartCard(container)).toHaveAttribute('data-display', 'slim');
    expect(screen.getByRole('slider', { name: 'Log volume by level' })).toHaveClass('h-6');
  });

  it('leaves the chart out when it is hidden, and drops its keyboard shortcuts from help', async () => {
    saveChartDisplay('hidden');
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');

    expect(container.querySelector('app-log-timeline')).toBeNull();
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    await userEvent.setup().keyboard('?');
    const dialog = await screen.findByRole('dialog');
    expect(shortcutGroups(dialog)).not.toContain(expect.stringMatching(/volume|timeline/i));
  });

  it('shows a selected window as a toolbar chip while the chart is hidden, and clears it', async () => {
    saveChartDisplay('hidden');
    const windows: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        windows.push(new URL(request.url).searchParams.get('to'));
        return HttpResponse.json(page([LOG]));
      }),
    );
    await renderLogs({ queryParams: { window: WINDOW } });
    await screen.findByText('checkout failed for user');
    expect(windows).toEqual(['2026-07-01T00:11:00.000Z']);

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Clear the selected time window' }));

    await waitFor(() => expect(windows.at(-1)).toBeNull());
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
  });

  it('collapses the chart to a strip and expands it again, saving each choice', async () => {
    const { container } = await renderLogs();
    await timelineSvg(container);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Collapse the volume chart to a strip' }));

    expect(chartCard(container)).toHaveAttribute('data-display', 'slim');
    expect(savedChartDisplay()).toBe('slim');

    await user.click(screen.getByRole('button', { name: 'Expand the volume chart' }));

    expect(chartCard(container)).toHaveAttribute('data-display', 'full');
    expect(savedChartDisplay()).toBe('full');
  });
});
