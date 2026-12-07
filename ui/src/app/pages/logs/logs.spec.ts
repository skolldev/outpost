import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter, Router } from '@angular/router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import {
  FakeGlobalFilters,
  fakeGlobalFilters,
  provideGlobalFilters,
} from '../../../mocks/global-filters';
import { deferred, held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { LogPage, LogRecord, LogTimeline, TraceDetail, TraceError } from '../../core/models';
import { Session } from '../../core/session';
import { LogsPage } from './logs';

const BASE = '*/api/internal';

const LOG: LogRecord = {
  id: 'log-1',
  project_id: 1,
  environment: 'prod',
  timestamp: '2026-07-01T00:00:00Z',
  trace_id: 'trace-abc',
  span_id: 'span-1',
  level: 'error',
  severity_number: 17,
  body: 'checkout failed for user',
  attributes: { 'cart.size': 3 },
  release: 'shop@1.0.0',
};

function page(logs: LogRecord[], next: string | null = null): LogPage {
  return { logs, next_cursor: next };
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  emit(record: LogRecord): void {
    this.onmessage?.({ data: JSON.stringify(record) } as MessageEvent<string>);
  }
  close(): void {
    this.closed = true;
  }
}

const TIMELINE_FROM = '2026-07-01T00:00:00.000Z';

function timeline(): LogTimeline {
  return {
    from: TIMELINE_FROM,
    to: '2026-07-01T01:00:00.000Z',
    bucket_seconds: 60,
    buckets: [{ start: '2026-07-01T00:10:00.000Z', counts: { error: 2, info: 5 } }],
  };
}

async function timelineSvg(container: Element): Promise<Element> {
  return waitFor(() => {
    const svg = container.querySelector('svg');
    if (!svg) throw new Error('no timeline rendered');
    return svg;
  });
}

async function brush(container: Element, clientX: number, toClientX = clientX): Promise<void> {
  const svg = await timelineSvg(container);
  svg.getBoundingClientRect = () => ({ left: 0, width: 600 }) as DOMRect;
  fireEvent.pointerDown(svg, { clientX });
  fireEvent.pointerMove(svg, { clientX: toClientX });
  fireEvent.pointerUp(svg, { clientX: toClientX });
}

function captureLogWindows(): { from: string | null; to: string | null }[] {
  const windows: { from: string | null; to: string | null }[] = [];
  server.use(
    http.get(`${BASE}/logs`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      windows.push({ from: params.get('from'), to: params.get('to') });
      return HttpResponse.json(page([LOG]));
    }),
  );
  return windows;
}

async function renderLogs(
  options: { filters?: FakeGlobalFilters; role?: 'admin' | 'member'; queryParams?: Params } = {},
) {
  return render(LogsPage, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      provideGlobalFilters(options.filters),
      { provide: Session, useValue: { isAdmin: () => options.role === 'admin' } },
    ],
    ...(options.queryParams ? startAt(options.queryParams, [{ path: '', children: [] }]) : {}),
  });
}

function traceError(overrides: Partial<TraceError>): TraceError {
  return {
    id: 'evt-1',
    project_id: 1,
    issue_id: 7,
    environment: 'prod',
    timestamp: '2026-07-01T00:00:00Z',
    span_id: 'span-1',
    level: 'error',
    message: 'order 4711 has no customer',
    exception_type: 'IllegalStateException',
    ...overrides,
  };
}

function traceWith(errors: TraceError[]): TraceDetail {
  return { trace_id: 'trace-abc', transactions: [], spans: [], errors, logs: [] };
}

function answerTrace(trace: TraceDetail | 404): void {
  server.use(
    http.get(`${BASE}/traces/:id`, () =>
      trace === 404 ? new HttpResponse(null, { status: 404 }) : HttpResponse.json(trace),
    ),
  );
}

async function expandAndFindRelated(body = 'checkout failed for user'): Promise<HTMLElement> {
  await userEvent.setup().click(await screen.findByText(body));
  return screen.findByRole('navigation', { name: 'Related' });
}

