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
import { startAt } from '../../../mocks/initial-route';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import {
  LogPage,
  LogRecord,
  LogTimeline,
  Project,
  TraceDetail,
  TraceError,
} from '../../core/models';
import { PREFERENCES_STORAGE_KEY } from '../../core/preferences';
import { RangeHold } from '../../core/range-hold';
import { Session } from '../../core/session';
import { LEVEL_COLOR } from '../../shared/level-badge';
import { LogsPage } from './logs';

const BASE = '*/api/internal';

const SHOP: Project = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  platform: null,
  created_at: '2026-01-01T00:00:00Z',
};
const BILLING: Project = { ...SHOP, id: 2, slug: 'billing', name: 'Billing' };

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

function countStatus(): HTMLElement {
  const status = document.getElementById('logs-count');
  if (!status) throw new Error('no record count readout');
  return status;
}

function recordRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('button[data-log-toggle]')];
}

function chartHeader(): HTMLElement {
  return screen.getByText('Log volume by level').parentElement!;
}

function shortcutGroups(dialog: HTMLElement): string[] {
  return within(dialog)
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent?.trim() ?? '');
}

function announcer(): HTMLElement {
  const region = screen
    .getAllByRole('status')
    .find(
      (status) => !['logs-status', 'logs-count', 'logs-result-announcement'].includes(status.id),
    );
  if (!region) throw new Error('no copy announcer');
  return region;
}

function resultAnnouncer(): HTMLElement {
  const region = document.getElementById('logs-result-announcement');
  if (!region) throw new Error('no result announcer');
  return region;
}

function followedLinks(): string[] {
  const router = TestBed.inject(Router);
  const followed: string[] = [];
  vi.spyOn(router, 'navigateByUrl').mockImplementation((url) => {
    followed.push(typeof url === 'string' ? url : router.serializeUrl(url));
    return Promise.resolve(true);
  });
  return followed;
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
  options: { filters?: FakeGlobalFilters; role?: 'admin' | 'member'; queryParams?: Params } = {},
) {
  return render(LogsPage, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      provideGlobalFilters(options.filters),
      { provide: Session, useValue: { isAdmin: () => options.role === 'admin' } },
    ],
    ...(options.queryParams
      ? startAt(options.queryParams, [
          { path: '', children: [] },
          { path: 'logs', children: [] },
        ])
      : {}),
  });
}

async function startLive(): Promise<FakeEventSource> {
  const count = FakeEventSource.instances.length;
  await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(count + 1));
  return latestSource();
}

const SECOND: LogRecord = { ...LOG, id: 'log-2', body: 'payment declined' };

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

function hrefParams(link: HTMLElement): URLSearchParams {
  return new URL(link.getAttribute('href')!, 'http://outpost.test').searchParams;
}

