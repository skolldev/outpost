import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, Router, provideRouter } from '@angular/router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import {
  FakeGlobalFilters,
  fakeGlobalFilters,
  provideGlobalFilters,
} from '../../../mocks/global-filters';
import { deferred, held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { LogPage, LogRecord, LogTimeline } from '../../core/models';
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
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = FakeEventSource.CONNECTING;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  open(): void {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }
  fail(readyState: number): void {
    this.readyState = readyState;
    this.onerror?.();
  }
  emit(record: LogRecord): void {
    this.onmessage?.({ data: JSON.stringify(record) } as MessageEvent<string>);
  }
  close(): void {
    this.closed = true;
  }
}

function latestSource(): FakeEventSource {
  const source = FakeEventSource.instances.at(-1);
  if (!source) throw new Error('no live tail connection');
  return source;
}

function rowToggle(body: string): HTMLElement {
  const row = screen.getAllByText(body)[0].closest('tr');
  if (!row) throw new Error(`no row for ${body}`);
  return within(row).getByRole('button');
}

function liveStatus(): HTMLElement {
  const status = document.getElementById('logs-status');
  if (!status) throw new Error('no status readout');
  return status;
}

function recordRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('button[data-log-toggle]')];
}

function copyAnnouncer(): HTMLElement {
  const region = screen.getAllByRole('status').find((status) => status.id !== 'logs-status');
  if (!region) throw new Error('no copy announcer');
  return region;
}

function many(count: number, prefix: string): LogRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    ...LOG,
    id: `${prefix}-${i}`,
    body: `${prefix} ${i}`,
  }));
}

function bodies(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('row')
    .map((row) => row.textContent?.replace(/\s+/g, ' ').trim() ?? '');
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
    const svg = container.querySelector('app-log-timeline svg');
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
  options: {
    filters?: FakeGlobalFilters;
    role?: 'admin' | 'member';
    queryParams?: Params;
  } = {},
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

async function startLive(): Promise<FakeEventSource> {
  const count = FakeEventSource.instances.length;
  await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(count + 1));
  return latestSource();
}

const SECOND: LogRecord = { ...LOG, id: 'log-2', body: 'payment declined' };