describe('LogsPage', () => {
  const realEventSource = globalThis.EventSource;

  beforeEach(() => {
    FakeEventSource.instances = [];
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    server.use(http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())));
    answerTrace(traceWith([]));
  });

  afterEach(() => {
    globalThis.EventSource = realEventSource;
  });

  it('lists log records loaded on init', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();

    expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
  });

  it('says no log records arrived when the list is empty', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
    await renderLogs();

    expect(await screen.findByText(/No log records/)).toBeInTheDocument();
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

    expect(await screen.findByRole('heading', { name: 'Couldn’t load logs.' })).toBeInTheDocument();
    expect(screen.queryByText(/No log records/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await retried.requested;
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Couldn’t load logs.' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/No log records/)).not.toBeInTheDocument();
    retried.release();

    await retried.answered;
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Couldn’t load logs.' })).not.toBeInTheDocument();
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

    expect(await screen.findByText('Couldn’t load more logs.')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('second page record')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more logs.')).not.toBeInTheDocument();
  });

  it('drops the failure report and streams records when live tail starts after a failed list', async () => {
    server.use(http.get(`${BASE}/logs`, () => new HttpResponse(null, { status: 500 })));
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Couldn’t load logs.' });

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-4', body: 'streamed after failure' });

    expect(await screen.findByText('streamed after failure')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Couldn’t load logs.' })).not.toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more logs.')).not.toBeInTheDocument();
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
      'trace_id',
      'span_id',
      'release',
      'severity',
      'cart.size',
    ]);
    expect(screen.getAllByRole('definition')[3]).toHaveTextContent('17');
    await user.click(screen.getAllByText('checkout failed for user')[0]);

    await user.click(screen.getByText('bare record'));
    expect(screen.queryAllByRole('term')).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Filter logs by/ })).not.toBeInTheDocument();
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
    expect(container.querySelector('svg')).toBe(svg);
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
    expect(container.querySelector('svg')).toBe(svg);
    refetch.resolve();
  });

  it('drops the selection when live tail is switched on', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    const { container } = await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await brush(container, 100);
    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(FakeEventSource.instances[0].url).not.toContain('to=');
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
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

  describe('attribute filters', () => {
    function captureFilterParams(): {
      attr: string[];
      traceId: string | null;
      release: string | null;
    }[] {
      const seen: { attr: string[]; traceId: string | null; release: string | null }[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({
            attr: params.getAll('attr'),
            traceId: params.get('trace_id'),
            release: params.get('release'),
          });
          return HttpResponse.json(page([LOG]));
        }),
      );
      return seen;
    }

    async function addFilter(key: string, value: string): Promise<void> {
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.type(screen.getByRole('combobox', { name: 'Filter key' }), key);
      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), `${value}{Enter}`);
    }

    it('reloads with an attribute filter built from a key and a value', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('user.id', '42');

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=42']));
      expect(screen.getByRole('button', { name: 'Remove user.id filter' })).toHaveTextContent(
        'user.id = 42',
      );
    });

    it('filters by an attribute clicked in an expanded row', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(await screen.findByRole('button', { name: 'Filter logs by cart.size = 3' }));

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['cart.size=3']));
      expect(screen.getByRole('button', { name: 'Remove cart.size filter' })).toBeInTheDocument();
    });

    it('sends trace_id and release as their own params, not as attributes', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(
        await screen.findByRole('button', { name: 'Filter logs by release = shop@1.0.0' }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Filter logs by trace_id = trace-abc' }),
      );

      await waitFor(() =>
        expect(seen.at(-1)).toEqual({ attr: [], traceId: 'trace-abc', release: 'shop@1.0.0' }),
      );
      expect(screen.getByRole('button', { name: 'Remove release filter' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove trace_id filter' })).toBeInTheDocument();
    });

    it('replaces the value when a second filter names the same key', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('user.id', '42');
      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=42']));
      await addFilter('user.id', '43');

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=43']));
      expect(screen.getAllByRole('button', { name: 'Remove user.id filter' })).toHaveLength(1);
    });

    it('keeps other filters when one chip is removed', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await addFilter('user.id', '42');
      await addFilter('server.address', 'api-1');
      await waitFor(() => expect(seen.at(-1)?.attr).toHaveLength(2));

      await user.click(screen.getByRole('button', { name: 'Remove user.id filter' }));

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['server.address=api-1']));
      expect(
        screen.queryByRole('button', { name: 'Remove user.id filter' }),
      ).not.toBeInTheDocument();
    });

    it('carries the filters into the live tail', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await addFilter('user.id', '42');
      await screen.findByRole('button', { name: 'Remove user.id filter' });

      await user.click(screen.getByRole('switch', { name: 'Live tail' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      const params = new URL(FakeEventSource.instances[0].url, 'http://localhost').searchParams;
      expect(params.getAll('attr')).toEqual(['user.id=42']);
    });

    it('suggests keys and values from the loaded records', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(
            page([
              {
                ...LOG,
                id: 'a',
                attributes: {
                  'user.id': 'u-1',
                  'server.address': 'api-1',
                  'sentry.sdk.name': 'sentry.javascript.angular',
                  'sentry.release': 'shop@1.0.0',
                },
              },
              {
                ...LOG,
                id: 'b',
                attributes: {
                  'server.address': 'api-2',
                  'sentry.environment': 'prod',
                  ctx: { nested: true },
                },
              },
            ]),
          ),
        ),
      );
      const { container } = await renderLogs();
      const user = userEvent.setup();
      await screen.findAllByText('checkout failed for user');
      const options = (list: string) =>
        [...container.querySelectorAll(`#${list} option`)].map(
          (option) => (option as HTMLOptionElement).value,
        );

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      expect(options('log-filter-keys')).toEqual([
        'trace_id',
        'release',
        'server.address',
        'user.id',
        'sentry.sdk.name',
      ]);

      await user.type(screen.getByRole('combobox', { name: 'Filter key' }), 'server.address');
      expect(options('log-filter-values')).toEqual(['api-1', 'api-2']);
    });

    it('says how values are matched when attribute filters leave nothing', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });
      expect(
        screen.queryByText('Filter values match exactly, including case.'),
      ).not.toBeInTheDocument();

      await addFilter('user.id', '42');

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match the current filters in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.getByText('Filter values match exactly, including case.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    });

    it('clears every level and value filter at once from the empty state', async () => {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          requests.push(new URL(request.url).searchParams);
          return HttpResponse.json(page([]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });
      await user.click(screen.getByRole('button', { name: 'error' }));
      await addFilter('trace_id', 't-1');
      await addFilter('release', 'shop@2');
      await addFilter('user.id', '42');
      await waitFor(() => expect(requests.at(-1)?.getAll('attr')).toEqual(['user.id=42']));
      expect(requests.at(-1)?.get('trace_id')).toBe('t-1');
      expect(requests.at(-1)?.get('release')).toBe('shop@2');
      expect(requests.at(-1)?.getAll('level')).toEqual(['error']);

      await user.click(screen.getByRole('button', { name: 'Clear filters' }));

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      const last = requests.at(-1)!;
      expect(last.getAll('level')).toEqual([]);
      expect(last.get('trace_id')).toBeNull();
      expect(last.get('release')).toBeNull();
      expect(last.getAll('attr')).toEqual([]);
    });

    it('keeps the surrounding whitespace of a clicked value', async () => {
      const attrs: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          attrs.push(new URL(request.url).searchParams.getAll('attr'));
          return HttpResponse.json(page([{ ...LOG, attributes: { note: ' padded ' } }]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(await screen.findByRole('button', { name: /^Filter logs by note =/ }));

      await waitFor(() => expect(attrs.at(-1)).toEqual(['note= padded ']));
    });

    it('refuses a key containing "="', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('a=b', 'c');

      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
      expect(seen.every((request) => request.attr.length === 0)).toBe(true);
    });
  });

  describe('the Related line of an expanded record', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    });

    it('opens the trace with the record’s span selected', async () => {
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?span=span-1',
      );
    });

    it('opens the trace without a span when the record names none', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, span_id: null }]))),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc',
      );
    });

    it('says only log records arrived instead of linking a trace Outpost does not have', async () => {
      answerTrace(404);
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(
        await within(related).findByText('Only log records arrived for this trace.'),
      ).toBeInTheDocument();
      expect(within(related).queryByRole('link', { name: 'Trace →' })).not.toBeInTheDocument();
    });

    it('links the trace only once Outpost says it has it', async () => {
      const lookup = held();
      server.use(
        http.get(`${BASE}/traces/:id`, () => lookup.answer(() => HttpResponse.json(traceWith([])))),
      );
      await renderLogs();

      const related = await expandAndFindRelated();
      await lookup.requested;
      expect(within(related).queryByRole('link', { name: 'Trace →' })).not.toBeInTheDocument();
      lookup.release();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toBeInTheDocument();
    });

    it('still links the trace when looking it up fails', async () => {
      server.use(http.get(`${BASE}/traces/:id`, () => new HttpResponse(null, { status: 500 })));
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toBeInTheDocument();
      expect(within(related).queryByText(/Only log records arrived/)).not.toBeInTheDocument();
    });

    it('lists all the trace’s logs, dropping the level and search filters', async () => {
      await renderLogs({ queryParams: { level: 'error', q: 'checkout' } });

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Logs in this trace →' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc',
      );
    });

    it('opens the record’s context in its Project and Environment Name', async () => {
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Context ±30 s →' })).toHaveAttribute(
        'href',
        '/logs?project=1&environment=prod&context=log-1&at=2026-07-01T00:00:00Z',
      );
    });

    it('opens the Release in its Project', async () => {
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Release shop@1.0.0 →' })).toHaveAttribute(
        'href',
        '/releases?project=1&release=shop@1.0.0',
      );
    });

    it('links each Issue with an error in the same trace once, marking the record’s own span', async () => {
      answerTrace(
        traceWith([
          traceError({ id: 'e1', issue_id: 7, span_id: 'span-9' }),
          traceError({
            id: 'e2',
            issue_id: 9,
            span_id: 'span-2',
            exception_type: null,
            message: 'timed out',
          }),
          traceError({ id: 'e3', issue_id: 7, span_id: 'span-1' }),
        ]),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      const issues = await within(related).findAllByRole('link', { name: /^Issue / });
      expect(issues.map((link) => link.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
        'Issue IllegalStateException (same span) →',
        'Issue timed out →',
      ]);
      expect(issues.map((link) => link.getAttribute('href'))).toEqual(['/issues/7', '/issues/9']);
    });

    it.each([
      ['the first', ['span-1', 'span-9']],
      ['a later', ['span-9', 'span-1']],
    ])('marks an Issue as the same span when %s of its errors is on it', async (_, spans) => {
      answerTrace(
        traceWith(
          spans.map((spanId, n) => traceError({ id: `e${n}`, issue_id: 7, span_id: spanId })),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: /^Issue / })).toHaveAccessibleName(
        'Issue IllegalStateException (same span) →',
      );
    });

    it('marks no Issue as the same span when the record names no span', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, span_id: null }]))),
      );
      answerTrace(traceWith([traceError({ span_id: null })]));
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: /^Issue / })).toHaveAccessibleName(
        'Issue IllegalStateException →',
      );
    });

    it.each([2, 3])('leaves nothing to the trace with %i Issues', async (count) => {
      answerTrace(
        traceWith(
          Array.from({ length: count }, (_, n) =>
            traceError({ id: `e${n}`, issue_id: n, span_id: null, exception_type: `Error${n}` }),
          ),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findAllByRole('link', { name: /^Issue / })).toHaveLength(count);
      expect(
        within(related).queryByRole('link', { name: /more in the trace/ }),
      ).not.toBeInTheDocument();
    });

    it('names an Issue by its number when its error carries no type or message', async () => {
      answerTrace(
        traceWith([
          traceError({ issue_id: 42, span_id: null, exception_type: null, message: null }),
        ]),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: /^Issue / })).toHaveAccessibleName(
        'Issue #42 →',
      );
    });

    it('offers no Release link for a record without one', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, release: null }]))),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toBeInTheDocument();
      expect(within(related).queryByRole('link', { name: /^Release/ })).not.toBeInTheDocument();
    });

    it('links three Issues and leaves the rest to the trace', async () => {
      answerTrace(
        traceWith(
          [1, 2, 3, 4, 5].map((n) =>
            traceError({ id: `e${n}`, issue_id: n, span_id: null, exception_type: `Error${n}` }),
          ),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findAllByRole('link', { name: /^Issue / })).toHaveLength(3);
      expect(within(related).getByRole('link', { name: '+2 more in the trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?span=span-1',
      );
    });

    it('offers only the context and the Release for a record outside any trace', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(page([{ ...LOG, trace_id: null, span_id: null }])),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(
        within(related)
          .getAllByRole('link')
          .map((link) => link.textContent?.replace(/\s+/g, ' ').trim()),
      ).toEqual(['Context ±30 s →', 'Release shop@1.0.0 →']);
    });
  });

  describe('the selected window’s badge', () => {
    function local(day: number, h: number, m: number, sec: number, ms = 0): string {
      return new Date(2026, 6, day, h, m, sec, ms).toISOString();
    }

    async function badgeFor(from: string, to: string): Promise<string> {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ queryParams: { window: `${from}..${to}` } });
      const badge = await screen.findByRole('button', { name: 'Clear the selected time window' });
      return badge.textContent!.replace(/\s+/g, ' ').replace('✕', '').trim();
    }

    it('shows seconds, and the date once', async () => {
      expect(await badgeFor(local(1, 13, 24, 7), local(1, 13, 25, 7))).toBe(
        'Jul 1, 13:24:07 – 13:25:07',
      );
    });

    it('shows milliseconds when the window is under a minute', async () => {
      expect(await badgeFor(local(1, 13, 24, 7, 412), local(1, 13, 24, 7, 413))).toBe(
        'Jul 1, 13:24:07.412 – 13:24:07.413',
      );
    });

    it('names both dates when the window crosses midnight', async () => {
      expect(await badgeFor(local(1, 23, 59, 0), local(2, 0, 10, 0))).toBe(
        'Jul 1, 23:59:00 – Jul 2, 00:10:00',
      );
    });
  });

  describe('context around a target record', () => {
    const AT = new Date(2026, 6, 1, 13, 24, 7, 412);
    const iso = (offsetMs: number) => new Date(AT.getTime() + offsetMs).toISOString();
    const TARGET: LogRecord = {
      ...LOG,
      id: 'target',
      timestamp: AT.toISOString(),
      body: 'the target',
    };
    const record = (id: string, offsetMs: number, extra: Partial<LogRecord> = {}): LogRecord => ({
      ...LOG,
      id,
      timestamp: iso(offsetMs),
      body: id,
      trace_id: `trace-of-${id}`,
      ...extra,
    });

    interface Seen {
      scope?: string;
      order: string | null;
      from: string | null;
      to: string | null;
      cursor: string | null;
      filters: string[];
    }

    function answerContext(
      newer: LogPage,
      older: LogPage,
      more: { newer?: LogPage; older?: LogPage } = {},
    ): Seen[] {
      const seen: Seen[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({
            scope: `${params.getAll('project').join()}/${params.getAll('environment').join()}`,
            order: params.get('order'),
            from: params.get('from'),
            to: params.get('to'),
            cursor: params.get('cursor'),
            filters: ['level', 'query', 'attr', 'trace_id', 'release'].filter((key) =>
              params.has(key),
            ),
          });
          const asc = params.get('order') === 'asc';
          if (params.has('cursor'))
            return HttpResponse.json((asc ? more.newer : more.older) ?? page([]));
          return HttpResponse.json(asc ? newer : older);
        }),
      );
      return seen;
    }

    async function renderContext(extra: Params = {}) {
      return renderLogs({
        queryParams: { context: 'target', at: AT.toISOString(), ...extra },
        filters: fakeGlobalFilters({ project: [1], environments: ['prod'] }),
      });
    }

    function bodies(): string[] {
      return within(screen.getByRole('table'))
        .getAllByRole('row')
        .map((row) => row.querySelectorAll('td'))
        .filter((cells) => cells.length === 4)
        .map((cells) => cells[3].textContent?.trim() ?? '');
    }

    it('loads both sides of the target with the page filters off', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'error', q: 'boom', attr: 'user.id=1', trace_id: 'other' });

      await screen.findByRole('navigation', { name: 'Related' });
      expect(seen).toContainEqual({
        scope: '1/prod',
        order: null,
        from: iso(-30_000),
        to: iso(1),
        cursor: null,
        filters: [],
      });
      expect(seen).toContainEqual({
        scope: '1/prod',
        order: 'asc',
        from: iso(1),
        to: iso(30_000),
        cursor: null,
        filters: [],
      });
    });

    it('widens to the padding the URL names', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ pad: '120' });

      await screen.findByRole('navigation', { name: 'Related' });
      expect(seen.map(({ from, to }) => [from, to])).toEqual(
        expect.arrayContaining([
          [iso(-120_000), iso(1)],
          [iso(1), iso(120_000)],
        ]),
      );
    });

    it('shows newer records above the target and older below, the target current and expanded', async () => {
      answerContext(
        page([record('newer-1', 1000), record('newer-2', 2000)]),
        page([TARGET, record('older-1', -1000)]),
      );
      await renderContext();

      await screen.findByText('newer-2');
      expect(bodies()).toEqual(['newer-2', 'newer-1', 'the target', 'older-1']);
      const current = screen
        .getAllByRole('row')
        .filter((row) => row.getAttribute('aria-current') === 'true');
      expect(current).toHaveLength(1);
      expect(current[0]).toHaveTextContent('the target');
      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).queryByRole('link', { name: /^Context/ })).not.toBeInTheDocument();
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
    });

    it('says it is a context view and offers to widen it, open the window in the full list or leave', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('±30 s around Jul 1, 13:24:07.412');
      const at = AT.toISOString();
      expect(within(bar).getByRole('link', { name: 'Widen to ±2 min' })).toHaveAttribute(
        'href',
        `/logs?project=1&environment=prod&context=target&at=${at}&pad=120`,
      );
      expect(within(bar).getByRole('link', { name: 'Widen to ±10 min' })).toHaveAttribute(
        'href',
        `/logs?project=1&environment=prod&context=target&at=${at}&pad=600`,
      );
      expect(within(bar).getByRole('link', { name: 'Open in full list' })).toHaveAttribute(
        'href',
        `/logs?project=1&environment=prod&window=${iso(-30_000)}..${iso(30_000)}`,
      );
      expect(within(bar).getByRole('link', { name: 'Leave context' })).toHaveAttribute(
        'href',
        '/logs?project=1&environment=prod',
      );
    });

    it('offers no wider context at ±10 min', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ pad: '600' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('±10 min around');
      expect(within(bar).queryByRole('link', { name: /^Widen/ })).not.toBeInTheDocument();
    });

    it('replaces the filter toolbar, the chart and live tail', async () => {
      let timelines = 0;
      server.use(
        http.get(`${BASE}/logs/timeline`, () => {
          timelines++;
          return HttpResponse.json(timeline());
        }),
      );
      answerContext(page([]), page([TARGET]));
      await renderContext();

      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.queryByRole('switch', { name: 'Live tail' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add filter' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'error' })).not.toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Search log body…')).not.toBeInTheDocument();
      expect(timelines).toBe(0);
    });

    it('loads newer records from the top and older ones from the bottom', async () => {
      const seen = answerContext(
        page([record('newer-1', 1000)], 'newer-cursor'),
        page([TARGET], 'older-cursor'),
        {
          newer: page([record('newer-2', 2000)]),
          older: page([record('older-1', -1000)]),
        },
      );
      await renderContext();
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Load newer' }));
      await screen.findByText('newer-2');
      await user.click(screen.getByRole('button', { name: 'Load older' }));
      await screen.findByText('older-1');

      expect(
        seen.filter((request) => request.cursor).map(({ order, cursor }) => [order, cursor]),
      ).toEqual([
        ['asc', 'newer-cursor'],
        [null, 'older-cursor'],
      ]);
      expect(bodies()).toEqual(['newer-2', 'newer-1', 'the target', 'older-1']);
      expect(
        screen.queryByRole('button', { name: /^Load (newer|older)$/ }),
      ).not.toBeInTheDocument();
    });

    it('marks the other records of the target’s trace', async () => {
      answerContext(
        page([record('same-trace', 1000, { trace_id: TARGET.trace_id })]),
        page([TARGET, record('other-trace', -1000)]),
      );
      await renderContext();

      await screen.findByText('same-trace');
      const marked = screen
        .getAllByText('Same trace as the target')
        .map((mark) => mark.closest('tr'));
      expect(marked).toHaveLength(1);
      expect(marked[0]).toHaveTextContent('same-trace');
    });

    it('says when the target is not among the records received in the window, once they are in', async () => {
      const older = held();
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.get('order') === 'asc'
            ? HttpResponse.json(page([]))
            : older.answer(() => HttpResponse.json(page([record('older-1', -1000)]))),
        ),
      );
      await renderContext();

      await older.requested;
      await screen.findByRole('region', { name: 'Context' });
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
      older.release();
      await older.answered;

      expect(
        await screen.findByText('The target record isn’t in this window any more.'),
      ).toBeInTheDocument();
    });

    function contextUrl(extra: Record<string, string> = {}): string {
      const params = new URLSearchParams({ context: 'target', at: AT.toISOString(), ...extra });
      return `/?${params.toString()}`;
    }

    it('switches live tail off when a context opens', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderLogs({ filters: fakeGlobalFilters({ project: [1], environments: ['prod'] }) });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('switch', { name: 'Live tail' }));

      await TestBed.inject(Router).navigateByUrl(contextUrl());

      await screen.findByRole('navigation', { name: 'Related' });
      expect(FakeEventSource.instances.every((source) => source.closed)).toBe(true);
      expect(seen).toContainEqual(expect.objectContaining({ order: null, to: iso(1) }));
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
    });

    it('offers no filter controls, since the context view takes none', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.getByText('trace-abc')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Filter logs by/ })).not.toBeInTheDocument();
    });

    it('keeps the rows the reader opened or closed when the context widens', async () => {
      answerContext(page([]), page([TARGET, record('older-1', -1000)]));
      await renderContext();
      const user = userEvent.setup();
      await screen.findByRole('navigation', { name: 'Related' });

      await user.click(screen.getAllByText('the target')[0]);
      await user.click(screen.getByText('older-1'));
      await TestBed.inject(Router).navigateByUrl(contextUrl({ pad: '120' }));

      await screen.findByRole('region', { name: 'Context' });
      await waitFor(() =>
        expect(screen.getByRole('region', { name: 'Context' })).toHaveTextContent('±2 min'),
      );
      const related = screen.getAllByRole('navigation', { name: 'Related' });
      expect(related).toHaveLength(1);
      expect(related[0].closest('td')).toHaveTextContent('older-1');
    });

    it('keeps the target open when the window leaves the context for the full list', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      await TestBed.inject(Router).navigateByUrl(`/?window=${iso(-30_000)}..${iso(30_000)}`);

      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument(),
      );
      expect(await screen.findByRole('navigation', { name: 'Related' })).toBeInTheDocument();
    });

    it('reports newer records that failed to load, and loads them on Try again', async () => {
      let newerCalls = 0;
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          if (new URL(request.url).searchParams.get('order') !== 'asc') {
            return HttpResponse.json(page([TARGET]));
          }
          return newerCalls++ === 0
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json(page([record('newer-1', 1000)]));
        }),
      );
      await renderContext();
      const user = userEvent.setup();

      expect(await screen.findByText('Couldn’t load newer records.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('newer-1')).toBeInTheDocument();
      expect(screen.queryByText('Couldn’t load newer records.')).not.toBeInTheDocument();
    });

    describe('scrolling to the target', () => {
      const realScroll = Element.prototype.scrollIntoView;
      let scrolled: Element[];

      beforeEach(() => {
        scrolled = [];
        Element.prototype.scrollIntoView = function (this: Element) {
          scrolled.push(this);
        };
      });

      afterEach(() => {
        Element.prototype.scrollIntoView = realScroll;
      });

      it('waits for the newer records, which land above the target', async () => {
        const newer = held();
        server.use(
          http.get(`${BASE}/logs`, ({ request }) =>
            new URL(request.url).searchParams.get('order') === 'asc'
              ? newer.answer(() => HttpResponse.json(page([record('newer-1', 1000)])))
              : HttpResponse.json(page([TARGET])),
          ),
        );
        await renderContext();

        await screen.findByRole('navigation', { name: 'Related' });
        await newer.requested;
        expect(scrolled).toEqual([]);
        newer.release();
        await newer.answered;

        await waitFor(() => expect(scrolled).toHaveLength(1));
        expect(scrolled[0]).toHaveAttribute('aria-current', 'true');
      });

      it('scrolls again when the context widens', async () => {
        answerContext(page([]), page([TARGET]));
        await renderContext();
        await waitFor(() => expect(scrolled).toHaveLength(1));

        await TestBed.inject(Router).navigateByUrl(contextUrl({ pad: '120' }));

        await waitFor(() => expect(scrolled).toHaveLength(2));
      });
    });

    it('says the target is gone, not that nothing matches, when the window holds no records', async () => {
      answerContext(page([]), page([]));
      await renderContext();

      expect(
        await screen.findByText('The target record isn’t in this window any more.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /^No log records/ })).not.toBeInTheDocument();
    });

    it('shows the full list when the target time cannot be read', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ at: 'yesterday' });

      await screen.findByText('the target');
      expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Live tail' })).toBeInTheDocument();
      expect(seen.every((request) => request.order === null && request.to === null)).toBe(true);
    });
  });
  describe('empty state', () => {
    function emptyTimeline(): LogTimeline {
      return { ...timeline(), buckets: [{ start: TIMELINE_FROM, counts: { error: 0 } }] };
    }

    function noLogs(chart: LogTimeline = emptyTimeline()): void {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(chart)),
      );
    }

    const SETUP =
      /Not sending log records yet\? Turn on logs in a Sentry SDK .*, or send them from an OpenTelemetry exporter\./;

    it('explains how log records arrive when no filter is set', async () => {
      noLogs();
      await renderLogs();

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(screen.getByText('enableLogs: true')).toHaveClass('whitespace-nowrap');
      expect(screen.getByText('logs.enabled: true')).toHaveClass('whitespace-nowrap');
      expect(screen.queryByText(/Search finds text/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Clear/ })).not.toBeInTheDocument();
    });

    it('sends members to an admin for the setup snippets', async () => {
      noLogs();
      await renderLogs({ role: 'member' });

      expect(
        await screen.findByText('An admin can find setup snippets in Settings → Projects.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Settings → Projects' })).not.toBeInTheDocument();
    });

    it('links admins to the setup snippets in Settings → Projects', async () => {
      noLogs();
      await renderLogs({ role: 'admin' });

      expect(await screen.findByRole('link', { name: 'Settings → Projects' })).toHaveAttribute(
        'href',
        '/settings/projects',
      );
      expect(screen.queryByText(/An admin can find/)).not.toBeInTheDocument();
    });

    it('hides the volume chart when the range holds no log records', async () => {
      noLogs();
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      expect(screen.queryByText('Log volume by level')).not.toBeInTheDocument();
    });

    it('keeps the volume chart when the range holds log records', async () => {
      noLogs(timeline());
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      expect(await screen.findByText('Log volume by level')).toBeInTheDocument();
    });

    it('keeps the volume chart when only some buckets or levels are empty', async () => {
      noLogs({
        ...timeline(),
        buckets: [
          { start: TIMELINE_FROM, counts: { error: 0, info: 3 } },
          { start: '2026-07-01T00:10:00.000Z', counts: { error: 0 } },
        ],
      });
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      expect(await screen.findByText('Log volume by level')).toBeInTheDocument();
    });

    it('names a search that matched nothing, says how search matches, and clears it', async () => {
      const queries: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          queries.push(new URL(request.url).searchParams.get('query'));
          return HttpResponse.json(page([]));
        }),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(emptyTimeline())),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.type(screen.getByPlaceholderText('Search log body…'), 'chekout');

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match “chekout” in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Search finds text anywhere in the log body, ignoring case.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
      expect(queries.at(-1)).toBe('chekout');

      await user.click(screen.getByRole('button', { name: 'Clear search' }));

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(queries.at(-1)).toBeNull();
      expect(screen.getByPlaceholderText('Search log body…')).toHaveValue('');
    });

    it('names a search and the other filters together when both are set', async () => {
      noLogs();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.click(screen.getByRole('button', { name: 'warn' }));
      await user.type(screen.getByPlaceholderText('Search log body…'), 'timeout');

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match “timeout” and the current filters in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
      expect(
        screen.queryByText('Filter values match exactly, including case.'),
      ).not.toBeInTheDocument();
    });

    it('treats a level alone as a filter that matched nothing', async () => {
      noLogs();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.click(screen.getByRole('button', { name: 'fatal' }));

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match the current filters in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
    });

    it('names the selected environments and offers to show them all', async () => {
      noLogs();
      const filters = fakeGlobalFilters({ environments: ['prod', 'staging'] });
      await renderLogs({ filters });
      const user = userEvent.setup();

      expect(
        await screen.findByRole('heading', {
          name: 'No log records in prod, staging in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Show all environments' }));

      expect(filters.setEnvironments).toHaveBeenCalledWith([]);
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Show all environments' }),
      ).not.toBeInTheDocument();
    });

    it('treats a search of only spaces as no search, as the server does', async () => {
      const queries: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          queries.push(new URL(request.url).searchParams.get('query'));
          return HttpResponse.json(page([]));
        }),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(emptyTimeline())),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.type(screen.getByPlaceholderText('Search log body…'), '   ');

      await waitFor(() => expect(queries.at(-1)).toBe('   '));
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(screen.queryByText(/Search finds text/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
    });

    it('offers the next wider time range and switches to it', async () => {
      noLogs();
      const filters = fakeGlobalFilters({ range: '7d' });
      await renderLogs({ filters });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 7 days.' });

      await user.click(screen.getByRole('button', { name: 'Widen to last 14 days' }));

      expect(filters.setRange).toHaveBeenCalledWith('14d');
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Widen to last 30 days' })).toBeInTheDocument();
    });

    it('offers all time after the longest fixed range', async () => {
      noLogs();
      await renderLogs({ filters: fakeGlobalFilters({ range: '30d' }) });

      expect(await screen.findByRole('button', { name: 'Widen to all time' })).toBeInTheDocument();
    });

    it('offers nothing wider when the range is already all time', async () => {
      noLogs();
      await renderLogs({ filters: fakeGlobalFilters({ range: 'all' }) });

      expect(await screen.findByRole('heading', { name: 'No log records.' })).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Widen/ })).not.toBeInTheDocument();
    });

    it('names a selected time window that holds nothing and clears it', async () => {
      const windows: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          windows.push(new URL(request.url).searchParams.get('to'));
          return HttpResponse.json(page([]));
        }),
      );
      const { container } = await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await brush(container, 100);

      expect(
        await screen.findByRole('heading', { name: 'No log records in the selected time window.' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Widen/ })).not.toBeInTheDocument();
      expect(windows.at(-1)).toBe('2026-07-01T00:11:00.000Z');

      await user.click(screen.getByRole('button', { name: 'Clear time window' }));

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(windows.at(-1)).toBeNull();
      expect(screen.getByRole('button', { name: 'Widen to last 30 days' })).toBeInTheDocument();
    });
  });
});