describe('LogsPage', () => {
  const realEventSource = globalThis.EventSource;

  beforeEach(() => {
    FakeEventSource.instances = [];
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    server.use(
      http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
      http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP])),
    );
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

    function highlightNextSuggestion(field: string): void {
      fireEvent.keyDown(screen.getByRole('combobox', { name: field }), {
        key: 'ArrowDown',
        keyCode: 40,
      });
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

    it('gives the attribute filters one tab stop and moves between them with the arrow keys', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await screen.findByRole('link', { name: 'Trace →' });
      const filter = (key: string) =>
        screen.getByRole('button', { name: new RegExp(`^Filter logs by ${key} = `) });

      while (!document.activeElement?.matches('[data-attribute-filter]')) await user.tab();
      expect(filter('trace_id')).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Copy JSON' })).toHaveFocus();

      await user.tab({ shift: true });
      await user.keyboard('{ArrowDown}');
      expect(filter('release')).toHaveFocus();
      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(filter('cart.size')).toHaveFocus();
      await user.keyboard('{Home}');
      expect(filter('trace_id')).toHaveFocus();
      await user.keyboard('{End}');
      expect(filter('cart.size')).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(filter('release')).toHaveFocus();

      await user.tab();
      await user.tab({ shift: true });
      expect(filter('release')).toHaveFocus();
      expect(filter('release')).toHaveAttribute('aria-keyshortcuts', 'ArrowDown ArrowUp Home End');
    });

    it('puts the tab stop on the first filter even when earlier fields have none', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(
            page([{ ...LOG, trace_id: null, release: null, attributes: { 'user.id': 'u1' } }]),
          ),
        ),
      );
      await renderLogs();
      await userEvent.setup().click(await screen.findByText('checkout failed for user'));

      expect(
        await screen.findByRole('button', { name: 'Filter logs by user.id = u1' }),
      ).toHaveAttribute('tabindex', '0');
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

    it('leads from a trace filter back to the trace', async () => {
      await renderLogs({
        queryParams: { trace_id: 'trace-abc' },
        filters: fakeGlobalFilters({ environments: ['prod'], range: 'all' }),
      });

      expect(await screen.findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?environment=prod&range=all',
      );
    });

    it('offers no trace link without a trace filter', async () => {
      captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(screen.queryByRole('link', { name: 'Trace →' })).not.toBeInTheDocument();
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
      await renderLogs();
      const user = userEvent.setup();
      await screen.findAllByText('checkout failed for user');
      const options = async (name: string) =>
        within(await screen.findByRole('listbox', { name }))
          .getAllByRole('option')
          .map((option) => option.textContent?.trim());

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('{ArrowDown}');
      expect(await options('Filter key')).toEqual([
        'trace_id',
        'release',
        'server.address',
        'user.id',
        'sentry.sdk.name',
      ]);

      await user.keyboard('server.address');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('{ArrowDown}');
      expect(await options('Filter value')).toEqual(['api-1', 'api-2']);
    });

    it('narrows suggestions to what has been typed, ignoring case and surrounding spaces', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(
            page([{ ...LOG, attributes: { 'user.id': 'u-1', 'server.address': 'api-1' } }]),
          ),
        ),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('SERV ');

      const list = await screen.findByRole('listbox', { name: 'Filter key' });
      expect(
        within(list)
          .getAllByRole('option')
          .map((o) => o.textContent?.trim()),
      ).toEqual(['server.address']);
    });

    it('fills the key from a suggestion picked with Enter and moves on to the value', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(page([{ ...LOG, attributes: { 'server.address': 'api-1' } }])),
        ),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('server');
      await screen.findByRole('listbox', { name: 'Filter key' });
      highlightNextSuggestion('Filter key');
      await user.keyboard('{Enter}');

      await waitFor(() =>
        expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveValue('server.address'),
      );
      expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveFocus();
      expect(screen.getByRole('dialog', { name: 'Add filter' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Remove server.address filter' }),
      ).not.toBeInTheDocument();
    });

    it('adds the value suggestion picked with Enter', async () => {
      const attrs: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          attrs.push(new URL(request.url).searchParams.getAll('attr'));
          return HttpResponse.json(page([{ ...LOG, attributes: { 'server.address': 'api-1' } }]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('server.address{Enter}api');
      await screen.findByRole('listbox', { name: 'Filter value' });
      highlightNextSuggestion('Filter value');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(attrs.at(-1)).toEqual(['server.address=api-1']));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('fills a field from a suggestion clicked with the pointer', async () => {
      const attrs: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          attrs.push(new URL(request.url).searchParams.getAll('attr'));
          return HttpResponse.json(page([{ ...LOG, attributes: { 'server.address': 'api-1' } }]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('serv');
      await user.click(await screen.findByRole('option', { name: 'server.address' }));
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('a');
      await user.click(await screen.findByRole('option', { name: 'api-1' }));
      expect(screen.getByRole('dialog', { name: 'Add filter' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Add' }));

      await waitFor(() => expect(attrs.at(-1)).toEqual(['server.address=api-1']));
    });

    it('trims the typed key and value', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter(' user.id ', ' 42 ');

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=42']));
      expect(screen.getByRole('button', { name: 'Remove user.id filter' })).toBeInTheDocument();
    });

    it('starts from an empty draft after the builder is dismissed', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('user.id');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('42');

      await user.keyboard('{Escape}{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Add filter' }));

      expect(await screen.findByRole('combobox', { name: 'Filter key' })).toHaveValue('');
      expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('');
    });

    it('opens the builder as a dialog and focuses its key field', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const button = screen.getByRole('button', { name: 'Add filter' });
      expect(button).toHaveAttribute('aria-expanded', 'false');

      await user.click(button);

      const dialog = screen.getByRole('dialog', { name: 'Add filter' });
      expect(screen.getByRole('button', { name: 'Add filter' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(within(dialog).getByRole('combobox', { name: 'Filter key' })).toHaveFocus();
      expect(within(dialog).getByRole('combobox', { name: 'Filter value' })).toHaveAttribute(
        'placeholder',
        'exact value',
      );
      expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled();
    });

    describe('with f', () => {
      const CHECKOUT: LogRecord = { ...LOG, attributes: { logger: 'checkout' } };
      const PAYMENT: LogRecord = {
        ...SECOND,
        attributes: { 'user.id': 'u-7', logger: 'payments' },
      };

      async function keyOptions(): Promise<(string | undefined)[]> {
        await userEvent.setup().keyboard('{ArrowDown}');
        return within(await screen.findByRole('listbox', { name: 'Filter key' }))
          .getAllByRole('option')
          .map((option) => option.textContent?.trim());
      }

      async function chooseKey(key: string): Promise<void> {
        await userEvent.setup().keyboard(key);
        await screen.findByRole('listbox', { name: 'Filter key' });
        highlightNextSuggestion('Filter key');
        await userEvent.setup().keyboard('{Enter}');
        await waitFor(() =>
          expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveFocus(),
        );
      }

      beforeEach(() => {
        server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([CHECKOUT, PAYMENT]))));
      });

      it('lists the focused record’s keys first and fills in its value for the chosen key', async () => {
        const attrs: string[][] = [];
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            attrs.push(new URL(request.url).searchParams.getAll('attr'));
            return HttpResponse.json(page([CHECKOUT, PAYMENT]));
          }),
        );
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.keyboard('jjf');

        const dialog = await screen.findByRole('dialog', { name: 'Add filter' });
        expect(within(dialog).getByRole('combobox', { name: 'Filter key' })).toHaveFocus();
        expect(await keyOptions()).toEqual(['trace_id', 'release', 'user.id', 'logger']);

        await chooseKey('logger');
        expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveValue('logger');
        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('payments');

        await user.keyboard('{Enter}');
        await waitFor(() => expect(attrs.at(-1)).toEqual(['logger=payments']));
      });

      it('takes back the filled-in value when the key changes, but keeps a value typed over it', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });
        await chooseKey('logger');
        const key = screen.getByRole('combobox', { name: 'Filter key' });
        const value = screen.getByRole('combobox', { name: 'Filter value' });

        await user.type(key, ' ');
        expect(value).toHaveValue('payments');

        await user.type(key, '{Backspace}{Backspace}');
        expect(value).toHaveValue('');

        await user.type(key, 'r');
        expect(value).toHaveValue('payments');
        await user.clear(value);
        await user.type(value, 'refunds');
        await user.type(key, '{Backspace}');
        expect(value).toHaveValue('refunds');
      });

      it('keeps a value typed before the key', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });

        await user.type(screen.getByRole('combobox', { name: 'Filter value' }), 'refunds');
        await user.type(screen.getByRole('combobox', { name: 'Filter key' }), 'logger');

        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('refunds');
      });

      it('keeps the record it was opened from when f is pressed again', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });
        (document.activeElement as HTMLElement).blur();

        await user.keyboard('f');
        await user.click(screen.getByRole('combobox', { name: 'Filter key' }));
        await chooseKey('logger');

        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('payments');
      });

      it('anchors Add filter to its button rather than the middle of the page', async () => {
        await renderLogs();
        await screen.findByText('payment declined');

        await userEvent.setup().keyboard('f');

        const dialog = await screen.findByRole('dialog', { name: 'Add filter' });
        expect(dialog.closest('.cdk-overlay-connected-position-bounding-box')).not.toBeNull();
        expect(dialog.closest('.cdk-global-overlay-wrapper')).toBeNull();
      });

      it('offers the usual keys and fills in no value without a focused record', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.keyboard('f');

        const dialog = await screen.findByRole('dialog', { name: 'Add filter' });
        expect(within(dialog).getByRole('combobox', { name: 'Filter key' })).toHaveFocus();
        expect(await keyOptions()).toEqual(['trace_id', 'release', 'logger', 'user.id']);

        await chooseKey('logger');
        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('');
      });

      it('fills in nothing after Add filter is opened with the pointer from a focused record', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });
        await user.keyboard('{Escape}{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        await user.click(screen.getByRole('button', { name: 'Add filter' }));

        expect(await keyOptions()).toEqual(['trace_id', 'release', 'logger', 'user.id']);
        await chooseKey('logger');
        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('');
      });

      it('types into the search box instead', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.click(screen.getByRole('searchbox', { name: 'Search log body' }));
        await user.keyboard('f');

        expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveValue('f');
        expect(screen.queryByRole('dialog', { name: 'Add filter' })).not.toBeInTheDocument();
      });

      it('is listed in the shortcuts help', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.keyboard('?');

        const dialog = await screen.findByRole('dialog');
        const group = within(dialog).getByRole('heading', { name: 'Logs' }).parentElement!;
        expect(within(group).getByText('Add filter').nextElementSibling).toHaveTextContent('f');
      });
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

    it('refuses a filter without a value', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await addFilter('   ', '42');
      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await addFilter('user.id', '   ');
      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), '42');
      expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
      expect(seen.every((request) => request.attr.length === 0)).toBe(true);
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

    it('describes each record’s toggle by its level and body, so moving through rows tells them apart', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      expect(rowToggle('checkout failed for user')).toHaveAccessibleDescription(
        'error checkout failed for user',
      );
      expect(rowToggle('payment declined')).toHaveAccessibleDescription('error payment declined');
    });

    it('follows the trace, context and first Issue of the record in hand with t, c and i', async () => {
      answerTrace(traceWith([traceError({ issue_id: 7 }), traceError({ id: 'e2', issue_id: 9 })]));
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      const related = await screen.findByRole('navigation', { name: 'Related' });
      const trace = await within(related).findByRole('link', { name: 'Trace →' });
      const context = within(related).getByRole('link', { name: 'Context ±30 sec →' });
      const [firstIssue, secondIssue] = await within(related).findAllByRole('link', {
        name: /^Issue /,
      });
      const followed = followedLinks();

      expect(rowToggle('checkout failed for user')).toHaveFocus();
      await user.keyboard('t');
      screen.getByRole('button', { name: 'Copy JSON' }).focus();
      await user.keyboard('c');
      (document.activeElement as HTMLElement).blur();
      await user.keyboard('i');

      expect(followed).toEqual([
        trace.getAttribute('href'),
        context.getAttribute('href'),
        '/issues/7',
      ]);
      expect(trace).toHaveAttribute('aria-keyshortcuts', 't');
      expect(context).toHaveAttribute('aria-keyshortcuts', 'c');
      expect(firstIssue).toHaveAttribute('aria-keyshortcuts', 'i');
      expect(secondIssue).not.toHaveAttribute('aria-keyshortcuts');
      expect(
        [...related.querySelectorAll('kbd')].map((kbd) => [
          kbd.previousElementSibling?.textContent?.replace(/\s+/g, ' ').trim(),
          kbd.textContent?.trim(),
        ]),
      ).toEqual([
        ['Trace →', 't'],
        ['Context ±30 sec →', 'c'],
        ['Issue IllegalStateException (same span) →', 'i'],
      ]);
    });

    it('follows nothing on t, c or i while the record in hand is collapsed or unclear', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      const followed = followedLinks();

      await user.keyboard('j');
      await user.keyboard('tci');
      await user.click(screen.getByText('checkout failed for user'));
      await screen.findByRole('link', { name: 'Trace →' });
      rowToggle('payment declined').focus();
      await user.keyboard('tc');
      await user.click(screen.getByText('payment declined'));
      (document.activeElement as HTMLElement).blur();
      await user.keyboard('tc');

      expect(followed).toEqual([]);
    });

    it('follows the links of the expanded record that holds focus when several are open', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await user.click(screen.getByText('payment declined'));
      const [, secondContext] = await screen.findAllByRole('link', { name: 'Context ±30 sec →' });
      const followed = followedLinks();

      screen.getAllByRole('button', { name: 'Copy JSON' })[1].focus();
      await user.keyboard('c');

      expect(followed).toEqual([secondContext.getAttribute('href')]);
    });

    it('follows no Issue on i when the record’s trace has none', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await screen.findByRole('link', { name: 'Trace →' });
      const followed = followedLinks();

      await user.keyboard('i');

      expect(followed).toEqual([]);
    });

    it('lists the keys that follow a record’s links in the shortcuts help', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Open the log record’s trace')).toBeInTheDocument();
      expect(
        within(dialog).getByText('Show the log record in context ±30 sec'),
      ).toBeInTheDocument();
      expect(within(dialog).getByText('Open the log record’s first issue')).toBeInTheDocument();
      expect(within(dialog).queryByText('Leave context')).not.toBeInTheDocument();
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
      expect(announcer().textContent?.trim()).toBe('');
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

    it('groups the shortcuts help by what the page shows', async () => {
      await renderLogs();
      await screen.findByText('payment declined');
      const user = userEvent.setup();

      await user.keyboard('?');
      let dialog = await screen.findByRole('dialog');
      expect(shortcutGroups(dialog)).toEqual(['Logs', 'Levels', 'Volume chart', 'Help']);
      expect(within(dialog).getByText('Search')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await startLive();
      await user.keyboard('?');
      dialog = await screen.findByRole('dialog');
      expect(shortcutGroups(dialog)).toEqual(['Logs', 'Levels', 'Help']);
    });

    it('lists the level keys in the shortcuts help', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      const group = within(dialog).getByRole('heading', { name: 'Levels' }).parentElement!;
      expect(
        within(group)
          .getAllByRole('term')
          .map((term) => [term.textContent?.trim(), term.nextElementSibling!.textContent?.trim()]),
      ).toEqual([
        ['Show or hide trace', '1'],
        ['Show or hide debug', '2'],
        ['Show or hide info', '3'],
        ['Show or hide warn', '4'],
        ['Show or hide error', '5'],
        ['Show or hide fatal', '6'],
        ['All levels', '0'],
      ]);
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
      const chart = within(dialog).getByRole('heading', { name: 'Volume chart' }).parentElement!;
      expect(
        within(chart)
          .getAllByRole('term')
          .map((term) => [
            term.textContent?.trim(),
            [...term.nextElementSibling!.querySelectorAll('kbd')].map((key) => key.textContent),
          ]),
      ).toEqual([
        ['Move between time buckets', ['←', '→']],
        ['Extend the selection', ['⇧ ←', '⇧ →']],
        ['First or last bucket', ['Home', 'End']],
        ['Show the logs in the selection', ['Enter']],
        ['Clear the selection', ['Esc']],
      ]);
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

    it('closes an open suggestion list before the builder on Escape', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('{ArrowDown}');
      await screen.findByRole('listbox', { name: 'Filter key' });

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
      expect(screen.getByRole('dialog', { name: 'Add filter' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveFocus();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus();
    });

    it('returns focus to Add filter after adding a filter', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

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
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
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

  describe('Project column', () => {
    const BILLING_LOG: LogRecord = { ...SECOND, project_id: 2 };

    function columnHeaders(): string[] {
      return within(document.querySelector<HTMLElement>('table[hlmTable]')!)
        .getAllByRole('columnheader')
        .map((header) => header.textContent?.trim() ?? '');
    }

    it('names each record’s Project while several Projects are in view', async () => {
      server.use(
        http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP, BILLING])),
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, BILLING_LOG]))),
      );
      await renderLogs();
      const user = userEvent.setup();

      await waitFor(() =>
        expect(columnHeaders()).toEqual(['Time', 'Level', 'Project', 'Environment', 'Body']),
      );
      expect(
        within(screen.getByText('payment declined').closest('tr')!).getByText('Billing'),
      ).toBeInTheDocument();
      expect(
        within(screen.getByText('checkout failed for user').closest('tr')!).getByText('Shop'),
      ).toBeInTheDocument();

      await user.click(screen.getByText('payment declined'));
      expect(document.getElementById('log-detail-log-2')!.querySelector('td')).toHaveAttribute(
        'colspan',
        '5',
      );
    });

    it('leaves the Project out when one Project is selected', async () => {
      server.use(
        http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP, BILLING])),
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      );
      await renderLogs({ filters: fakeGlobalFilters({ project: [1] }) });
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      expect(columnHeaders()).toEqual(['Time', 'Level', 'Environment', 'Body']);
      await user.click(screen.getByText('checkout failed for user'));
      expect(document.getElementById('log-detail-log-1')!.querySelector('td')).toHaveAttribute(
        'colspan',
        '4',
      );
    });

    it('leaves the Project out when the Installation has only one', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(columnHeaders()).not.toContain('Project');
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

    it('toggles each level with 1 to 6 and shows every level again with 0', async () => {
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
      const levels = screen.getByRole('group', { name: 'Level' });
      const pressed = () =>
        within(levels)
          .getAllByRole('button', { pressed: true })
          .map((button) => button.textContent?.trim());

      await user.keyboard('123456');
      await waitFor(() =>
        expect(pressed()).toEqual(['trace', 'debug', 'info', 'warn', 'error', 'fatal']),
      );
      await waitFor(() =>
        expect(seen.at(-1)).toEqual(['trace', 'debug', 'info', 'warn', 'error', 'fatal']),
      );

      await user.keyboard('5');
      await waitFor(() => expect(pressed()).toEqual(['trace', 'debug', 'info', 'warn', 'fatal']));

      await user.keyboard('0');
      await waitFor(() => expect(seen.at(-1)).toEqual([]));
      expect(pressed()).toEqual(['All']);
    });

    it('presses All while no level is picked, and clicking it shows every level again', async () => {
      const seen: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          seen.push(new URL(request.url).searchParams.getAll('level'));
          return HttpResponse.json(page([LOG]));
        }),
      );
      await renderLogs({ queryParams: { level: ['warn', 'error'] } });
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const all = within(levels).getByRole('button', { name: 'All' });
      expect(all).toHaveAttribute('aria-pressed', 'false');
      expect(all).toHaveAttribute('aria-keyshortcuts', '0');
      expect(all).toHaveAttribute('title', 'All levels (0)');

      await user.click(all);

      await waitFor(() => expect(all).toHaveAttribute('aria-pressed', 'true'));
      expect(seen.at(-1)).toEqual([]);
      expect(within(levels).getAllByRole('button', { pressed: true })).toEqual([all]);
    });

    it('keys each level toggle with the colour its level has in the volume chart', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });

      const swatches = Object.fromEntries(
        ['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((level) => [
          level,
          within(levels)
            .getByRole('button', { name: level })
            .querySelector('[data-level-swatch]')!
            .getAttribute('style'),
        ]),
      );

      expect(swatches).toEqual({
        trace: expect.stringContaining(LEVEL_COLOR.trace),
        debug: expect.stringContaining(LEVEL_COLOR.debug),
        info: expect.stringContaining(LEVEL_COLOR.info),
        warn: expect.stringContaining(LEVEL_COLOR.warn),
        error: expect.stringContaining(LEVEL_COLOR.error),
        fatal: expect.stringContaining(LEVEL_COLOR.fatal),
      });
    });

    it('dims the levels left out of a level filter, and none while every level shows', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const dimmed = () =>
        within(levels)
          .getAllByRole('button')
          .filter((button) => button.classList.contains('text-muted-foreground'))
          .map((button) => button.textContent?.trim());
      expect(dimmed()).toEqual([]);

      await user.click(within(levels).getByRole('button', { name: 'error' }));

      await waitFor(() => expect(dimmed()).toEqual(['trace', 'debug', 'info', 'warn', 'fatal']));
      expect(
        within(levels).getByRole('button', { name: 'warn' }).querySelector('[data-level-swatch]'),
      ).toHaveClass('opacity-35');
    });

    it('names each level’s key on its toggle', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      const error = within(screen.getByRole('group', { name: 'Level' })).getByRole('button', {
        name: 'error',
      });
      expect(error).toHaveAttribute('aria-keyshortcuts', '5');
      expect(error).toHaveAttribute('title', 'error (5)');
    });

    it('leaves digits typed into the search box alone', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.type(screen.getByRole('searchbox', { name: 'Search log body' }), '500');

      expect(
        within(screen.getByRole('group', { name: 'Level' })).getAllByRole('button', {
          pressed: true,
        }),
      ).toEqual([screen.getByRole('button', { name: 'All' })]);
    });

    it('reads out the total the volume chart counted, though only one page is loaded', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            ...timeline(),
            buckets: [
              { start: '2026-07-01T00:10:00.000Z', counts: { error: 31, info: 2000 } },
              { start: '2026-07-01T00:20:00.000Z', counts: { warn: 400 } },
            ],
          }),
        ),
      );
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(countStatus()).toHaveAttribute('role', 'status');
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2,431 log records$/));
    });

    it('says one log record in the singular', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            ...timeline(),
            buckets: [{ start: '2026-07-01T00:10:00.000Z', counts: { error: 1 } }],
          }),
        ),
      );
      await renderLogs();

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^1 log record$/));
    });

    it('counts only the chart buckets inside the selected time window', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            ...timeline(),
            buckets: [
              { start: '2026-07-01T00:09:00.000Z', counts: { info: 50 } },
              { start: '2026-07-01T00:10:00.000Z', counts: { error: 2, info: 5 } },
              { start: '2026-07-01T00:11:00.000Z', counts: { info: 4 } },
              { start: '2026-07-01T00:12:00.000Z', counts: { info: 100 } },
            ],
          }),
        ),
      );
      await renderLogs({
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:12:00.000Z' },
      });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^11 log records$/));
    });

    it('falls back to counting the loaded records when the chart fails to load', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
        http.get(`${BASE}/logs/timeline`, () => new HttpResponse(null, { status: 500 })),
      );
      await renderLogs();

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^1 log record$/));
    });

    it('counts a window that starts exactly where the chart starts', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-07-01T00:00:00.000Z..2026-07-01T00:12:00.000Z' },
      });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
    });

    it('marks the count open-ended when the time window starts before the chart', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-06-30T23:58:00.000Z..2026-07-01T00:12:00.000Z' },
      });
      await screen.findByText('payment declined');

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2\+ log records$/));
    });

    it('counts a window on a weekly chart, whose grid is not aligned to the epoch', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'c-2'))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            from: '2026-06-29T00:00:00.000Z',
            to: '2026-07-10T00:00:00.000Z',
            bucket_seconds: 604800,
            buckets: [
              { start: '2026-06-29T00:00:00.000Z', counts: { info: 40 } },
              { start: '2026-07-06T00:00:00.000Z', counts: { info: 2 } },
            ],
          }),
        ),
      );
      await renderLogs({
        queryParams: { window: '2026-06-29T00:00:00.000Z..2026-07-06T00:00:00.000Z' },
      });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^40 log records$/));
    });

    it('shows no count while the chart reloads for new filters, then the new total', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'c-2'))));
      await renderLogs();
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
      const reloaded = held();
      server.use(
        http.get(`${BASE}/logs/timeline`, () =>
          reloaded.answer(() =>
            HttpResponse.json({
              ...timeline(),
              buckets: [{ start: '2026-07-01T00:10:00.000Z', counts: { error: 2 } }],
            }),
          ),
        ),
      );

      await userEvent.setup().click(screen.getByRole('button', { name: /^error/ }));

      await reloaded.requested;
      await waitFor(() => expect(liveStatus().textContent?.trim()).toBe(''));
      reloaded.release();
      await reloaded.answered;
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2 log records$/));
    });

    it('shows no count while the first page of a trace’s records loads', async () => {
      const first = held();
      server.use(
        http.get(`${BASE}/logs`, () => first.answer(() => HttpResponse.json(page([LOG])))),
      );
      await renderLogs({ queryParams: { trace_id: 'trace-abc' } });

      await first.requested;
      expect(liveStatus().textContent?.trim()).toBe('');
      first.release();
      await first.answered;
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^1 log record$/));
    });

    it('marks the count open-ended when the time window doesn’t line up with the chart', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-07-01T00:10:30.000Z..2026-07-01T00:12:00.000Z' },
      });
      await screen.findByText('payment declined');

      expect(countStatus()).toHaveTextContent(/^2\+ log records$/);
    });

    it('keeps the count at zero when nothing matches', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json({ ...timeline(), buckets: [] })),
      );
      await renderLogs({ queryParams: { query: 'nothing like this' } });
      await screen.findByRole('heading', { name: /No log records/ });

      expect(countStatus()).toHaveTextContent(/^0 log records$/);
    });

    it('counts a trace’s records, which have no chart, open-ended while more can load', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.has('cursor')
            ? HttpResponse.json(page([{ ...LOG, id: 'log-3', body: 'third' }]))
            : HttpResponse.json(page([LOG, SECOND], 'cursor-2')),
        ),
      );
      await renderLogs({ queryParams: { trace_id: 'trace-abc' } });
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      expect(countStatus()).toHaveTextContent(/^2\+ log records$/);

      await user.click(screen.getByRole('button', { name: 'Load more' }));

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^3 log records$/));
    });

    it('ends the list without a range phrase when the range is all time', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ filters: fakeGlobalFilters({ range: 'all' }) });
      await screen.findByText('checkout failed for user');

      expect(screen.getByText('No older log records.').textContent).toBe('No older log records.');
    });

    it('says the list ended within the search and filters when they are set', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ queryParams: { query: 'checkout', level: 'error' } });

      expect(
        await screen.findByText(
          'No older log records match “checkout” and the current filters in the last 14 days.',
        ),
      ).toBeInTheDocument();
    });

    it('marks the end of the list only once no older page remains', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(screen.queryByText(/^No older log records/)).not.toBeInTheDocument();
    });

    it('names the Environment Names and the time window the list ended in', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({
        filters: fakeGlobalFilters({ environments: ['prod', 'staging'] }),
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
      });

      expect(
        await screen.findByText(
          'No older log records in prod, staging in the selected time window.',
        ),
      ).toBeInTheDocument();
    });
  });

  describe('live tail', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    });

    it('keeps the count and live status regions in place across turning live tail on and off', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const count = countStatus();
      const status = liveStatus();
      expect(count).toHaveTextContent(/^7 log records$/);
      expect(status).toBeEmptyDOMElement();
      const toggle = screen.getByRole('switch', { name: 'Live tail' });
      expect(toggle).toHaveAttribute('aria-describedby', 'logs-count');

      const source = await startLive();
      source.open();

      await waitFor(() => expect(status).toHaveTextContent(/^Streaming$/));
      expect(countStatus()).toBe(count);
      expect(liveStatus()).toBe(status);
      expect(count).toBeEmptyDOMElement();

      await userEvent.setup().click(toggle);

      await waitFor(() => expect(count).toHaveTextContent(/^7 log records$/));
      expect(countStatus()).toBe(count);
      expect(liveStatus()).toBe(status);
      expect(status).toBeEmptyDOMElement();
    });

    it('reports the connection state beside the switch', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');

      const source = await startLive();
      expect(liveStatus()).toHaveTextContent('Connecting…');
      expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveAttribute(
        'aria-describedby',
        'logs-status logs-last-record',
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
      expect(liveStatus()).toHaveTextContent(/^Held while a record is open$/);
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show 1 new log records' }));

      expect(await screen.findByText('held while reading')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Held while a record is open$/);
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
      expect(liveStatus()).toHaveTextContent(/^Held while scrolled down$/);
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
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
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

      await waitFor(() => expect(TestBed.inject(Router).url).toContain('window='));
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(source.closed).toBe(false);
      expect(screen.getByText('streamed before the window changed')).toBeInTheDocument();
      expect(screen.getByText('Loaded before live tail started')).toBeInTheDocument();
    });

    it('switches live tail on and off from its label', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const router = TestBed.inject(Router);
      const user = userEvent.setup();

      await user.click(screen.getByText('Live tail'));
      await waitFor(() => expect(router.url).toContain('live=true'));
      expect(screen.getByRole('switch', { name: 'Live tail' })).toBeChecked();

      await user.click(screen.getByText('Live tail'));
      await waitFor(() => expect(router.url).not.toContain('live=true'));
    });

    it('writes live=true to the URL when switched on', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await startLive();

      expect(TestBed.inject(Router).url).toContain('live=true');
    });

    describe('last arrival', () => {
      function lastRecord(): HTMLElement | null {
        return document.getElementById('logs-last-record');
      }

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('says no records have arrived once the stream opens', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        expect(lastRecord()).toBeInTheDocument();
        expect(lastRecord()!.textContent!.trim()).toBe('');

        source.open();

        await waitFor(() => expect(lastRecord()).toHaveTextContent('no records yet'));
      });

      it('ticks coarsely after the last record, outside the live region', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');
        expect(lastRecord()).toHaveTextContent('last record just now');

        vi.advanceTimersByTime(24_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 20 s ago'));
        vi.advanceTimersByTime(5_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 20 s ago'));
        vi.advanceTimersByTime(110_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 2 min ago'));
        vi.advanceTimersByTime(3_600_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record over an hour ago'));

        expect(lastRecord()!.closest('[role="status"], [aria-live]')).toBeNull();
        expect(liveStatus()).toHaveTextContent(/^Streaming$/);
        expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveAttribute(
          'aria-describedby',
          'logs-status logs-last-record',
        );
      });

      it('moves to the next step exactly at 10 s, 1 min and 1 h', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');

        vi.advanceTimersByTime(10_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 10 s ago'));
        vi.advanceTimersByTime(50_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 1 min ago'));
        vi.advanceTimersByTime(3_540_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record over an hour ago'));
      });

      it('keeps the last arrival through a dropped connection', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');
        vi.advanceTimersByTime(45_000);

        source.fail(FakeEventSource.CONNECTING);

        await waitFor(() => expect(liveStatus()).toHaveTextContent('Reconnecting…'));
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 40 s ago'));
      });

      it('forgets the last arrival when live tail stops', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');

        await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
        await waitFor(() => expect(lastRecord()).not.toBeInTheDocument());
        const next = await startLive();
        next.open();

        await waitFor(() => expect(lastRecord()).toHaveTextContent('no records yet'));
      });
    });

    describe('the global time range', () => {
      it('is held while live tail is on and released when it stops', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const hold = TestBed.inject(RangeHold);
        expect(hold.reason()).toBeNull();

        await startLive();
        expect(hold.reason()).toBe('Live tail ignores the time range');

        await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
        await waitFor(() => expect(hold.reason()).toBeNull());
      });

      it('is released when the page closes during live tail', async () => {
        const { fixture } = await renderLogs({ queryParams: { live: 'true' } });
        await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
        const hold = TestBed.inject(RangeHold);
        expect(hold.reason()).toBe('Live tail ignores the time range');

        fixture.destroy();

        expect(hold.reason()).toBeNull();
      });
    });

    describe('the l key', () => {
      it.each(['metaKey', 'ctrlKey', 'altKey'])(
        'leaves live tail alone with %s held',
        async (modifier) => {
          await renderLogs();
          await screen.findByText('checkout failed for user');

          expect(fireEvent.keyDown(document, { key: 'l', [modifier]: true })).toBe(true);

          expect(screen.getByRole('switch', { name: 'Live tail' })).not.toBeChecked();
          expect(TestBed.inject(Router).url).not.toContain('live=');
        },
      );

      it('turns live tail on and off', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const user = userEvent.setup();
        const toggle = screen.getByRole('switch', { name: 'Live tail' });

        await user.keyboard('l');
        await waitFor(() => expect(toggle).toBeChecked());
        expect(FakeEventSource.instances).toHaveLength(1);

        await user.keyboard('l');
        await waitFor(() => expect(toggle).not.toBeChecked());
        expect(FakeEventSource.instances[0].closed).toBe(true);
      });

      it('types into the search box instead', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const user = userEvent.setup();

        await user.click(screen.getByRole('searchbox', { name: 'Search log body' }));
        await user.keyboard('l');

        expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveValue('l');
        expect(screen.getByRole('switch', { name: 'Live tail' })).not.toBeChecked();
        expect(FakeEventSource.instances).toHaveLength(0);
      });

      it('is listed in the shortcuts help', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const user = userEvent.setup();

        await user.keyboard('?');

        const dialog = await screen.findByRole('dialog');
        const group = within(dialog).getByRole('heading', { name: 'Logs' }).parentElement!;
        const term = within(group).getByText('Turn live tail on or off');
        expect(term.nextElementSibling).toHaveTextContent('l');
      });
    });
  });

  describe('a trace’s log records', () => {
    const EARLY: LogRecord = { ...LOG, id: 'early', body: 'early record' };
    const MIDDLE: LogRecord = { ...LOG, id: 'middle', body: 'middle record' };
    const LATE: LogRecord = { ...LOG, id: 'late', body: 'late record' };

    function answerTrace(whole: LogPage, filtered: LogPage | 500): URLSearchParams[] {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          requests.push(params);
          if ([...params.keys()].join() === 'trace_id') return HttpResponse.json(whole);
          return filtered === 500
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json(filtered);
        }),
      );
      return requests;
    }

    function coverageNote(): HTMLElement | null {
      return document.querySelector<HTMLElement>('[data-trace-coverage]');
    }

    it('hides the chart and asks for no volume while a trace is filtered', async () => {
      answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY, MIDDLE, LATE]));
      const network = watchNetwork();
      await renderLogs({
        filters: fakeGlobalFilters({ range: 'all' }),
        queryParams: { trace_id: 'trace-abc' },
      });

      expect(await screen.findByText('late record')).toBeInTheDocument();
      await network.idle();
      expect(network.paths).not.toContain('/logs/timeline');
      expect(screen.queryByText('Log volume by level')).not.toBeInTheDocument();
    });

    it('says how many of the trace’s records the filters leave out, and links all of them', async () => {
      const requests = answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY, LATE]));
      await renderLogs({
        filters: fakeGlobalFilters({ project: [1], range: '24h' }),
        queryParams: { trace_id: 'trace-abc', level: 'error' },
      });

      const note = await waitFor(() => {
        const found = coverageNote();
        if (!found) throw new Error('no coverage note');
        return found;
      });
      expect(note.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        '2 of this trace’s 3 log records match your filters. Show all 3',
      );
      expect(within(note).getByRole('link', { name: 'Show all 3' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc&range=all',
      );
      expect(requests.some((params) => [...params.keys()].join() === 'trace_id')).toBe(true);
    });

    it('says nothing about left-out records when the filters keep the whole trace', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY, MIDDLE, LATE]));
      await renderLogs({ queryParams: { trace_id: 'trace-abc' } });

      expect(await screen.findByText('late record')).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('says nothing about left-out records while more filtered records are still to load', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY], 'more'));
      await renderLogs({ queryParams: { trace_id: 'trace-abc', level: 'error' } });

      expect(await screen.findByText('early record')).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('says nothing about left-out records when the trace has more than one page', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE], 'more'), page([EARLY]));
      await renderLogs({ queryParams: { trace_id: 'trace-abc', level: 'error' } });

      expect(await screen.findByText('early record')).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('says nothing about left-out records when the list fails', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE]), 500);
      await renderLogs({ queryParams: { trace_id: 'trace-abc', level: 'error' } });

      expect(
        await screen.findByRole('heading', { name: 'Couldn’t load log records.' }),
      ).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('asks for the whole trace only while a trace is filtered', async () => {
      const network = watchNetwork();
      const requests = answerTrace(page([LOG]), page([LOG]));
      await renderLogs();

      expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
      await network.idle();
      expect(requests.some((params) => params.has('trace_id'))).toBe(false);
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
        '/logs?trace_id=trace-abc&range=all',
      );
    });

    it('lists the trace’s logs from every Project, Environment and time', async () => {
      await renderLogs({
        filters: fakeGlobalFilters({ project: [1], environments: ['prod'], range: '24h' }),
      });

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Logs in this trace →' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc&range=all',
      );
      expect(await within(related).findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?project=1&environment=prod&range=24h&span=span-1',
      );
    });

    it('opens the record’s context across every Project in its Environment Name', async () => {
      await renderLogs({ filters: fakeGlobalFilters({ project: [1, 2] }) });

      const related = await expandAndFindRelated();

      const params = hrefParams(within(related).getByRole('link', { name: 'Context ±30 sec →' }));
      expect(params.getAll('project')).toEqual([]);
      expect(params.getAll('environment')).toEqual(['prod']);
      expect(params.get('context')).toBe('log-1');
      expect(params.get('at')).toBe('2026-07-01T00:00:00Z');
    });

    it('carries the view it was opened from into the context, so leaving can return to it', async () => {
      await renderLogs({
        queryParams: { level: 'error', query: 'checkout', attr: 'user.id=7' },
        filters: fakeGlobalFilters({ project: [1, 2], range: '7d' }),
      });

      const related = await expandAndFindRelated();

      const params = hrefParams(within(related).getByRole('link', { name: 'Context ±30 sec →' }));
      expect(params.getAll('project')).toEqual([]);
      expect(params.get('context')).toBe('log-1');
      expect(params.get('back')).toBe(
        'project=1&project=2&range=7d&level=error&attr=user.id%3D7&query=checkout',
      );
    });

    it('carries a selected window into the context, to restore it on leaving', async () => {
      const window = '2026-07-01T00:00:00.000Z..2026-07-01T01:00:00.000Z';
      await renderLogs({ queryParams: { window } });

      const related = await expandAndFindRelated();

      expect(
        hrefParams(within(related).getByRole('link', { name: 'Context ±30 sec →' })).get('back'),
      ).toBe(new URLSearchParams({ window }).toString());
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
      ).toEqual(['Context ±30 sec →', 'Release shop@1.0.0 →']);
    });
  });

  describe('the selected window’s badge', () => {
    function local(day: number, h: number, m: number, sec: number, ms = 0): string {
      return new Date(2026, 6, day, h, m, sec, ms).toISOString();
    }

    async function badgeFor(from: string, to: string): Promise<string> {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ queryParams: { window: `${from}..${to}` } });
      await screen.findByText('Log volume by level');
      const badge = await screen.findByRole('button', {
        name: 'Clear the selected time window',
      });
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
        .map((cells) => cells[3].querySelector('[data-log-body]')?.textContent?.trim() ?? '');
    }

    it('loads both sides of the target with the page filters off', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ attr: 'user.id=1', trace_id: 'other', release: 'shop@1' });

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

    it('narrows both sides of the target by its own level and search', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'error', query: 'boom' });

      await screen.findByRole('navigation', { name: 'Related' });
      expect(seen.map(({ order, filters }) => [order, filters])).toEqual(
        expect.arrayContaining([
          [null, ['level', 'query']],
          ['asc', ['level', 'query']],
        ]),
      );
    });

    it('carries its level and search into the wider context and the full list', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'error', query: 'boom' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      for (const name of ['Widen to ±2 min', 'Open in full list']) {
        const params = hrefParams(within(bar).getByRole('link', { name }));
        expect(params.getAll('level')).toEqual(['error']);
        expect(params.get('query')).toBe('boom');
      }
    });

    it('says when its level or search filter hides the target record', async () => {
      answerContext(page([]), page([record('older-1', -1000)]));
      await renderContext({ level: 'error' });

      expect(
        await screen.findByText('Your level or search filter hides the target record.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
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
      expect(bar).toHaveTextContent('±30 sec around Jul 1, 13:24:07.412');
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

    it('names the Environment Name it shows', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(await within(bar).findByText('in prod')).toBeInTheDocument();
    });

    it('says when a context link names no Environment Name', async () => {
      answerContext(page([]), page([TARGET]));
      await renderLogs({ queryParams: { context: 'target', at: AT.toISOString() } });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('in all environments');
    });

    it('offers no Project scope with a single Project', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      const bar = await screen.findByRole('region', { name: 'Context' });
      await screen.findByRole('navigation', { name: 'Related' });
      expect(within(bar).queryByRole('group', { name: 'Projects' })).not.toBeInTheDocument();
    });

    describe('across several Projects', () => {
      beforeEach(() => {
        server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP, BILLING])));
      });

      it('shows every Project and narrows to the target’s Project in one click', async () => {
        const seen = answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        const filters = fakeGlobalFilters({ environments: ['prod'] });
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters,
        });

        const scope = await screen.findByRole('group', { name: 'Projects' });
        const all = within(scope).getByRole('button', { name: 'All projects' });
        const only = await within(scope).findByRole('button', { name: 'Billing only' });
        expect(all).toHaveAttribute('aria-pressed', 'true');
        expect(only).toHaveAttribute('aria-pressed', 'false');
        expect(seen[0].scope).toBe('/prod');

        await userEvent.setup().click(only);

        expect(filters.setProjects).toHaveBeenCalledWith([2]);
        expect(only).toHaveAttribute('aria-pressed', 'true');
        expect(all).toHaveAttribute('aria-pressed', 'false');
        await waitFor(() => expect(seen.at(-1)?.scope).toBe('2/prod'));
      });

      it('keeps the Project scope when a level filter hides the target', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            if (params.get('order') === 'asc') return HttpResponse.json(page([]));
            return HttpResponse.json(
              page(
                params.has('level')
                  ? [record('shop-warn', -1000, { project_id: 1, level: 'warn' })]
                  : [{ ...TARGET, project_id: 2 }],
              ),
            );
          }),
        );
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ environments: ['prod'] }),
        });
        const scope = await screen.findByRole('group', { name: 'Projects' });
        await within(scope).findByRole('button', { name: 'Billing only' });

        await userEvent.setup().click(screen.getByRole('button', { name: 'warn' }));

        await screen.findByText('Your level or search filter hides the target record.');
        const kept = screen.getByRole('group', { name: 'Projects' });
        expect(within(kept).getByRole('button', { name: 'Billing only' })).toBeInTheDocument();
        expect(within(kept).queryByRole('button', { name: 'Shop only' })).not.toBeInTheDocument();
      });

      it('falls back to the single selected Project while the target is not among the records', async () => {
        answerContext(page([]), page([]));
        await renderContext();

        await screen.findByText('The target record isn’t in this window any more.');
        expect(
          within(screen.getByRole('group', { name: 'Projects' })).getByRole('button', {
            name: 'Shop only',
          }),
        ).toHaveAttribute('aria-pressed', 'true');
      });

      it('offers no Project scope while neither the target nor a single Project names one', async () => {
        answerContext(page([]), page([]));
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ environments: ['prod'] }),
        });

        await screen.findByText('The target record isn’t in this window any more.');
        expect(screen.queryByRole('group', { name: 'Projects' })).not.toBeInTheDocument();
      });

      it('presses neither scope for a selection of several Projects', async () => {
        answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ project: [2, 1], environments: ['prod'] }),
        });

        const scope = await screen.findByRole('group', { name: 'Projects' });
        expect(await within(scope).findByRole('button', { name: 'Billing only' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
        expect(within(scope).getByRole('button', { name: 'All projects' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
      });

      it('presses neither scope when another single Project is picked', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const shown = !params.has('project') && params.get('order') !== 'asc';
            return HttpResponse.json(page(shown ? [{ ...TARGET, project_id: 2 }] : []));
          }),
        );
        const filters = fakeGlobalFilters({ environments: ['prod'] });
        await renderLogs({ queryParams: { context: 'target', at: AT.toISOString() }, filters });
        const scope = await screen.findByRole('group', { name: 'Projects' });
        await within(scope).findByRole('button', { name: 'Billing only' });

        filters.setProjects([1]);

        await screen.findByText('The target record isn’t in this window any more.');
        expect(within(scope).getByRole('button', { name: 'Billing only' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
        expect(within(scope).getByRole('button', { name: 'All projects' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
      });

      it('forgets the earlier target’s Project when another context opens', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const first = params.get('from') === iso(-30_000) && params.get('order') !== 'asc';
            return HttpResponse.json(page(first ? [{ ...TARGET, project_id: 2 }] : []));
          }),
        );
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ environments: ['prod'] }),
        });
        const scope = await screen.findByRole('group', { name: 'Projects' });
        await within(scope).findByRole('button', { name: 'Billing only' });

        await TestBed.inject(Router).navigateByUrl(
          `/?context=other&at=${encodeURIComponent(iso(3_600_000))}`,
        );

        await screen.findByText('The target record isn’t in this window any more.');
        expect(screen.queryByRole('group', { name: 'Projects' })).not.toBeInTheDocument();
      });

      it('widens back to every Project', async () => {
        answerContext(page([]), page([TARGET]));
        const filters = fakeGlobalFilters({ project: [1], environments: ['prod'] });
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters,
        });

        const scope = await screen.findByRole('group', { name: 'Projects' });
        expect(within(scope).getByRole('button', { name: 'Shop only' })).toHaveAttribute(
          'aria-pressed',
          'true',
        );

        await userEvent.setup().click(within(scope).getByRole('button', { name: 'All projects' }));

        expect(filters.setProjects).toHaveBeenCalledWith([]);
      });
    });

    it('leaves to the view it was opened from, and keeps it while widening', async () => {
      answerContext(page([record('newer-1', 1000)]), page([TARGET]));
      const back = 'project=1&project=2&range=7d&level=error&query=checkout';
      await renderContext({ back });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(within(bar).getByRole('link', { name: 'Leave context' })).toHaveAttribute(
        'href',
        `/logs?${back}`,
      );
      expect(
        hrefParams(within(bar).getByRole('link', { name: 'Widen to ±2 min' })).get('back'),
      ).toBe(back);
      expect(
        hrefParams(within(bar).getByRole('link', { name: 'Open in full list' })).has('back'),
      ).toBe(false);

      await userEvent.setup().click(await screen.findByText('newer-1'));
      expect(
        hrefParams(await screen.findByRole('link', { name: 'Context ±30 sec →' })).get('back'),
      ).toBe(back);
    });

    it('never leaves into another context, whatever a hand-edited back names', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ back: 'level=error&context=other&at=2026-07-01T00:00:00Z&pad=600' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(within(bar).getByRole('link', { name: 'Leave context' })).toHaveAttribute(
        'href',
        '/logs?level=error',
      );
    });

    it('offers no wider context at ±10 min', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ pad: '600' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('±10 min around');
      expect(within(bar).queryByRole('link', { name: /^Widen/ })).not.toBeInTheDocument();

      const followed = followedLinks();
      await userEvent.setup().keyboard(']?');
      const dialog = await screen.findByRole('dialog');
      expect(followed).toEqual([]);
      expect(within(dialog).queryByText('Widen the context')).not.toBeInTheDocument();
      expect(within(dialog).getByText('Leave context')).toBeInTheDocument();
    });

    it('widens the context to the next padding with ] and leaves it with Escape', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ back: 'range=7d&level=error' });
      const bar = await screen.findByRole('region', { name: 'Context' });
      const widen = within(bar).getByRole('link', { name: 'Widen to ±2 min' });
      const leave = within(bar).getByRole('link', { name: 'Leave context' });
      const followed = followedLinks();

      await userEvent.setup().keyboard(']{Escape}');

      expect(followed).toEqual([widen.getAttribute('href'), '/logs?range=7d&level=error']);
      expect(widen).toHaveAttribute('aria-keyshortcuts', ']');
      expect(within(bar).getByRole('link', { name: 'Widen to ±10 min' })).not.toHaveAttribute(
        'aria-keyshortcuts',
      );
      expect(leave).toHaveAttribute('aria-keyshortcuts', 'Escape');
      expect(leave).toHaveAttribute('title', 'Leave context (Esc)');
    });

    describe('focus after leaving', () => {
      async function leave(how: (bar: HTMLElement) => Promise<void>): Promise<void> {
        const bar = await screen.findByRole('region', { name: 'Context' });
        await how(bar);
        await waitFor(() =>
          expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument(),
        );
      }

      it('returns to the target’s row after a click on ✕', async () => {
        answerContext(page([]), page([record('older-1', -1000), TARGET]));
        await renderContext();

        await leave((bar) =>
          userEvent.setup().click(within(bar).getByRole('link', { name: 'Leave context' })),
        );

        await waitFor(() => expect(rowToggle('the target')).toHaveFocus());
      });

      it('returns to the target’s row after Enter on ✕', async () => {
        answerContext(page([]), page([record('older-1', -1000), TARGET]));
        await renderContext();

        await leave(async (bar) => {
          within(bar).getByRole('link', { name: 'Leave context' }).focus();
          await userEvent.setup().keyboard('{Enter}');
        });

        await waitFor(() => expect(rowToggle('the target')).toHaveFocus());
      });

      it('leaves focus on the row it was on after Escape', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            if (params.get('order') === 'asc') return HttpResponse.json(page([]));
            const fullList = params.get('to') === null;
            return HttpResponse.json(
              page([
                ...(fullList ? [record('full-list-only', 5000)] : []),
                record('older-1', -1000),
                TARGET,
              ]),
            );
          }),
        );
        await renderContext();
        await screen.findByText('older-1');

        await leave(async () => {
          rowToggle('older-1').focus();
          await userEvent.setup().keyboard('{Escape}');
        });

        await screen.findByText('full-list-only');
        expect(rowToggle('older-1')).toHaveFocus();
      });

      it.each(['Control', 'Meta', 'Shift', 'Alt'])(
        'ignores a %s-click on ✕, which leaves the context in place',
        async (modifier) => {
          answerContext(page([]), page([record('older-1', -1000), TARGET]));
          await renderContext();
          const bar = await screen.findByRole('region', { name: 'Context' });
          const user = userEvent.setup();

          await user.keyboard(`{${modifier}>}`);
          await user.click(within(bar).getByRole('link', { name: 'Leave context' }));
          await user.keyboard(`{/${modifier}}`);
          (document.activeElement as HTMLElement).blur();
          const network = watchNetwork();
          await TestBed.inject(Router).navigateByUrl('/logs');

          await waitFor(() =>
            expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument(),
          );
          await screen.findByText('older-1');
          await network.idle();
          expect(document.body).toHaveFocus();
        },
      );

      it('returns to the target’s row after Open in full list', async () => {
        answerContext(page([]), page([record('older-1', -1000), TARGET]));
        await renderContext();

        await leave((bar) =>
          userEvent.setup().click(within(bar).getByRole('link', { name: 'Open in full list' })),
        );

        await waitFor(() => expect(rowToggle('the target')).toHaveFocus());
      });

      it('falls back to the first row when the list no longer holds the target', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const inContext = params.get('to') !== null;
            return HttpResponse.json(
              page(inContext ? (params.get('order') === 'asc' ? [] : [TARGET]) : [LOG]),
            );
          }),
        );
        await renderContext();

        await leave((bar) =>
          userEvent.setup().click(within(bar).getByRole('link', { name: 'Leave context' })),
        );

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });
    });

    it('closes the shortcuts help on Escape without leaving the context', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });
      const user = userEvent.setup();
      await user.keyboard('?');
      await screen.findByRole('dialog');
      const followed = followedLinks();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(followed).toEqual([]);
    });

    it('keeps the level toggles and search but drops field filters, the chart and live tail', async () => {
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
      expect(screen.getByRole('button', { name: 'error' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Search log body…')).toBeInTheDocument();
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
      expect(screen.getByText('No older log records within ±30 sec.')).toBeInTheDocument();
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

    it('offers no field filters, since the context view takes only levels and search', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.getByText('trace-abc')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Filter logs by/ })).not.toBeInTheDocument();
    });

    it('lists only the keys that work in the context view', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      expect(shortcutGroups(dialog)).toEqual(['Logs', 'Levels', 'Context', 'Help']);
      expect(within(dialog).getByText('Next log record')).toBeInTheDocument();
      expect(within(dialog).getByText('Search')).toBeInTheDocument();
      expect(within(dialog).queryByText('Live tail')).not.toBeInTheDocument();
      expect(within(dialog).getByText('Widen the context')).toBeInTheDocument();
      expect(within(dialog).getByText('Leave context')).toBeInTheDocument();
    });

    it('focuses its search box on /', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      await userEvent.setup().keyboard('/');

      expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveFocus();
    });

    it('toggles levels with the level keys', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'warn' });
      await screen.findByRole('navigation', { name: 'Related' });
      const router = TestBed.inject(Router);

      await userEvent.setup().keyboard('5');

      await waitFor(() =>
        expect(new URL(router.url, 'http://x').searchParams.getAll('level')).toEqual([
          'warn',
          'error',
        ]),
      );
    });

    it('ignores the live tail key, since the context view is a fixed window', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      expect(fireEvent.keyDown(document, { key: 'l' })).toBe(true);
      await userEvent.setup().keyboard('l');

      expect(TestBed.inject(Router).url).not.toContain('live=');
      expect(FakeEventSource.instances).toHaveLength(0);
    });

    it('turns live tail on with the same key once back in the full list', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });
      const router = TestBed.inject(Router);
      await router.navigate([], {
        queryParams: { context: null, at: null },
        queryParamsHandling: 'merge',
      });
      await screen.findByRole('switch', { name: 'Live tail' });

      await userEvent.setup().keyboard('l');

      await waitFor(() => expect(router.url).toContain('live=true'));
      expect(FakeEventSource.instances).toHaveLength(1);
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

    it('keeps the volume chart and its dotted baseline when a filter leaves the range without records', async () => {
      noLogs();
      const { container } = await renderLogs({ queryParams: { level: 'error' } });
      await screen.findByRole('heading', { name: /^No log records/ });

      expect(await screen.findByText('Log volume by level')).toBeInTheDocument();
      expect(container.querySelectorAll('[data-empty-run]')).toHaveLength(1);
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

    describe('focus after an empty-state button', () => {
      function emptyWhen(narrowed: (params: URLSearchParams) => boolean): void {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) =>
            HttpResponse.json(
              page(narrowed(new URL(request.url).searchParams) ? [] : [LOG, SECOND]),
            ),
          ),
          http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
        );
      }

      async function press(name: string): Promise<void> {
        await userEvent.setup().click(await screen.findByRole('button', { name }));
      }

      it('moves to the first row once Clear search brings records back', async () => {
        emptyWhen((params) => params.has('query'));
        await renderLogs({ queryParams: { query: 'chekout' } });

        await press('Clear search');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Clear filters brings records back', async () => {
        emptyWhen((params) => params.has('level'));
        await renderLogs({ queryParams: { level: 'error' } });

        await press('Clear filters');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Show all environments brings records back', async () => {
        emptyWhen((params) => params.has('environment'));
        await renderLogs({ filters: fakeGlobalFilters({ environments: ['prod'] }) });

        await press('Show all environments');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Clear time window brings records back', async () => {
        emptyWhen((params) => params.has('to'));
        await renderLogs({
          queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:20:00.000Z' },
        });

        await press('Clear time window');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Widen brings records back', async () => {
        emptyWhen((params) => params.get('from') === '2026-06-17T00:00:00.000Z');
        const filters = fakeGlobalFilters({ from: '2026-06-17T00:00:00.000Z' });
        filters.setRange.mockImplementation((key) => {
          filters.range.set(key);
          filters.from.set('2026-06-01T00:00:00.000Z');
        });
        await renderLogs({ filters });

        await press('Widen to last 30 days');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves focus only once, not on every later load', async () => {
        const answered: string[] = [];
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            answered.push(params.get('from') ?? '');
            return HttpResponse.json(page(params.has('query') ? [] : [LOG, SECOND]));
          }),
          http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
        );
        const filters = fakeGlobalFilters({ from: '2026-06-17T00:00:00.000Z' });
        await renderLogs({ filters, queryParams: { query: 'chekout' } });
        await press('Clear search');
        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
        (document.activeElement as HTMLElement).blur();
        const network = watchNetwork();

        filters.from.set('2026-06-01T00:00:00.000Z');

        await waitFor(() => expect(answered).toContain('2026-06-01T00:00:00.000Z'));
        await network.idle();
        expect(document.body).toHaveFocus();
      });

      it('forgets the focus move once a press leaves the list empty', async () => {
        let widened = false;
        let later = false;
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const from = new URL(request.url).searchParams.get('from');
            if (from === '2026-06-01T00:00:00.000Z') widened = true;
            if (from === '2026-05-01T00:00:00.000Z') later = true;
            return HttpResponse.json(page(later ? [LOG] : []));
          }),
          http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
        );
        const filters = fakeGlobalFilters({ from: '2026-06-17T00:00:00.000Z' });
        filters.setRange.mockImplementation((key) => {
          filters.range.set(key);
          filters.from.set('2026-06-01T00:00:00.000Z');
        });
        await renderLogs({ filters });
        await press('Widen to last 30 days');
        await waitFor(() => expect(widened).toBe(true));
        await screen.findByRole('heading', { name: /^No log records in the last 30 days/ });
        (document.activeElement as HTMLElement).blur();
        const network = watchNetwork();

        filters.from.set('2026-05-01T00:00:00.000Z');

        await screen.findByText('checkout failed for user');
        await network.idle();
        expect(document.body).toHaveFocus();
      });

      it('moves to the search box when the list stays empty', async () => {
        emptyWhen((params) => params.has('level'));
        await renderLogs({ queryParams: { query: 'chekout', level: 'error' } });

        await press('Clear search');

        await screen.findByRole('heading', { name: /^No log records match the current filters/ });
        await waitFor(() =>
          expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveFocus(),
        );
      });
    });

    it('announces a search that matched nothing, and each change to it', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(emptyTimeline())),
      );
      await renderLogs();
      const user = userEvent.setup();
      await waitFor(() =>
        expect(resultAnnouncer()).toHaveTextContent('No log records in the last 14 days.'),
      );

      await user.type(screen.getByPlaceholderText('Search log body…'), 'chekout');

      await waitFor(() =>
        expect(resultAnnouncer()).toHaveTextContent(
          'No log records match “chekout” in the last 14 days.',
        ),
      );
    });

    it('announces a search that matched nothing even while a copy is being reported', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          HttpResponse.json(page(new URL(request.url).searchParams.has('query') ? [] : [LOG])),
        ),
      );
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));
      await waitFor(() => expect(announcer()).toHaveTextContent('Copied the log record as JSON.'));

      await user.type(screen.getByPlaceholderText('Search log body…'), 'zz');

      await waitFor(() =>
        expect(resultAnnouncer()).toHaveTextContent(
          'No log records match “zz” in the last 14 days.',
        ),
      );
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