describe('LogsPage', () => {
  const realEventSource = globalThis.EventSource;

  beforeEach(() => {
    FakeEventSource.instances = [];
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    server.use(http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())));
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
    expect(screen.getByRole('button', { name: 'trace-abc' })).toBeInTheDocument();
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

  it('sets the selection aside while live, says so, and applies it again when live stops', async () => {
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
    expect(screen.getByText(/the time window .* is set aside/)).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));

    expect(await screen.findByTitle('Clear the selected time window')).toBeVisible();
    await waitFor(() => expect(windows.at(-1)?.to).toBe('2026-07-01T00:11:00.000Z'));
    expect(screen.queryByText(/is set aside/)).not.toBeInTheDocument();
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

      await user.click(await screen.findByTitle('Filter logs by cart.size'));

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['cart.size=3']));
      expect(screen.getByRole('button', { name: 'Remove cart.size filter' })).toBeInTheDocument();
    });

    it('sends trace_id and release as their own params, not as attributes', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(await screen.findByTitle('Filter logs by release'));
      await addFilter('trace_id', 'trace-abc');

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

      await user.click(await screen.findByTitle('Filter logs by note'));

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

  describe('keyboard', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND]))));
    });

    it('reaches a record by Tab and discloses its detail row from the Time cell', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const toggle = rowToggle('checkout failed for user');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).not.toHaveAttribute('aria-controls');

      screen.getByRole('button', { name: 'Keyboard shortcuts' }).focus();
      const stops: Element[] = [];
      while (document.activeElement !== toggle && stops.length < 10) {
        await user.tab();
        stops.push(document.activeElement as Element);
      }
      expect(toggle).toHaveFocus();
      expect(stops.every((stop) => stop.closest('table') === null || stop === toggle)).toBe(true);
      await user.keyboard('{Enter}');

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const detail = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
      expect(detail).toHaveTextContent('cart.size');
      expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Enter o');
    });

    it('moves through records with j and k and toggles the focused one with Enter or o', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

      await user.keyboard('j');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
      await user.keyboard('j');
      expect(rowToggle('payment declined')).toHaveFocus();
      await user.keyboard('j');
      expect(rowToggle('payment declined')).toHaveFocus();
      await user.keyboard('k');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
      await user.keyboard('k');
      expect(rowToggle('checkout failed for user')).toHaveFocus();

      await user.keyboard('{Enter}');
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard('o');
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('cart.size')).not.toBeInTheDocument();
    });

    it('starts from the last record on k when no record has focus', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('k');

      expect(rowToggle('payment declined')).toHaveFocus();
    });

    it('leaves the arrow keys to the page until a record has focus', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

      await user.keyboard('{ArrowDown}');
      expect(document.body).toHaveFocus();

      await user.keyboard('j{ArrowDown}');
      expect(rowToggle('payment declined')).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
    });

    it('leaves focus alone on j and k when no records are shown', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: /^No log records/ });

      await userEvent.setup().keyboard('jk');

      expect(document.body).toHaveFocus();
    });

    it('does not toggle a row clicked to finish a text selection', async () => {
      await renderLogs();
      const cell = (await screen.findByText('payment declined')).closest('td') as HTMLElement;
      window.getSelection()?.selectAllChildren(cell);

      fireEvent.click(cell);

      expect(rowToggle('payment declined')).toHaveAttribute('aria-expanded', 'false');
      window.getSelection()?.removeAllRanges();
    });

    it('shows no records before the first page answers', async () => {
      const first = held();
      server.use(
        http.get(`${BASE}/logs`, () => first.answer(() => HttpResponse.json(page([LOG])))),
      );
      await renderLogs();

      await first.requested;
      await screen.findByRole('table');
      expect(recordRows()).toHaveLength(0);
      expect(copyAnnouncer().textContent?.trim()).toBe('');
      first.release();
      await first.answered;
    });

    it('ignores o when no record has focus', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('o');

      expect(screen.queryByText('cart.size')).not.toBeInTheDocument();
    });

    it('focuses the search box on / and moves from it to the first record on ArrowDown', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      const search = screen.getByRole('searchbox', { name: 'Search log body' });
      expect(search).toHaveAttribute('aria-keyshortcuts', '/');

      await user.keyboard('/');
      expect(search).toHaveFocus();
      expect(search).toHaveValue('');

      await user.keyboard('{ArrowDown}');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
    });

    it('lets j and / be typed into the search box', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      const search = screen.getByRole('searchbox', { name: 'Search log body' });

      await user.type(search, 'j/k');

      expect(search).toHaveValue('j/k');
      expect(search).toHaveFocus();
    });

    it('opens the shortcuts help on ?', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Next log record')).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Logs' })).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Help' })).toBeInTheDocument();
      expect(within(dialog).getByText('Show these shortcuts')).toBeInTheDocument();
    });

    it('focuses the toggle of a row clicked outside its buttons', async () => {
      await renderLogs();
      const user = userEvent.setup();

      await user.click(await screen.findByText('payment declined'));

      expect(rowToggle('payment declined')).toHaveFocus();
      expect(rowToggle('payment declined')).toHaveAttribute('aria-expanded', 'true');
    });

    it('returns focus to Add filter when the builder is dismissed with Escape', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveFocus();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus());
      expect(screen.queryByRole('combobox', { name: 'Filter key' })).not.toBeInTheDocument();
    });

    it('returns focus to Add filter after Cancel and after adding a filter', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus());

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.type(screen.getByRole('combobox', { name: 'Filter key' }), 'user.id');
      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), '42{Enter}');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus());
    });

    it('announces a copied record in a live region', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));

      const announcement = await screen.findByText('Copied the log record as JSON.');
      expect(announcement).toHaveAttribute('role', 'status');
      expect(screen.getByRole('button', { name: 'Copied!' })).toBeInTheDocument();
      expect(JSON.parse(await navigator.clipboard.readText())).toEqual(LOG);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeVisible(), {
        timeout: 2500,
      });
      expect(announcement.textContent?.trim()).toBe('');
    });

    it('says so when the browser offers no clipboard', async () => {
      await renderLogs();
      const user = userEvent.setup();
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));

      expect(await screen.findByRole('button', { name: 'Couldn’t copy' })).toBeInTheDocument();
    });

    it('says so when the browser refuses the clipboard', async () => {
      await renderLogs();
      const user = userEvent.setup();
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));

      expect(
        await screen.findByText('Couldn’t copy: the browser blocked clipboard access.'),
      ).toHaveAttribute('role', 'status');
      expect(screen.getByRole('button', { name: 'Couldn’t copy' })).toBeInTheDocument();
    });
  });

  describe('toolbar', () => {
    it('marks the selected levels pressed inside a labelled group', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const error = within(levels).getByRole('button', { name: 'error' });
      expect(error).toHaveAttribute('aria-pressed', 'false');

      await user.click(error);

      await waitFor(() => expect(error).toHaveAttribute('aria-pressed', 'true'));
      expect(within(levels).getByRole('button', { name: 'warn' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('reads out how many records are loaded', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(liveStatus()).toHaveAttribute('role', 'status');
      expect(liveStatus()).toHaveTextContent(/^1 log record$/);
    });

    it('counts several records, and marks the count open-ended while more can load', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.has('cursor')
            ? HttpResponse.json(page([{ ...LOG, id: 'log-3', body: 'third' }]))
            : HttpResponse.json(page([LOG, SECOND], 'cursor-2')),
        ),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      expect(liveStatus()).toHaveTextContent('2+ log records');

      await user.click(screen.getByRole('button', { name: 'Load more' }));

      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^3 log records$/));
    });
  });

  describe('live tail', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    });

    it('reports the connection state beside the switch', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');

      const source = await startLive();
      expect(liveStatus()).toHaveTextContent('Connecting…');
      expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveAttribute(
        'aria-describedby',
        'logs-status',
      );

      source.open();
      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
      source.fail(FakeEventSource.CONNECTING);
      await waitFor(() => expect(liveStatus()).toHaveTextContent('Reconnecting…'));
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
      source.open();
      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
    });

    it('offers to reconnect once the browser gives up, keeping the rows it has', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.emit({ ...LOG, id: 'log-9', body: 'streamed before the drop' });
      await screen.findByText('streamed before the drop');

      source.fail(FakeEventSource.CLOSED);
      await waitFor(() => expect(liveStatus()).toHaveTextContent('Disconnected'));
      await userEvent.setup().click(screen.getByRole('button', { name: 'Reconnect' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
      expect(source.closed).toBe(true);
      expect(latestSource().url).toBe(source.url);
      expect(liveStatus()).toHaveTextContent('Connecting…');
      expect(screen.getByText('streamed before the drop')).toBeInTheDocument();
      expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveFocus());
      const rows = bodies();
      const divider = rows.indexOf('Loaded before live tail started');
      expect(rows.findIndex((row) => row.includes('streamed before the drop'))).toBeLessThan(
        divider,
      );
      expect(divider).toBeLessThan(rows.findIndex((row) => row.includes('checkout failed')));
    });

    it('reconnects again after a second drop', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const user = userEvent.setup();
      (await startLive()).fail(FakeEventSource.CLOSED);
      await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));

      latestSource().fail(FakeEventSource.CLOSED);
      await user.click(await screen.findByRole('button', { name: 'Reconnect' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(3));
    });

    it('marks where live arrivals end and earlier records begin', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      expect(bodies()[1]).toBe('Loaded before live tail started');

      source.emit({ ...LOG, id: 'log-5', body: 'arrived live' });

      await screen.findByText('arrived live');
      const rows = bodies();
      const live = rows.findIndex((row) => row.includes('arrived live'));
      const divider = rows.indexOf('Loaded before live tail started');
      const earlier = rows.findIndex((row) => row.includes('checkout failed for user'));
      expect(live).toBeLessThan(divider);
      expect(divider).toBeLessThan(earlier);
    });

    it('waits visibly for the first record when live starts on an empty list', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: /^No log records/ });

      const source = await startLive();

      expect(screen.getByText('Waiting for new log records…')).toBeInTheDocument();
      expect(screen.queryByText('Loaded before live tail started')).not.toBeInTheDocument();
      source.emit({ ...LOG, id: 'log-6', body: 'first arrival' });
      await screen.findByText('first arrival');
      expect(screen.queryByText('Waiting for new log records…')).not.toBeInTheDocument();
    });

    it('holds arrivals while a record is expanded and shows them on request', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      await user.click(rowToggle('checkout failed for user'));

      source.emit({ ...LOG, id: 'log-7', body: 'held while reading' });

      expect(
        await screen.findByRole('button', { name: 'Show 1 new log records' }),
      ).toHaveTextContent('Show 1 new');
      expect(liveStatus()).toHaveTextContent(/^Paused$/);
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show 1 new log records' }));

      expect(await screen.findByText('held while reading')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Paused$/);
      await waitFor(() => expect(rowToggle('held while reading')).toHaveFocus());
      source.emit({ ...LOG, id: 'log-8', body: 'still held' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });
      expect(screen.queryByText('still held')).not.toBeInTheDocument();
    });

    it('releases held arrivals once the expanded record is collapsed', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      await user.click(rowToggle('checkout failed for user'));
      source.emit({ ...LOG, id: 'log-7', body: 'held while reading' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });

      await user.click(rowToggle('checkout failed for user'));

      expect(await screen.findByText('held while reading')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Streaming$/);
      expect(screen.queryByRole('button', { name: /new log records/ })).not.toBeInTheDocument();
    });

    it('holds arrivals while the list is scrolled down and jumps to the top to show them', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 240;
      fireEvent.scroll(container);

      source.emit({ ...LOG, id: 'log-7', body: 'held while scrolled' });
      source.emit({ ...LOG, id: 'log-8', body: 'also held' });

      await screen.findByRole('button', { name: 'Show 2 new log records' });
      expect(liveStatus()).toHaveTextContent(/^Paused$/);
      expect(screen.queryByText('held while scrolled')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show 2 new log records' }));

      expect(await screen.findByText('held while scrolled')).toBeInTheDocument();
      expect(container.scrollTop).toBe(0);
      expect(liveStatus()).toHaveTextContent(/^Streaming$/);
      const rows = bodies();
      expect(rows.findIndex((row) => row.includes('also held'))).toBeLessThan(
        rows.findIndex((row) => row.includes('held while scrolled')),
      );
    });

    it('streams again once scrolled back to the top', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 240;
      fireEvent.scroll(container);
      source.emit({ ...LOG, id: 'log-7', body: 'held while scrolled' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });

      container.scrollTop = 0;
      fireEvent.scroll(container);

      expect(await screen.findByText('held while scrolled')).toBeInTheDocument();
      source.emit({ ...LOG, id: 'log-8', body: 'straight in' });
      expect(await screen.findByText('straight in')).toBeInTheDocument();
    });

    it('drops streamed and held records when live tail stops, and reloads the list', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      source.emit({ ...LOG, id: 'log-6', body: 'streamed while live' });
      await screen.findByText('streamed while live');
      await user.click(rowToggle('checkout failed for user'));
      source.emit({ ...LOG, id: 'log-7', body: 'held while reading' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });
      const reload = held();
      server.use(
        http.get(`${BASE}/logs`, () => reload.answer(() => HttpResponse.json(page([LOG])))),
      );

      await user.click(screen.getByRole('switch', { name: 'Live tail' }));

      await reload.requested;
      await waitFor(() => expect(recordRows()).toHaveLength(0));
      reload.release();
      await reload.answered;
      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^1 log record$/));
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'true');
      await user.click(rowToggle('checkout failed for user'));
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'false');
      expect(recordRows()).toHaveLength(1);
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      expect(screen.queryByText('streamed while live')).not.toBeInTheDocument();
      expect(screen.queryByText('Loaded before live tail started')).not.toBeInTheDocument();

      (await startLive()).open();

      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
      expect(screen.queryByRole('button', { name: /new log records/ })).not.toBeInTheDocument();
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      expect(recordRows()).toHaveLength(1);
    });

    it('keeps every loaded record when live tail starts', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.has('cursor')
            ? HttpResponse.json(page(many(1, 'more')))
            : HttpResponse.json(page(many(500, 'loaded'), 'cursor-2')),
        ),
      );
      await renderLogs();
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(recordRows()).toHaveLength(501));

      (await startLive()).open();

      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
      expect(recordRows()).toHaveLength(501);
    });

    it('keeps streaming at a scroll offset of one pixel', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 1;
      fireEvent.scroll(container);

      source.emit({ ...LOG, id: 'log-7', body: 'not held' });

      expect(await screen.findByText('not held')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Streaming$/);
    });

    it('keeps the newest records when the stream outgrows the live buffer', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: /^No log records/ });
      const source = await startLive();
      source.open();

      many(501, 'tick').forEach((record) => source.emit(record));

      await screen.findByText('tick 500');
      expect(recordRows()).toHaveLength(500);
      expect(screen.queryByText('tick 0')).not.toBeInTheDocument();
      expect(screen.getByText('tick 1')).toBeInTheDocument();
    });

    it('caps the held records to the live buffer when they are shown', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 240;
      fireEvent.scroll(container);
      many(501, 'held').forEach((record) => source.emit(record));
      await screen.findByRole('button', { name: 'Show 500 new log records' });
      source.emit({ ...LOG, id: 'extra', body: 'one more' });
      await screen.findByRole('button', { name: 'Show 500 new log records' });

      await userEvent.setup().click(screen.getByRole('button', { name: /new log records/ }));

      await screen.findByText('one more');
      expect(recordRows()).toHaveLength(500);
      expect(screen.queryByText('held 1')).not.toBeInTheDocument();
      expect(screen.getByText('held 2')).toBeInTheDocument();
      expect(screen.queryByText('checkout failed for user')).not.toBeInTheDocument();
    });

    it('keeps live tail in the URL and starts streaming from a shared live link', async () => {
      const network = watchNetwork();
      await renderLogs({ queryParams: { live: 'true' } });

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      expect(screen.getByRole('switch', { name: 'Live tail' })).toBeChecked();
      await network.idle();
      expect(network.paths).not.toContain('/logs');

      await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));

      await waitFor(() => expect(TestBed.inject(Router).url).not.toContain('live='));
      expect(FakeEventSource.instances[0].closed).toBe(true);
      expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
      await network.idle();
      expect(network.paths).toContain('/logs');
    });

    it('keeps the stream and its rows when the time window changes while live', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      source.emit({ ...LOG, id: 'log-7', body: 'streamed before the window changed' });
      await screen.findByText('streamed before the window changed');

      await TestBed.inject(Router).navigate([], {
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
        queryParamsHandling: 'merge',
      });

      expect(await screen.findByText(/the time window .* is set aside/)).toBeInTheDocument();
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(source.closed).toBe(false);
      expect(screen.getByText('streamed before the window changed')).toBeInTheDocument();
      expect(screen.getByText('Loaded before live tail started')).toBeInTheDocument();
    });

    it('writes live=true to the URL when switched on', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await startLive();

      expect(TestBed.inject(Router).url).toContain('live=true');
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
