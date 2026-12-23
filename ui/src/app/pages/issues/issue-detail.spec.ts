import { formatDate } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Params, Router, TitleStrategy, provideRouter } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import type { Mock } from 'vitest';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { deferred, held } from '../../../mocks/deferred';
import { Feedback } from '../../core/feedback';
import { GlobalFilters } from '../../core/filters';
import { IssueTrail } from '../../core/issue-trail';
import { SelfMonitoring } from '../../core/self-monitoring';
import { PageTitle } from '../../core/page-title';
import {
  EventDetail,
  EventFrequency,
  EventPage,
  IssueDetail,
  IssuePage,
  IssueState,
  IssueStatus,
  LogRecord,
  Project,
  StackFrame,
} from '../../core/models';
import { IssueDetailPage } from './issue-detail';

const BASE = '*/api/internal';

const UNRESOLVED_STATE: IssueState = { status: 'unresolved', drops_new_events: false };

const ISSUE: IssueDetail = {
  id: 1,
  project_id: 1,
  title: 'TypeError: cannot read x',
  culprit: 'cart.service.ts',
  level: 'error',
  status: 'unresolved',
  first_seen: '2026-06-01T00:00:00Z',
  last_seen: '2026-07-01T00:00:00Z',
  event_count: 42,
  users_affected: 7,
  drops_new_events: false,
  dropped_event_count: 0,
  last_dropped_at: null,
  env_stats: [{ environment: 'prod', event_count: 42, last_seen: '2026-07-01T00:00:00Z' }],
  first_release: null,
  last_release: null,
};

const FREQUENCY: EventFrequency = {
  from: '2026-06-17T00:00:00Z',
  to: '2026-07-01T00:00:00Z',
  bucket_seconds: 21_600,
  buckets: [
    { start: '2026-06-30T12:00:00Z', count: 0 },
    { start: '2026-06-30T18:00:00Z', count: 5 },
    { start: '2026-07-01T00:00:00Z', count: 2 },
  ],
};

const EVENT: EventDetail = {
  id: 'evt-1',
  timestamp: '2026-07-01T00:00:00Z',
  environment: 'prod',
  release: 'shop@1.0.0',
  level: 'error',
  message: null,
  user_ident: null,
  trace_id: null,
  project_id: 1,
  issue_id: 1,
  exception_type: 'TypeError',
  symbolication_status: 'symbolicated',
  prev_event_id: null,
  next_event_id: null,
  data: {
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'cannot read x',
          stacktrace: {
            frames: [
              {
                filename: 'cart.service.ts',
                function: 'checkout',
                lineno: 12,
                in_app: true,
              },
            ],
          },
        },
      ],
    },
  },
};

const SHOP: Project = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  platform: null,
  created_at: '2026-01-01T00:00:00Z',
};
const BILLING: Project = { ...SHOP, id: 2, slug: 'billing', name: 'Billing' };

function serveProjects(projects: Project[]): Promise<void> {
  const call = held();
  call.release();
  server.use(http.get(`${BASE}/projects`, () => call.answer(() => HttpResponse.json(projects))));
  return call.answered;
}

function eventPage(): EventPage {
  return { events: [{ ...EVENT }], next_cursor: null };
}

function seedHandlers(issue: IssueDetail = ISSUE, event: EventDetail = EVENT) {
  server.use(
    http.get(`${BASE}/issues/:id`, () => HttpResponse.json(issue)),
    http.get(`${BASE}/issues/:id/events`, () => HttpResponse.json(eventPage())),
    http.get(`${BASE}/events/:id`, () => HttpResponse.json(event)),
    http.get(`${BASE}/issues`, () => HttpResponse.json(NO_ISSUES)),
  );
}

const NO_ISSUES: IssuePage = { issues: [], next_cursor: null };

function nextPages(resolver: Parameters<typeof http.get>[1]) {
  return http.get(`${BASE}/issues`, (info) =>
    new URL(info.request.url).searchParams.has('cursor')
      ? resolver(info)
      : HttpResponse.json(NO_ISSUES),
  );
}

let feedback: { success: Mock; undoable: Mock; error: Mock; dismiss: Mock };

async function impactCount(text: string): Promise<HTMLElement> {
  const impact = await screen.findByLabelText('Impact');
  return within(impact).getByText(
    (_, element) =>
      element?.tagName === 'SPAN' && element.textContent?.replace(/\s+/g, ' ').trim() === text,
  );
}

function shortcutRows(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll('dt')].map((term) => {
    const keys = [...term.nextElementSibling!.querySelectorAll('kbd')].map((k) => k.textContent);
    return `${term.textContent!.trim()}: ${keys.join(' or ')}`;
  });
}

async function renderDetail(queryParams: Params = {}, filters = fakeGlobalFilters()) {
  feedback = { success: vi.fn(), undoable: vi.fn(() => 7), error: vi.fn(), dismiss: vi.fn() };
  return render(IssueDetailPage, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      provideGlobalFilters(filters),
      { provide: Feedback, useValue: feedback },
    ],
    ...startAt(queryParams, [{ path: '', children: [] }]),
    inputs: { id: '1' },
  });
}

function patchStatus() {
  const patched: string[] = [];
  server.use(
    http.patch(`${BASE}/issues/:id`, async ({ request }) => {
      const state = (await request.json()) as IssueState;
      patched.push(state.drops_new_events ? `${state.status}, dropping` : state.status);
      return HttpResponse.json({ ...ISSUE, ...state });
    }),
  );
  return patched;
}

beforeEach(() => {
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP])),
    http.get(`${BASE}/logs`, () => HttpResponse.json({ logs: [], next_cursor: null })),
    http.get(`${BASE}/issues/:id/frequency`, () => HttpResponse.json(FREQUENCY)),
  );
});

describe('IssueDetailPage', () => {
  it('shows the event’s time on a 24-hour clock', async () => {
    seedHandlers(ISSUE, { ...EVENT, timestamp: '2026-07-01T15:04:05Z' });
    await renderDetail();

    expect(
      await screen.findByText(formatDate('2026-07-01T15:04:05Z', 'MMM d, y, HH:mm:ss', 'en-US')),
    ).toBeInTheDocument();
  });

  it('gives first and last seen their full time on hover', async () => {
    seedHandlers();
    await renderDetail();

    const timing = await screen.findByLabelText('Timing');
    expect(within(timing).getByText(/^First seen/).firstElementChild).toHaveAttribute(
      'title',
      formatDate(ISSUE.first_seen, 'MMM d, y, HH:mm:ss', 'en-US'),
    );
    expect(within(timing).getByText(/^Last seen/).firstElementChild).toHaveAttribute(
      'title',
      formatDate(ISSUE.last_seen, 'MMM d, y, HH:mm:ss', 'en-US'),
    );
  });

  it('names the scrollable breadcrumb and log panels and lets the keyboard reach them', async () => {
    seedHandlers(ISSUE, {
      ...EVENT,
      data: { ...EVENT.data, breadcrumbs: [{ message: 'clicked checkout' }] },
    });
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json({
          logs: [
            {
              id: 'cart',
              project_id: 1,
              environment: 'prod',
              timestamp: '2026-07-01T00:00:00Z',
              trace_id: null,
              span_id: null,
              level: 'info',
              severity_number: null,
              body: 'cart loaded',
              attributes: {},
              release: null,
            } satisfies LogRecord,
          ],
          next_cursor: null,
        }),
      ),
    );
    await renderDetail();

    const breadcrumbs = await screen.findByRole('region', { name: 'Breadcrumbs' });
    expect(within(breadcrumbs).getByText('clicked checkout')).toBeInTheDocument();
    expect(breadcrumbs).toHaveAttribute('tabindex', '0');
    const logs = await screen.findByRole('region', { name: 'Logs around this event' });
    expect(within(logs).getByText('cart loaded')).toBeInTheDocument();
    expect(logs).toHaveAttribute('tabindex', '0');
  });

  it('shows breadcrumb times on a 24-hour clock with milliseconds', async () => {
    const seconds = Date.parse('2026-07-01T15:04:05.250Z') / 1000;
    seedHandlers(ISSUE, {
      ...EVENT,
      data: {
        ...EVENT.data,
        breadcrumbs: [
          { timestamp: seconds, message: 'from seconds' },
          { timestamp: '2026-07-01T15:04:06.500Z', message: 'from ISO' },
          { timestamp: 'not a time', message: 'unreadable' },
          { timestamp: null as unknown as string, message: 'null time' },
          { message: 'untimed' },
        ],
      },
    });
    await renderDetail();

    const time = (text: string) =>
      screen.getByText(text).parentElement!.firstElementChild!.textContent!.trim();
    await screen.findByText('from seconds');
    expect(time('from seconds')).toBe(
      formatDate('2026-07-01T15:04:05.250Z', 'HH:mm:ss.SSS', 'en-US'),
    );
    expect(time('from ISO')).toBe(formatDate('2026-07-01T15:04:06.500Z', 'HH:mm:ss.SSS', 'en-US'));
    expect(time('unreadable')).toBe('');
    expect(time('untimed')).toBe('');
    expect(time('null time')).toBe('');
  });

  it('copies the event ID and confirms it', async () => {
    seedHandlers();
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Copy event ID' }));

    expect(await screen.findByRole('button', { name: 'Event ID copied' })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('evt-1');
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Copy event ID' })).toBeInTheDocument(),
      { timeout: 3000 },
    );
  });

  it('says when the event ID could not be copied', async () => {
    seedHandlers();
    await renderDetail();
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

    await user.click(await screen.findByRole('button', { name: 'Copy event ID' }));

    await waitFor(() => expect(feedback.error).toHaveBeenCalledWith('Couldn’t copy the event ID.'));
    expect(screen.getByRole('button', { name: 'Copy event ID' })).toBeInTheDocument();
  });

  it('sets tag and context values in mono', async () => {
    seedHandlers(ISSUE, {
      ...EVENT,
      data: {
        ...EVENT.data,
        tags: { browser: 'Firefox 140' },
        contexts: { os: { name: 'Linux' } },
      },
    });
    await renderDetail();

    expect((await screen.findByText('Firefox 140')).closest('[hlmBadge]')).toHaveClass('font-mono');
    expect(screen.getByText('Linux')).toHaveClass('font-mono');
  });

  it('counts the issue’s events and users in its meta line', async () => {
    seedHandlers({ ...ISSUE, event_count: 1, users_affected: 1 });
    await renderDetail();

    expect(await impactCount('1 event')).toBeInTheDocument();
    expect(await impactCount('1 user')).toBeInTheDocument();
  });

  it('pluralizes several events and users', async () => {
    seedHandlers({ ...ISSUE, event_count: 1200, users_affected: 7 });
    await renderDetail();

    expect(await impactCount('1,200 events')).toBeInTheDocument();
    expect(await impactCount('7 users')).toBeInTheDocument();
  });

  it('names the release of the issue’s first and last event, linked to the release', async () => {
    seedHandlers({
      ...ISSUE,
      project_id: 3,
      first_release: 'shop@0.9.0',
      last_release: 'shop@1.1.0',
    });
    await renderDetail({}, fakeGlobalFilters({ range: '7d' }));

    const timing = await screen.findByLabelText('Timing');
    expect(within(timing).getByRole('link', { name: 'shop@0.9.0' })).toHaveAttribute(
      'href',
      '/releases/release?project=3&range=7d&release=shop@0.9.0',
    );
    expect(within(timing).getByRole('link', { name: 'shop@1.1.0' })).toHaveAttribute(
      'href',
      '/releases/release?project=3&range=7d&release=shop@1.1.0',
    );
    expect(within(timing).getByText(/^First seen/)).toHaveTextContent(/in shop@0\.9\.0$/);
  });

  it('leaves a release out of the timing when the edge event carried none', async () => {
    seedHandlers({ ...ISSUE, first_release: null, last_release: 'shop@1.1.0' });
    await renderDetail();

    const timing = await screen.findByLabelText('Timing');
    expect(within(timing).getByText(/^First seen/)).not.toHaveTextContent(/ in /);
    expect(within(timing).getAllByRole('link')).toHaveLength(1);
  });

  it('keeps impact apart from timing', async () => {
    seedHandlers();
    await renderDetail();

    const impact = await screen.findByLabelText('Impact');
    expect(impact).toHaveTextContent('42 events');
    expect(impact).toHaveTextContent('prod: 42');
    expect(impact).not.toHaveTextContent(/seen/);
    expect(screen.getByLabelText('Timing')).not.toHaveTextContent(/events/);
  });

  describe('event frequency', () => {
    function frequencyRequests(answer = () => HttpResponse.json(FREQUENCY)) {
      const requests: { path: string; params: URLSearchParams }[] = [];
      server.use(
        http.get(`${BASE}/issues/:id/frequency`, ({ request }) => {
          const url = new URL(request.url);
          requests.push({ path: url.pathname, params: url.searchParams });
          return answer();
        }),
      );
      return requests;
    }

    it('charts how many events arrived per bucket of the selected range', async () => {
      seedHandlers();
      await renderDetail({}, fakeGlobalFilters({ range: '14d' }));

      const strip = await screen.findByRole('img', { name: /7 events in the last 14 days/ });
      expect(strip).toHaveAccessibleName(
        '7 events in the last 14 days. Peak 5 events per 6 hours; 2 events in the latest 6 hours.',
      );
      expect(strip.children).toHaveLength(3);
      const figure = strip.closest('figure')!;
      expect(within(figure).getByText('peak 5 per 6 hours')).toBeInTheDocument();
      expect(within(figure).getByText('now')).toBeInTheDocument();
    });

    it('scales each bar to the busiest bucket and keeps empty buckets on the baseline', async () => {
      seedHandlers();
      await renderDetail();

      const bars = [
        ...(await screen.findByRole('img', { name: /events/ })).children,
      ] as HTMLElement[];
      expect(bars.map((bar) => bar.style.height)).toEqual(['2px', '100%', '40%']);
      expect(bars[0]).toHaveClass('bg-border');
      expect(bars[1]).toHaveClass('bg-primary/80');
    });

    it('lifts a lone event above the baseline so it stays visible', async () => {
      seedHandlers();
      server.use(
        http.get(`${BASE}/issues/:id/frequency`, () =>
          HttpResponse.json({
            ...FREQUENCY,
            buckets: [
              { start: '2026-06-30T18:00:00Z', count: 1 },
              { start: '2026-07-01T00:00:00Z', count: 100 },
            ],
          }),
        ),
      );
      await renderDetail();

      const bars = [
        ...(await screen.findByRole('img', { name: /events/ })).children,
      ] as HTMLElement[];
      expect(bars.map((bar) => bar.style.height)).toEqual(['12%', '100%']);
    });

    it('asks for the selected range and environments of this issue', async () => {
      seedHandlers();
      const requests = frequencyRequests();
      await renderDetail(
        {},
        fakeGlobalFilters({ environments: ['prod', 'staging'], from: '2026-06-17T00:00:00.000Z' }),
      );

      expect(
        await screen.findByRole('img', { name: /7 events in the last 14 days in prod, staging/ }),
      ).toBeInTheDocument();
      expect(requests.map((r) => r.path)).toEqual(['/api/internal/issues/1/frequency']);
      expect(requests[0].params.getAll('environment')).toEqual(['prod', 'staging']);
      expect(requests[0].params.get('from')).toBe('2026-06-17T00:00:00.000Z');
    });

    it('reads since first seen when the range is all time', async () => {
      seedHandlers();
      const requests = frequencyRequests();
      await renderDetail({}, fakeGlobalFilters({ range: 'all' }));

      expect(
        await screen.findByRole('img', { name: /^7 events since first seen\./ }),
      ).toBeInTheDocument();
      expect(requests[0].params.has('from')).toBe(false);
    });

    it('names a single event in the singular', async () => {
      seedHandlers();
      server.use(
        http.get(`${BASE}/issues/:id/frequency`, () =>
          HttpResponse.json({ ...FREQUENCY, buckets: [{ start: FREQUENCY.to, count: 1 }] }),
        ),
      );
      await renderDetail();

      const strip = await screen.findByRole('img', { name: /^1 event in/ });
      expect(within(strip.closest('figure')!).getByText(/^event in the last/)).toBeInTheDocument();
    });

    it('keeps the strip on screen while a changed filter reloads it', async () => {
      seedHandlers();
      const reload = held();
      let calls = 0;
      server.use(
        http.get(`${BASE}/issues/:id/frequency`, () =>
          ++calls === 1
            ? HttpResponse.json(FREQUENCY)
            : reload.answer(() =>
                HttpResponse.json({ ...FREQUENCY, buckets: [{ start: FREQUENCY.to, count: 9 }] }),
              ),
        ),
      );
      const filters = fakeGlobalFilters();
      await renderDetail({}, filters);
      await screen.findByRole('img', { name: /^7 events/ });

      filters.environments.set(['staging']);
      await reload.requested;

      expect(screen.getByRole('img', { name: /^7 events/ })).toBeInTheDocument();
      reload.release();
      await reload.answered;
      expect(
        await screen.findByRole('img', { name: /^9 events .* in staging/ }),
      ).toBeInTheDocument();
    });

    it('asks for no frequency until the issue has loaded, nor for an issue that isn’t found', async () => {
      server.use(http.get(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 404 })));
      const requests = frequencyRequests();
      await renderDetail();

      expect(await screen.findByRole('heading', { name: 'Issue not found' })).toBeInTheDocument();
      expect(requests).toEqual([]);
    });

    it('never shows the previous issue’s strip while the next issue’s loads', async () => {
      seedHandlers();
      const next = held();
      let calls = 0;
      server.use(
        http.get(`${BASE}/issues/:id/frequency`, () =>
          ++calls === 1
            ? HttpResponse.json(FREQUENCY)
            : next.answer(() =>
                HttpResponse.json({ ...FREQUENCY, buckets: [{ start: FREQUENCY.to, count: 3 }] }),
              ),
        ),
      );
      const { rerender } = await renderDetail();
      await screen.findByRole('img', { name: /^7 events/ });

      await rerender({ inputs: { id: '2' }, partialUpdate: true });
      await next.requested;

      await screen.findByRole('heading', { name: /cannot read x/ });
      expect(screen.queryByRole('img', { name: /events/ })).not.toBeInTheDocument();
      next.release();
      expect(await screen.findByRole('img', { name: /^3 events/ })).toBeInTheDocument();
    });

    it('offers to try again when the frequency fails to load', async () => {
      seedHandlers();
      let calls = 0;
      server.use(
        http.get(`${BASE}/issues/:id/frequency`, () =>
          ++calls === 1 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(FREQUENCY),
        ),
      );
      await renderDetail();
      const user = userEvent.setup();

      expect(
        await screen.findByText('Couldn’t load how often this issue occurs.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByRole('img', { name: /7 events/ })).toBeInTheDocument();
      expect(
        screen.queryByText('Couldn’t load how often this issue occurs.'),
      ).not.toBeInTheDocument();
    });
  });

  describe('logs around the event', () => {
    const RECORD: LogRecord = {
      id: 'log-1',
      project_id: 3,
      environment: 'staging',
      timestamp: '2026-07-01T00:00:00.250Z',
      trace_id: null,
      span_id: null,
      level: 'info',
      severity_number: null,
      body: 'charging card '.repeat(20).trim(),
      attributes: {},
      release: null,
    };

    function serveLogs(records: LogRecord[]) {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json({ logs: records, next_cursor: null })),
      );
    }

    it('links each record to its context on the Logs page', async () => {
      seedHandlers();
      serveLogs([RECORD]);
      await renderDetail({}, fakeGlobalFilters({ environments: ['prod'], range: '7d' }));

      const row = await screen.findByRole('link', { name: /charging card/ });
      expect(row).toHaveAttribute(
        'href',
        '/logs?environment=staging&range=7d&context=log-1&at=2026-07-01T00:00:00.250Z',
      );
    });

    it('opens the context whole rather than narrowed to the record’s trace', async () => {
      seedHandlers();
      serveLogs([{ ...RECORD, trace_id: 'trace-abc' }]);
      await renderDetail();

      const row = await screen.findByRole('link', { name: /charging card/ });
      expect(new URL(row.getAttribute('href')!, 'http://x').searchParams.has('trace_id')).toBe(
        false,
      );
    });

    it('gives a long body two lines and the whole of it on hover', async () => {
      seedHandlers();
      serveLogs([RECORD]);
      await renderDetail();

      const row = await screen.findByRole('link', { name: /charging card/ });
      expect(row).toHaveAttribute('title', RECORD.body);
      expect(within(row).getByText(RECORD.body)).toHaveClass('line-clamp-2');
    });
  });

  describe('breadcrumbs', () => {
    function seedCrumbs(breadcrumbs: NonNullable<EventDetail['data']['breadcrumbs']>) {
      seedHandlers(ISSUE, { ...EVENT, data: { ...EVENT.data, breadcrumbs } });
    }

    it('expands a long breadcrumb to its whole category, message and data', async () => {
      const message = 'GET https://api.example.com/v1/carts/12345/items?include=prices&expand=all';
      seedCrumbs([
        {
          category: 'navigation.history',
          message,
          data: { status_code: 500, method: 'GET', nested: { skipped: true } },
        },
      ]);
      await renderDetail();
      const user = userEvent.setup();

      const crumb = await screen.findByRole('button', { name: /navigation\.history/ });
      expect(crumb).toHaveAttribute('aria-expanded', 'false');
      expect(within(crumb).getByText('navigation.history')).toHaveClass('truncate');
      expect(within(crumb).queryByText('status_code')).not.toBeInTheDocument();

      await user.click(crumb);

      expect(crumb).toHaveAttribute('aria-expanded', 'true');
      expect(within(crumb).getByText('navigation.history')).toHaveClass('break-all');
      expect(within(crumb).getByText(message)).toHaveClass('whitespace-pre-wrap');
      expect(within(crumb).getByText('status_code').nextElementSibling).toHaveTextContent('500');
      expect(within(crumb).getByText('method')).toBeInTheDocument();
      expect(within(crumb).queryByText('nested')).not.toBeInTheDocument();

      await user.click(crumb);
      expect(crumb).toHaveAttribute('aria-expanded', 'false');
    });

    it('names a truncated breadcrumb’s whole category and message on hover until expanded', async () => {
      const message = 'b'.repeat(41);
      seedCrumbs([{ category: 'navigation.history', message }]);
      await renderDetail();
      const user = userEvent.setup();

      const crumb = await screen.findByRole('button', { name: /navigation\.history/ });
      expect(within(crumb).getByText('navigation.history')).toHaveAttribute(
        'title',
        'navigation.history',
      );
      expect(within(crumb).getByText(message)).toHaveAttribute('title', message);

      await user.click(crumb);

      expect(within(crumb).getByText('navigation.history')).toHaveAttribute('title', '');
      expect(within(crumb).getByText(message)).toHaveAttribute('title', '');
    });

    it('leaves a short breadcrumb with neither category nor type as plain text', async () => {
      seedCrumbs([{ message: 'ok' }]);
      await renderDetail();

      expect(await screen.findByText('ok')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /ok/ })).not.toBeInTheDocument();
    });

    it('expands a breadcrumb whose message hides its data, however short', async () => {
      seedCrumbs([{ category: 'http', message: 'ok', data: { url: '/a' } }]);
      await renderDetail();

      expect(await screen.findByRole('button', { name: /ok/ })).toBeInTheDocument();
    });

    it('collapses expanded breadcrumbs when another event is shown', async () => {
      const older: EventDetail = { ...EVENT, id: 'evt-0', next_event_id: 'evt-1' };
      const long = { category: 'navigation.history', message: 'x' };
      seedHandlers(ISSUE, {
        ...EVENT,
        prev_event_id: 'evt-0',
        data: { ...EVENT.data, breadcrumbs: [long] },
      });
      server.use(
        http.get(`${BASE}/events/evt-0`, () =>
          HttpResponse.json({ ...older, data: { ...EVENT.data, breadcrumbs: [long] } }),
        ),
      );
      await renderDetail();
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /navigation\.history/ }));

      await user.click(screen.getByRole('button', { name: 'Older ›' }));

      await waitFor(() =>
        expect(screen.getByRole('button', { name: /navigation\.history/ })).toHaveAttribute(
          'aria-expanded',
          'false',
        ),
      );
    });
  });

  describe('tags', () => {
    it('links the environment and release tags and leaves the rest as text', async () => {
      seedHandlers(ISSUE, {
        ...EVENT,
        project_id: 3,
        data: {
          ...EVENT.data,
          tags: { environment: 'staging', release: 'shop@2.0.0', browser: 'Firefox' },
        },
      });
      await renderDetail({}, fakeGlobalFilters({ range: '7d' }));

      const environment = await screen.findByRole('link', { name: /environment:\s*staging/ });
      expect(environment).toHaveAttribute('href', '/issues?project=3&environment=staging&range=7d');
      expect(screen.getByRole('link', { name: /release:\s*shop@2\.0\.0/ })).toHaveAttribute(
        'href',
        '/releases/release?project=3&range=7d&release=shop@2.0.0',
      );
      expect(screen.queryByRole('link', { name: /browser/ })).not.toBeInTheDocument();
    });
  });

  it('says users were not reported when the issue’s events carried none', async () => {
    seedHandlers({ ...ISSUE, users_affected: 0 });
    await renderDetail();

    expect(await screen.findByText('users not reported')).toBeInTheDocument();
  });

  it('names the issue’s project when the page spans projects', async () => {
    serveProjects([SHOP, BILLING]);
    seedHandlers({ ...ISSUE, project_id: 2 });
    await renderDetail();

    expect(await screen.findByText('Billing')).toBeInTheDocument();
  });

  it('names the project when the filter picks several', async () => {
    serveProjects([SHOP, BILLING]);
    seedHandlers();
    await renderDetail({}, fakeGlobalFilters({ project: [1, 2] }));

    expect(await screen.findByText('Shop')).toBeInTheDocument();
  });

  it('leaves the project out when the filter picks exactly one', async () => {
    const answered = serveProjects([SHOP, BILLING]);
    seedHandlers();
    await renderDetail({}, fakeGlobalFilters({ project: [1] }));
    await screen.findByRole('heading', { level: 1 });
    await answered;

    expect(screen.queryByText('Shop')).not.toBeInTheDocument();
  });

  it('renders the issue header and its latest event stacktrace', async () => {
    seedHandlers();
    await renderDetail();

    expect(await screen.findByRole('heading', { name: /cannot read x/ })).toBeInTheDocument();
    expect(await screen.findByText('checkout')).toBeInTheDocument();
    expect(screen.getAllByText('cart.service.ts').length).toBeGreaterThan(0);
  });

  it('groups the thousands of the issue’s event counts', async () => {
    seedHandlers({
      ...ISSUE,
      event_count: 1627,
      env_stats: [{ environment: 'prod', event_count: 1563, last_seen: '2026-07-01T00:00:00Z' }],
    });
    await renderDetail();

    expect(await impactCount('1,627 events')).toBeInTheDocument();
    expect(screen.getByText('prod: 1,563')).toBeInTheDocument();
  });

  it('opens the logs around the event and says when they are collapsed', async () => {
    seedHandlers();
    await renderDetail();
    const user = userEvent.setup();
    const toggle = await screen.findByRole('button', { name: /logs around this event/i });

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText(/No log records found/)).toBeInTheDocument();
    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/No log records found/)).not.toBeInTheDocument();
  });

  it('groups the trace, logs and release links under Related', async () => {
    seedHandlers(ISSUE, { ...EVENT, trace_id: 'trace-abc' });
    await renderDetail();

    const related = await screen.findByRole('navigation', { name: 'Related' });
    expect(
      within(related)
        .getAllByRole('link')
        .map((link) => link.textContent!.trim()),
    ).toEqual(['Trace →', 'Logs in this trace →', 'Release shop@1.0.0 →']);
  });

  it('says the logs around the event are loading until they answer', async () => {
    seedHandlers();
    const logs = held();
    server.use(
      http.get(`${BASE}/logs`, () =>
        logs.answer(() => HttpResponse.json({ logs: [], next_cursor: null })),
      ),
    );
    await renderDetail();

    await logs.requested;
    expect(await screen.findByText('Loading logs…')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load the logs around this event.')).not.toBeInTheDocument();
    logs.release();

    await logs.answered;
    expect(screen.getByText(/No log records found/)).toBeInTheDocument();
  });

  it('reports failed logs around the event and loads them on Try again', async () => {
    seedHandlers();
    let failures = 1;
    server.use(
      http.get(`${BASE}/logs`, () =>
        failures-- > 0
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json({ logs: [], next_cursor: null }),
      ),
    );
    await renderDetail();
    const user = userEvent.setup();

    expect(
      await screen.findByText('Couldn’t load the logs around this event.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading logs…')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/No log records found/)).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load the logs around this event.')).not.toBeInTheDocument();
  });

  function seedFrames(frames: StackFrame[], issue: IssueDetail = ISSUE) {
    seedHandlers(issue, {
      ...EVENT,
      data: { exception: { values: [{ type: 'TypeError', value: 'x', stacktrace: { frames } }] } },
    });
  }

  function frame(fn: string, inApp: boolean, extra: Partial<StackFrame> = {}): StackFrame {
    return { filename: `${fn}.js`, function: fn, lineno: 4, in_app: inApp, ...extra };
  }

  it('folds each run of vendor frames into one row that opens it', async () => {
    seedFrames([
      frame('zoneRun', false),
      frame('zoneInvoke', false),
      frame('checkout', true),
      frame('invokeTask', false),
      frame('handler', true),
    ]);
    await renderDetail();
    const user = userEvent.setup();

    expect(await screen.findByText('handler')).toBeInTheDocument();
    expect(screen.getByText('checkout')).toBeInTheDocument();
    expect(screen.queryByText('invokeTask')).not.toBeInTheDocument();
    expect(screen.queryByText('zoneRun')).not.toBeInTheDocument();
    const single = screen.getByRole('button', { name: '1 vendor frame' });
    const pair = screen.getByRole('button', { name: '2 vendor frames' });
    expect(pair).toHaveAttribute('aria-expanded', 'false');

    await user.click(pair);

    expect(pair).toHaveAttribute('aria-expanded', 'true');
    const group = screen.getByRole('group', { name: '2 vendor frames' });
    expect(within(group).getByText('zoneInvoke')).toBeInTheDocument();
    expect(within(group).getByText('zoneRun')).toBeInTheDocument();
    expect(single).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('invokeTask')).not.toBeInTheDocument();

    await user.click(pair);

    expect(pair).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('zoneRun')).not.toBeInTheDocument();
  });

  it('lists the newest frame first and opens it', async () => {
    seedFrames([
      frame('outer', true, { context_line: 'outer()' }),
      frame('inner', true, { context_line: 'inner()' }),
    ]);
    await renderDetail();

    const inner = (await screen.findByText('inner')).closest('button')!;
    const outer = screen.getByText('outer').closest('button')!;
    expect(inner.compareDocumentPosition(outer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(inner).toHaveAttribute('aria-expanded', 'true');
    expect(outer).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('inner()')).toBeInTheDocument();
    expect(screen.queryByText('outer()')).not.toBeInTheDocument();
  });

  it('shows an exception that carries no stacktrace', async () => {
    seedHandlers(ISSUE, {
      ...EVENT,
      data: { exception: { values: [{ type: 'RangeError', value: 'too deep' }] } },
    });
    await renderDetail();

    const stacktrace = (await screen.findByRole('heading', { name: 'Stacktrace' })).parentElement!;
    expect(within(stacktrace).getByText('RangeError')).toBeInTheDocument();
    expect(within(stacktrace).getByText(/too deep/)).toBeInTheDocument();
    expect(within(stacktrace).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a chain the SDK sent as a bare array, newest first with its frame open', async () => {
    const main: StackFrame = {
      abs_path: '/srv/shop/main.go',
      module: 'main',
      function: 'main',
      lineno: 19,
      in_app: true,
      context_line: 'checkout()',
    };
    seedHandlers(ISSUE, {
      ...EVENT,
      data: {
        exception: [
          { type: '*errors.errorString', value: 'no stock' },
          {
            type: '*fmt.wrapError',
            value: 'checkout: no stock',
            stacktrace: { frames: [main] },
          },
        ],
      },
    });
    await renderDetail();

    const wrapper = await screen.findByText('*fmt.wrapError');
    const cause = screen.getByText('*errors.errorString');
    expect(wrapper.compareDocumentPosition(cause) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/checkout: no stock/)).toBeInTheDocument();
    expect(screen.getAllByText('main')[0].closest('button')).toHaveTextContent(
      'main in main at line 19',
    );
    expect(screen.getByText('checkout()')).toBeInTheDocument();
  });

  it('shows an event whose exception lists no values', async () => {
    seedHandlers(ISSUE, { ...EVENT, data: { exception: {} } });
    await renderDetail();

    expect(await screen.findByText('evt-1')).toBeInTheDocument();
    expect(screen.queryByText('Loading event…')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stacktrace' })).not.toBeInTheDocument();
  });

  it('marks frames the SDK called vendor even when none is in-app', async () => {
    seedFrames([frame('zoneRun', false), frame('unknownOrigin', true, { in_app: undefined })]);
    await renderDetail();

    expect((await screen.findByText('zoneRun')).closest('span.min-w-0')).toHaveClass(
      'text-muted-foreground',
    );
    expect(screen.getByText('unknownOrigin').closest('span.min-w-0')).toHaveClass(
      'text-foreground',
    );
  });

  it('opens the vendor run holding the only frame with source context', async () => {
    seedFrames([
      frame('zoneRun', false, { context_line: 'run()' }),
      frame('zoneInvoke', false),
      frame('checkout', true),
    ]);
    await renderDetail();

    const run = await screen.findByRole('button', { name: '2 vendor frames' });
    expect(run).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('run()')).toBeInTheDocument();
  });

  it('opens the next event with its vendor runs folded again', async () => {
    const frames = [frame('zoneRun', false), frame('checkout', true)];
    const data = {
      exception: { values: [{ type: 'TypeError', value: 'x', stacktrace: { frames } }] },
    };
    seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0', data });
    server.use(
      http.get(`${BASE}/events/evt-0`, () =>
        HttpResponse.json({ ...EVENT, id: 'evt-0', next_event_id: 'evt-1', data }),
      ),
    );
    await renderDetail();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '1 vendor frame' }));
    expect(screen.getByText('zoneRun')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Older/ }));

    expect(await screen.findByText('evt-0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1 vendor frame' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByText('zoneRun')).not.toBeInTheDocument();
  });

  it.each([
    ['error', '--level-error'],
    ['warning', '--level-warn'],
    ['info', '--level-info'],
    ['fatal', '--level-fatal'],
    ['debug', '--level-muted'],
  ])('tints the current line of a %s issue with %s', async (level, token) => {
    seedFrames([frame('checkout', true, { context_line: 'boom()' })], { ...ISSUE, level });
    await renderDetail();

    const line = (await screen.findByText('boom()')).parentElement!;
    expect(line.style.backgroundColor).toBe(`color-mix(in oklch, var(${token}) 15%, transparent)`);
  });

  it('links to the event’s trace with the global filters only', async () => {
    seedHandlers(ISSUE, { ...EVENT, trace_id: 'trace-abc' });
    await renderDetail(
      { status: 'resolved', sort: 'count', query: 'boom' },
      fakeGlobalFilters({ project: [1], range: '7d' }),
    );

    const link = await screen.findByRole('link', { name: 'Trace →' });
    expect(link).toHaveAttribute('href', '/traces/trace-abc?project=1&range=7d');
  });

  it.each([
    ['no trace context', { os: { name: 'Linux' } }],
    ['a span id that is no string', { trace: { trace_id: 'trace-abc', span_id: 42 } }],
  ])('opens the event’s trace without a span for %s', async (_, contexts) => {
    seedHandlers(ISSUE, { ...EVENT, trace_id: 'trace-abc', data: { ...EVENT.data, contexts } });
    await renderDetail({}, fakeGlobalFilters({ project: [1], range: '7d' }));

    const link = await screen.findByRole('link', { name: 'Trace →' });
    expect(link).toHaveAttribute('href', '/traces/trace-abc?project=1&range=7d');
  });

  it('opens the event’s trace on the span the event was captured in', async () => {
    seedHandlers(ISSUE, {
      ...EVENT,
      trace_id: 'trace-abc',
      data: { ...EVENT.data, contexts: { trace: { trace_id: 'trace-abc', span_id: 'span-9' } } },
    });
    await renderDetail({}, fakeGlobalFilters({ project: [1], range: '7d' }));

    const link = await screen.findByRole('link', { name: 'Trace →' });
    expect(link).toHaveAttribute('href', '/traces/trace-abc?project=1&range=7d&span=span-9');
  });

  it('links to the logs of the event’s trace', async () => {
    seedHandlers(ISSUE, { ...EVENT, trace_id: 'trace-abc' });
    await renderDetail(
      { event: 'evt-1' },
      fakeGlobalFilters({ project: [1], environments: ['prod'], range: '7d' }),
    );

    expect(await screen.findByRole('link', { name: 'Logs in this trace →' })).toHaveAttribute(
      'href',
      '/logs?trace_id=trace-abc&range=all',
    );
  });

  it('links to the project’s logs within 60 s of an event without a trace', async () => {
    seedHandlers(ISSUE, { ...EVENT, project_id: 3 });
    await renderDetail({}, fakeGlobalFilters({ project: [1, 2], environments: ['prod'] }));

    const link = await screen.findByRole('link', { name: 'Logs within ±60 sec →' });
    expect(link).toHaveAttribute(
      'href',
      '/logs?project=3&environment=prod&window=2026-06-30T23:59:00.000Z..2026-07-01T00:01:00.000Z',
    );
  });

  function logRequests(): URLSearchParams[] {
    const requests: URLSearchParams[] = [];
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({ logs: [], next_cursor: null });
      }),
    );
    return requests;
  }

  it('scopes the logs panel to the event’s trace', async () => {
    seedHandlers(ISSUE, { ...EVENT, trace_id: 'trace-abc' });
    const requests = logRequests();
    await renderDetail();

    expect(await screen.findByText('No log records found for this trace.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /logs around this event/i })).toHaveTextContent(
      'Logs around this event (same trace)',
    );
    expect(requests.map((params) => params.toString())).toEqual(['trace_id=trace-abc']);
  });

  it('scopes the logs panel to ±60 sec in the project of an event without a trace', async () => {
    seedHandlers(ISSUE, { ...EVENT, project_id: 3 });
    const requests = logRequests();
    await renderDetail();

    expect(
      await screen.findByText('No log records found within ±60 sec in this project.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /logs around this event/i })).toHaveTextContent(
      'Logs around this event (±60 sec, same project)',
    );
    expect(requests.map((params) => Object.fromEntries(params))).toEqual([
      { project: '3', from: '2026-06-30T23:59:00.000Z', to: '2026-07-01T00:01:00.000Z' },
    ]);
  });

  it('sets the release version of its link in mono', async () => {
    seedHandlers();
    await renderDetail();

    const link = await screen.findByRole('link', { name: 'Release shop@1.0.0 →' });
    expect(within(link).getByText('shop@1.0.0')).toHaveClass('font-mono');
  });

  it('links to the event’s release in its project', async () => {
    seedHandlers(ISSUE, { ...EVENT, project_id: 3 });
    await renderDetail({}, fakeGlobalFilters({ range: '7d' }));

    expect(await screen.findByRole('link', { name: 'Release shop@1.0.0 →' })).toHaveAttribute(
      'href',
      '/releases/release?project=3&range=7d&release=shop@1.0.0',
    );
  });

  it('offers no release link when the event has no release', async () => {
    seedHandlers(ISSUE, { ...EVENT, release: null });
    await renderDetail();

    expect(await screen.findByRole('link', { name: /Logs/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Release/ })).not.toBeInTheDocument();
  });

  it('shows a symbolication warning when source maps are missing', async () => {
    seedHandlers(ISSUE, {
      ...EVENT,
      symbolication_status: 'missing_sourcemap',
      data: {
        ...EVENT.data,
        _outpost_symbolication: {
          status: 'missing_sourcemap',
          missing: [{ debug_id: 'abc-123', abs_path: '/dist/main.js' }],
        },
      },
    });
    await renderDetail();

    expect(await screen.findByText(/minified/i)).toBeInTheDocument();
    expect(screen.getByText(/abc-123/)).toBeInTheDocument();
  });

  it('toggles the issue status via the resolve button', async () => {
    let patched: { status: string } | null = null;
    seedHandlers();
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ request }) => {
        patched = (await request.json()) as typeof patched;
        return HttpResponse.json({ ...ISSUE, status: 'resolved' });
      }),
    );
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Resolve' }));

    await waitFor(() => expect(patched).toEqual({ status: 'resolved', drops_new_events: false }));
    expect(await screen.findByRole('button', { name: 'Unresolve' })).toBeInTheDocument();
  });

  function statusLine(): HTMLElement {
    return screen
      .getByText(/^(resolved|muted|muted, dropping)$/, { selector: '[hlmBadge]' })
      .closest('p')!;
  }

  async function findStatusLine(): Promise<HTMLElement> {
    await screen.findByText(/^(resolved|muted|muted, dropping)$/, { selector: '[hlmBadge]' });
    return statusLine();
  }

  const DROPPING_ISSUE: IssueDetail = {
    ...ISSUE,
    status: 'muted',
    drops_new_events: true,
    dropped_event_count: 1234,
    last_dropped_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  };

  it('says one dropped event in the singular', async () => {
    seedHandlers({ ...DROPPING_ISSUE, dropped_event_count: 1 });
    await renderDetail();

    expect(await findStatusLine()).toHaveTextContent(
      /^muted, dropping Dropping new events: 1 event dropped, last 5m ago\.$/,
    );
  });

  it('shows no status line for an unresolved issue', async () => {
    seedHandlers();
    await renderDetail();

    await screen.findByRole('button', { name: 'Resolve' });
    expect(
      screen.queryByText(/^(resolved|muted)/, { selector: '[hlmBadge]' }),
    ).not.toBeInTheDocument();
  });

  it('shows the shortcut key on each status button', async () => {
    seedHandlers();
    patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const keyOf = (button: HTMLElement) => button.querySelector('kbd')?.textContent;
    expect(keyOf(await screen.findByRole('button', { name: 'Resolve' }))).toBe('r');
    expect(keyOf(screen.getByRole('button', { name: 'Mute' }))).toBe('m');

    await user.click(screen.getByRole('button', { name: 'Mute' }));

    expect(keyOf(await screen.findByRole('button', { name: 'Unmute' }))).toBe('m');
  });

  it('mutes the issue and says its new events are still stored', async () => {
    seedHandlers();
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Mute' }));

    expect(await screen.findByRole('button', { name: 'Unmute' })).toBeInTheDocument();
    expect(patched).toEqual(['muted']);
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
    expect(statusLine()).toHaveTextContent(/^muted New events are still stored\.$/);
  });

  it('shows the dropped count of a dropping issue and unmutes it', async () => {
    seedHandlers(DROPPING_ISSUE);
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    expect(await findStatusLine()).toHaveTextContent(
      /^muted, dropping Dropping new events: 1,234 events dropped, last 5m ago\.$/,
    );
    await user.click(screen.getByRole('button', { name: 'Unmute' }));

    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeInTheDocument();
    expect(patched).toEqual(['unresolved']);
    expect(screen.queryByText(/events dropped/)).not.toBeInTheDocument();
  });

  it('says a dropping issue has dropped nothing yet', async () => {
    seedHandlers({ ...DROPPING_ISSUE, dropped_event_count: 0, last_dropped_at: null });
    await renderDetail();

    expect(await findStatusLine()).toHaveTextContent(
      /^muted, dropping Dropping new events\. None dropped yet\.$/,
    );
  });

  async function openStatusMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name: 'More status actions' }));
    return screen.findByRole('menu');
  }

  it('drops new events only after a confirmation that says what dropping does', async () => {
    seedHandlers();
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const menu = await openStatusMenu(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Drop new events…' }));

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Drop new events for this issue?',
    });
    expect(dialog).toHaveAccessibleDescription(
      'Outpost will stop storing new events for this issue and mute it. It counts what it drops and when, but the dropped events can’t be recovered. 42 stored events stay.',
    );
    expect(patched).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Drop new events' }));

    await waitFor(() =>
      expect(feedback.undoable).toHaveBeenCalledWith(
        {
          message: 'Issue drops new events.',
          consequence: 'Outpost counts them but doesn’t store them.',
        },
        expect.any(Function),
      ),
    );
    expect(patched).toEqual(['muted, dropping']);
    expect(await findStatusLine()).toHaveTextContent(/^muted, dropping/);
  });

  it('leaves the issue as it was when the drop confirmation is cancelled', async () => {
    seedHandlers();
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const menu = await openStatusMenu(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Drop new events…' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await user.keyboard('r');
    await screen.findByRole('button', { name: 'Unresolve' });
    expect(patched).toEqual(['resolved']);
  });

  it('takes no keys while the drop confirmation is open', async () => {
    seedHandlers();
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const menu = await openStatusMenu(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Drop new events…' }));
    await screen.findByRole('alertdialog');
    await user.keyboard('rm');

    expect(patched).toEqual([]);
  });

  it('stores new events again for a dropping issue, without confirmation, and keeps it muted', async () => {
    seedHandlers(DROPPING_ISSUE);
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const menu = await openStatusMenu(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Store new events again' }));

    await waitFor(() =>
      expect(feedback.undoable).toHaveBeenCalledWith(
        { message: 'Issue stores new events again.', consequence: 'It stays muted.' },
        expect.any(Function),
      ),
    );
    expect(patched).toEqual(['muted']);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  function lastUndo(): () => void {
    return feedback.undoable.mock.lastCall![1] as () => void;
  }

  it('confirms Mute with its consequence, and Undo restores the previous status', async () => {
    seedHandlers();
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Mute' }));

    await waitFor(() =>
      expect(feedback.undoable).toHaveBeenCalledWith(
        {
          message: 'Issue muted.',
          consequence: 'New events are still stored. It stays out of Unresolved.',
        },
        expect.any(Function),
      ),
    );
    lastUndo()();

    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeInTheDocument();
    expect(patched).toEqual(['muted', 'unresolved']);
    expect(feedback.undoable).toHaveBeenCalledOnce();
    expect(feedback.dismiss).toHaveBeenCalledWith(7);
    expect(feedback.success).toHaveBeenCalledWith(
      'Status change undone. The issue is back as it was.',
    );
  });

  it('undoes a drop back to storing events, not just to muted', async () => {
    seedHandlers({ ...ISSUE, status: 'muted' });
    const patched = patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const menu = await openStatusMenu(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Drop new events…' }));
    await user.click(await screen.findByRole('button', { name: 'Drop new events' }));
    await waitFor(() => expect(feedback.undoable).toHaveBeenCalled());
    lastUndo()();

    await waitFor(() => expect(patched).toEqual(['muted, dropping', 'muted']));
  });

  it.each<[IssueState, string, string, string, string]>([
    [
      UNRESOLVED_STATE,
      'Resolve',
      'Issue resolved.',
      'It reopens if a new event arrives.',
      'resolved',
    ],
    [
      { status: 'resolved', drops_new_events: false },
      'Unresolve',
      'Issue unresolved.',
      'It’s back in the unresolved list.',
      'unresolved',
    ],
    [
      { status: 'muted', drops_new_events: false },
      'Unmute',
      'Issue unmuted.',
      'It’s back in the unresolved list.',
      'unresolved',
    ],
    [
      { status: 'muted', drops_new_events: true },
      'Unmute',
      'Issue unmuted.',
      'New events are stored again. It’s back in the unresolved list.',
      'unresolved',
    ],
  ])(
    'from %o, %s confirms with its consequence',
    async (from, button, message, consequence, to) => {
      seedHandlers({ ...ISSUE, ...from });
      const patched = patchStatus();
      await renderDetail();
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: button }));

      await waitFor(() =>
        expect(feedback.undoable).toHaveBeenCalledWith(
          { message, consequence },
          expect.any(Function),
        ),
      );
      expect(patched).toEqual([to]);
    },
  );

  it('announces each status change in a live region', async () => {
    seedHandlers();
    patchStatus();
    await renderDetail();
    const user = userEvent.setup();

    const region = await screen.findByRole('status');
    const mute = await screen.findByRole('button', { name: 'Mute' });
    expect(region).toHaveTextContent(/^$/);
    await user.click(mute);

    await waitFor(() =>
      expect(region).toHaveTextContent(
        'Issue muted. New events are still stored. It stays out of Unresolved.',
      ),
    );
    expect(screen.getByRole('status')).toBe(region);
  });

  it('keeps the shown status out of the live region', async () => {
    seedHandlers(DROPPING_ISSUE);
    await renderDetail();

    expect(await findStatusLine()).toHaveTextContent(/1,234 events dropped/);
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('shows that a resolved issue reopens on a new event', async () => {
    seedHandlers({ ...ISSUE, status: 'resolved' });
    await renderDetail();

    expect(await findStatusLine()).toHaveTextContent(/^resolved Reopens if a new event arrives\.$/);
  });

  it.each<[IssueStatus, string, string]>([
    ['unresolved', 'Resolve', 'It reopens if a new event arrives. Shortcut: r or e'],
    ['unresolved', 'Mute', 'New events are still stored. It stays out of Unresolved. Shortcut: m'],
    ['resolved', 'Unresolve', 'It’s back in the unresolved list. Shortcut: r or e'],
    ['muted', 'Unmute', 'It’s back in the unresolved list. Shortcut: m'],
  ])('describes what %s → %s does, and its keys, on the button', async (status, name, hint) => {
    seedHandlers({ ...ISSUE, status });
    await renderDetail();

    expect(await screen.findByRole('button', { name })).toHaveAccessibleDescription(hint);
  });

  it('keeps the status buttons’ consequences out of the page until asked', async () => {
    seedHandlers();
    await renderDetail();

    await screen.findByRole('button', { name: 'Mute' });
    expect(screen.queryByText(/still stored/)).not.toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows what Mute does when the button gets keyboard focus', async () => {
    seedHandlers();
    await renderDetail();
    const mute = await screen.findByRole('button', { name: 'Mute' });

    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Resolve' }).focus();
    await user.tab();
    expect(mute).toHaveFocus();

    const hint = 'New events are still stored. It stays out of Unresolved. Shortcut: m';
    expect(await screen.findByRole('tooltip')).toHaveTextContent(hint);
    expect(mute).toHaveAccessibleDescription(hint);
  });

  it('reports a failed status change and leaves the status as it was', async () => {
    seedHandlers();
    server.use(http.patch(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 500 })));
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Resolve' }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('Couldn’t change the issue’s status. Try again.'),
    );
    expect(feedback.undoable).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeInTheDocument();
  });

  it('does not let a late Undo overwrite another issue the page has moved on to', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { rerender } = await renderDetail();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Issue resolved.'));
    const undo = lastUndo();

    server.use(
      http.get(`${BASE}/issues/:id`, () =>
        HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
      ),
    );
    await rerender({ inputs: { id: '2' }, partialUpdate: true });
    expect(await screen.findByRole('heading', { name: /other issue/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
    undo();

    await waitFor(() => expect(patched).toEqual(['resolved', 'unresolved']));
    expect(screen.getByRole('heading', { name: /other issue/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('says the issue was not found, with a way back, when the API answers 404', async () => {
    server.use(http.get(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 404 })));
    await renderDetail({ status: 'resolved' });

    expect(await screen.findByRole('heading', { name: 'Issue not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Issues' })).toHaveAttribute(
      'href',
      '/issues?status=resolved',
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it.each(['abc', '0', '1.5', '99999999999999999999'])(
    'treats the id %s as not found, without asking the API',
    async (id) => {
      let asked = false;
      server.use(
        http.get(`${BASE}/issues/:id`, () => {
          asked = true;
          return HttpResponse.json(ISSUE);
        }),
      );
      await render(IssueDetailPage, {
        providers: [
          provideHttpClient(),
          provideRouter([]),
          provideGlobalFilters(fakeGlobalFilters()),
          {
            provide: Feedback,
            useValue: { success: vi.fn(), undoable: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
          },
        ],
        inputs: { id },
      });

      expect(await screen.findByRole('heading', { name: 'Issue not found' })).toBeInTheDocument();
      expect(asked).toBe(false);
    },
  );

  it('reports a failed issue load and shows Loading… while Try again runs', async () => {
    const second = deferred();
    let calls = 0;
    seedHandlers();
    server.use(
      http.get(`${BASE}/issues/:id`, async () => {
        if (++calls === 1) return new HttpResponse(null, { status: 500 });
        await second.promise;
        return HttpResponse.json(ISSUE);
      }),
    );
    await renderDetail();
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Couldn’t load this issue' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this issue')).not.toBeInTheDocument();
    second.resolve();
    expect(await screen.findByRole('heading', { name: /cannot read x/ })).toBeInTheDocument();
    expect(await screen.findByText('checkout')).toBeInTheDocument();
  });

  it('says when the selected environments hold no events of the issue', async () => {
    seedHandlers();
    server.use(
      http.get(`${BASE}/issues/:id/events`, () =>
        HttpResponse.json({ events: [], next_cursor: null }),
      ),
    );
    await renderDetail({}, fakeGlobalFilters({ environments: ['staging', 'dev'] }));

    expect(await screen.findByText('No events in staging, dev.')).toBeInTheDocument();
    expect(screen.queryByText('Loading event…')).not.toBeInTheDocument();
  });

  it('says when the issue has no stored events at all', async () => {
    seedHandlers();
    server.use(
      http.get(`${BASE}/issues/:id/events`, () =>
        HttpResponse.json({ events: [], next_cursor: null }),
      ),
    );
    await renderDetail();

    expect(await screen.findByText('This issue has no stored events.')).toBeInTheDocument();
  });

  it('reports failed events and loads them again on Try again', async () => {
    let calls = 0;
    seedHandlers();
    server.use(
      http.get(`${BASE}/issues/:id/events`, () =>
        ++calls === 1 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(eventPage()),
      ),
    );
    await renderDetail();
    const user = userEvent.setup();

    expect(await screen.findByText('Couldn’t load this issue’s events.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('checkout')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this issue’s events.')).not.toBeInTheDocument();
  });

  it('keeps the shown event and reports it when paging to another event fails', async () => {
    seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
    server.use(http.get(`${BASE}/events/evt-0`, () => new HttpResponse(null, { status: 500 })));
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Older ›' }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('Couldn’t load that event. Try again.'),
    );
    expect(screen.getByText('checkout')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this issue’s events.')).not.toBeInTheDocument();
  });

  it('clears the previous issue while the next one loads', async () => {
    seedHandlers();
    const { rerender } = await renderDetail();
    expect(await screen.findByRole('heading', { name: /cannot read x/ })).toBeInTheDocument();
    server.use(http.get(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 404 })));

    await rerender({ inputs: { id: '2' }, partialUpdate: true });

    expect(await screen.findByRole('heading', { name: 'Issue not found' })).toBeInTheDocument();
    expect(screen.queryByText('checkout')).not.toBeInTheDocument();
  });

  it.each([
    ['answer', () => HttpResponse.json(ISSUE)],
    ['failure', () => new HttpResponse(null, { status: 500 })],
  ])('ignores a late %s of the issue the page has left', async (_, respond) => {
    seedHandlers();
    const first = held();
    const second = held();
    server.use(
      http.get(`${BASE}/issues/:id`, ({ params }) =>
        params['id'] === '1'
          ? first.answer(respond)
          : second.answer(() =>
              HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
            ),
      ),
    );
    const { rerender } = await renderDetail();
    await first.requested;
    await rerender({ inputs: { id: '2' }, partialUpdate: true });
    await second.requested;

    first.release();
    await first.answered;

    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    second.release();
    expect(await screen.findByRole('heading', { name: /other issue/ })).toBeInTheDocument();
  });

  it('drops the previous issue’s event when the next issue’s events fail', async () => {
    seedHandlers();
    const { rerender } = await renderDetail();
    expect(await screen.findByText('checkout')).toBeInTheDocument();
    server.use(
      http.get(`${BASE}/issues/:id/events`, () => new HttpResponse(null, { status: 500 })),
    );

    await rerender({ inputs: { id: '2' }, partialUpdate: true });

    expect(await screen.findByText('Couldn’t load this issue’s events.')).toBeInTheDocument();
    expect(screen.queryByText('checkout')).not.toBeInTheDocument();
    expect(feedback.error).not.toHaveBeenCalled();
  });

  it('drops “no stored events” while the next issue’s events load', async () => {
    seedHandlers();
    server.use(
      http.get(`${BASE}/issues/:id/events`, () =>
        HttpResponse.json({ events: [], next_cursor: null }),
      ),
    );
    const { rerender } = await renderDetail();
    expect(await screen.findByText('This issue has no stored events.')).toBeInTheDocument();
    const nextEvents = deferred();
    server.use(
      http.get(`${BASE}/issues/:id/events`, async () => {
        await nextEvents.promise;
        return HttpResponse.json(eventPage());
      }),
    );

    await rerender({ inputs: { id: '2' }, partialUpdate: true });

    expect(await screen.findByText('Loading event…')).toBeInTheDocument();
    expect(screen.queryByText('This issue has no stored events.')).not.toBeInTheDocument();
    nextEvents.resolve();
    expect(await screen.findByText('checkout')).toBeInTheDocument();
  });

  describe('the event in the URL', () => {
    const OLDER: EventDetail = { ...EVENT, id: 'evt-0', next_event_id: 'evt-1', data: {} };

    function seedTwoEvents() {
      seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
      server.use(http.get(`${BASE}/events/evt-0`, () => HttpResponse.json(OLDER)));
    }

    function eventParam(): string | null {
      return (
        TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams['event'] ?? null
      );
    }

    function logRecord(body: string): LogRecord {
      return {
        id: body,
        project_id: 1,
        environment: 'prod',
        timestamp: '2026-07-01T00:00:00Z',
        trace_id: null,
        span_id: null,
        level: 'info',
        severity_number: null,
        body,
        attributes: {},
        release: null,
      };
    }

    it.each([
      [
        'records',
        () => HttpResponse.json({ logs: [logRecord('stale record')], next_cursor: null }),
      ],
      ['a failure', () => new HttpResponse(null, { status: 500 })],
    ])(
      'ignores late logs of the event the page has paged away from (%s)',
      async (_, lateAnswer) => {
        seedTwoEvents();
        const first = held();
        const second = held();
        let calls = 0;
        server.use(
          http.get(`${BASE}/logs`, () =>
            ++calls === 1
              ? first.answer(lateAnswer)
              : second.answer(() =>
                  HttpResponse.json({ logs: [logRecord('fresh record')], next_cursor: null }),
                ),
          ),
        );
        await renderDetail();
        const user = userEvent.setup();
        await first.requested;

        await user.click(await screen.findByRole('button', { name: 'Older ›' }));
        await second.requested;
        first.release();
        await first.answered;

        expect(screen.getByText('Loading logs…')).toBeInTheDocument();
        expect(screen.queryByText('stale record')).not.toBeInTheDocument();
        expect(
          screen.queryByText('Couldn’t load the logs around this event.'),
        ).not.toBeInTheDocument();
        second.release();

        await second.answered;
        expect(screen.getByText('fresh record')).toBeInTheDocument();
      },
    );

    it('clears the previous event’s logs while the next event’s logs load', async () => {
      seedTwoEvents();
      const second = held();
      let calls = 0;
      server.use(
        http.get(`${BASE}/logs`, () =>
          ++calls === 1
            ? HttpResponse.json({ logs: [logRecord('first record')], next_cursor: null })
            : second.answer(() => HttpResponse.json({ logs: [], next_cursor: null })),
        ),
      );
      await renderDetail();
      const user = userEvent.setup();
      expect(await screen.findByText('first record')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Older ›' }));
      await second.requested;

      expect(await screen.findByText('Loading logs…')).toBeInTheDocument();
      expect(screen.queryByText('first record')).not.toBeInTheDocument();
      second.release();
      await second.answered;
    });

    it('loads no logs while the panel is collapsed, and loads them once on reopening', async () => {
      seedTwoEvents();
      const network = watchNetwork();
      await renderDetail();
      const user = userEvent.setup();
      const toggle = await screen.findByRole('button', { name: /logs around this event/i });
      await screen.findByText(/No log records found/);
      await user.click(toggle);
      await network.idle();
      network.clear();

      await user.click(screen.getByRole('button', { name: 'Older ›' }));
      await waitFor(() => expect(eventParam()).toBe('evt-0'));
      await network.idle();
      expect(network.paths).toEqual(['/events/evt-0']);
      await user.click(toggle);

      expect(await screen.findByText(/No log records found/)).toBeInTheDocument();
      await network.idle();
      expect(network.paths).toEqual(['/events/evt-0', '/logs']);
    });

    it('writes the event to the URL when paging, and Latest takes it out', async () => {
      seedTwoEvents();
      const network = watchNetwork();
      await renderDetail({ range: '7d' });
      const user = userEvent.setup();
      await screen.findByText('checkout');
      await network.idle();
      network.clear();

      await user.click(screen.getByRole('button', { name: 'Older ›' }));

      await waitFor(() => expect(eventParam()).toBe('evt-0'));
      expect(screen.queryByText('checkout')).not.toBeInTheDocument();
      expect(TestBed.inject(Router).url).toContain('range=7d');
      await user.click(screen.getByRole('button', { name: '« Latest' }));

      expect(await screen.findByText('checkout')).toBeInTheDocument();
      await waitFor(() => expect(eventParam()).toBeNull());
      await network.idle();
      expect(network.paths).toEqual([
        '/events/evt-0',
        '/logs',
        '/issues/1/events',
        '/events/evt-1',
        '/logs',
      ]);
    });

    it('ignores a late event list of the issue the page has left', async () => {
      const first = held();
      const second = held();
      seedHandlers();
      server.use(
        http.get(`${BASE}/issues/:id/events`, ({ params }) =>
          params['id'] === '1'
            ? first.answer(() => HttpResponse.json({ events: [], next_cursor: null }))
            : second.answer(() => HttpResponse.json(eventPage())),
        ),
      );
      const { rerender } = await renderDetail();
      await first.requested;
      server.use(
        http.get(`${BASE}/issues/:id`, () =>
          HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
        ),
        http.get(`${BASE}/events/:id`, () => HttpResponse.json({ ...EVENT, issue_id: 2 })),
      );
      await rerender({ inputs: { id: '2' }, partialUpdate: true });
      await second.requested;

      first.release();
      await first.answered;

      expect(screen.getByText('Loading event…')).toBeInTheDocument();
      expect(screen.queryByText('This issue has no stored events.')).not.toBeInTheDocument();
      second.release();
      expect(await screen.findByText('checkout')).toBeInTheDocument();
    });

    it('drops an event that arrives while the next issue loads', async () => {
      const oldEvent = held();
      const nextIssue = held();
      seedHandlers();
      server.use(
        http.get(`${BASE}/events/:id`, () => oldEvent.answer(() => HttpResponse.json(EVENT))),
      );
      const { rerender } = await renderDetail();
      await oldEvent.requested;
      server.use(
        http.get(`${BASE}/issues/:id`, () =>
          nextIssue.answer(() =>
            HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
          ),
        ),
        http.get(`${BASE}/issues/:id/events`, () => new Promise<never>(() => undefined)),
      );
      await rerender({ inputs: { id: '2' }, partialUpdate: true });

      await nextIssue.requested;
      oldEvent.release();
      await oldEvent.answered;
      nextIssue.release();

      expect(await screen.findByRole('heading', { name: /other issue/ })).toBeInTheDocument();
      expect(screen.getByText('Loading event…')).toBeInTheDocument();
      expect(screen.queryByText('checkout')).not.toBeInTheDocument();
    });

    it('does not report a late failure of the issue the page has left', async () => {
      const first = held();
      seedHandlers();
      server.use(
        http.get(`${BASE}/issues/:id/events`, ({ params }) =>
          params['id'] === '1'
            ? first.answer(() => new HttpResponse(null, { status: 500 }))
            : HttpResponse.json(eventPage()),
        ),
      );
      const { rerender } = await renderDetail();
      await first.requested;
      server.use(
        http.get(`${BASE}/issues/:id`, () =>
          HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
        ),
        http.get(`${BASE}/events/:id`, () => HttpResponse.json({ ...EVENT, issue_id: 2 })),
      );
      await rerender({ inputs: { id: '2' }, partialUpdate: true });
      expect(await screen.findByText('checkout')).toBeInTheDocument();

      first.release();
      await first.answered;

      expect(feedback.error).not.toHaveBeenCalled();
      expect(screen.getByText('checkout')).toBeInTheDocument();
    });

    it('opens the event the URL names', async () => {
      let listed = false;
      seedTwoEvents();
      server.use(
        http.get(`${BASE}/issues/:id/events`, () => {
          listed = true;
          return HttpResponse.json(eventPage());
        }),
      );
      await renderDetail({ event: 'evt-0' });

      expect(await screen.findByRole('button', { name: '‹ Newer' })).toBeEnabled();
      expect(screen.getByText('evt-0')).toBeInTheDocument();
      expect(listed).toBe(false);
    });

    it('follows Back to the previous event', async () => {
      seedTwoEvents();
      await renderDetail();
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Older ›' }));
      expect(await screen.findByText('evt-0')).toBeInTheDocument();

      await TestBed.inject(Router).navigate([], { queryParams: { event: 'evt-1' } });

      expect(await screen.findByText('checkout')).toBeInTheDocument();
      expect(screen.queryByText('evt-0')).not.toBeInTheDocument();
    });

    it('shows the event the URL names last, whichever answer arrives last', async () => {
      const older = held();
      const newerAnsweredAgain = deferred();
      let olderPending = false;
      seedTwoEvents();
      server.use(
        http.get(`${BASE}/events/evt-0`, () => older.answer(() => HttpResponse.json(OLDER))),
        http.get(`${BASE}/events/evt-1`, () => {
          if (olderPending) setTimeout(() => setTimeout(newerAnsweredAgain.resolve));
          return HttpResponse.json({ ...EVENT, prev_event_id: 'evt-0' });
        }),
      );
      await renderDetail();
      expect(await screen.findByText('checkout')).toBeInTheDocument();
      const router = TestBed.inject(Router);

      await router.navigate([], { queryParams: { event: 'evt-0' } });
      await older.requested;
      olderPending = true;
      await router.navigate([], { queryParams: { event: 'evt-1' } });
      await newerAnsweredAgain.promise;
      older.release();
      await older.answered;

      expect(screen.getByText('checkout')).toBeInTheDocument();
      expect(screen.queryByText('evt-0')).not.toBeInTheDocument();
    });

    it('leaves the URL alone when paging fails', async () => {
      seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
      server.use(http.get(`${BASE}/events/evt-0`, () => new HttpResponse(null, { status: 500 })));
      await renderDetail({ event: 'evt-1' });
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Older ›' }));

      await waitFor(() => expect(feedback.error).toHaveBeenCalled());
      expect(eventParam()).toBe('evt-1');
    });

    it('says when paging reaches an event that is no longer stored', async () => {
      seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
      server.use(http.get(`${BASE}/events/evt-0`, () => new HttpResponse(null, { status: 404 })));
      await renderDetail();
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Older ›' }));

      await waitFor(() =>
        expect(feedback.error).toHaveBeenCalledWith('That event isn’t stored any more.'),
      );
      expect(screen.getByText('checkout')).toBeInTheDocument();
    });

    it.each<[string, () => HttpResponse<EventDetail | null>]>([
      ['is gone', () => new HttpResponse(null, { status: 404 })],
      ['belongs to another issue', () => HttpResponse.json({ ...EVENT, id: 'evt-9', issue_id: 2 })],
    ])('says so when the event in the URL %s, and offers the latest', async (_, answer) => {
      seedHandlers();
      server.use(http.get(`${BASE}/events/evt-9`, answer));
      await renderDetail({ event: 'evt-9' });
      const user = userEvent.setup();

      expect(
        await screen.findByText(
          'That event isn’t stored any more, or it belongs to another issue.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('checkout')).not.toBeInTheDocument();
      expect(feedback.error).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Show the latest event' }));

      expect(await screen.findByText('checkout')).toBeInTheDocument();
      await waitFor(() => expect(eventParam()).toBeNull());
    });

    it('logs an event in the URL that belongs to another issue', async () => {
      seedHandlers(ISSUE, { ...EVENT, id: 'evt-9', issue_id: 2 });
      const rendering = renderDetail({ event: 'evt-9' });
      const log = vi.spyOn(TestBed.inject(SelfMonitoring), 'log');
      await rendering;

      await waitFor(() =>
        expect(log).toHaveBeenCalledWith('warn', 'Event belongs to another Issue', {
          issue_id: 1,
          event_issue_id: 2,
        }),
      );
    });

    it('tries the event in the URL again after it failed to load', async () => {
      let calls = 0;
      seedHandlers();
      server.use(
        http.get(`${BASE}/events/evt-0`, () =>
          ++calls === 1 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(OLDER),
        ),
      );
      await renderDetail({ event: 'evt-0' });
      const user = userEvent.setup();

      expect(await screen.findByText('Couldn’t load this issue’s events.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('evt-0')).toBeInTheDocument();
      expect(eventParam()).toBe('evt-0');
    });

    it('leaves the event out of the link back to the Issues list', async () => {
      seedHandlers();
      await renderDetail({ event: 'evt-1', status: 'resolved' });

      expect(await screen.findByRole('link', { name: '← Issues' })).toHaveAttribute(
        'href',
        '/issues?status=resolved',
      );
    });

    it('leaves the event out of Back to Issues on a missing issue', async () => {
      server.use(http.get(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 404 })));
      await renderDetail({ event: 'evt-1', status: 'resolved' });

      expect(await screen.findByRole('link', { name: 'Back to Issues' })).toHaveAttribute(
        'href',
        '/issues?status=resolved',
      );
    });

    it('ignores a late event of the issue the page has left', async () => {
      const lateEvent = held();
      seedHandlers();
      server.use(
        http.get(`${BASE}/events/:id`, () => lateEvent.answer(() => HttpResponse.json(EVENT))),
      );
      const { rerender } = await renderDetail();
      await lateEvent.requested;
      server.use(
        http.get(`${BASE}/issues/:id`, () =>
          HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
        ),
        http.get(`${BASE}/issues/:id/events`, () =>
          HttpResponse.json({ events: [], next_cursor: null }),
        ),
      );

      await rerender({ inputs: { id: '2' }, partialUpdate: true });
      expect(await screen.findByText('This issue has no stored events.')).toBeInTheDocument();
      lateEvent.release();

      await lateEvent.answered;
      expect(screen.getByText('This issue has no stored events.')).toBeInTheDocument();
      expect(screen.queryByText('checkout')).not.toBeInTheDocument();
    });
  });
});

describe('IssueDetailPage keyboard triage', () => {
  async function renderFromList(queryParams: Params = {}) {
    feedback = { success: vi.fn(), undoable: vi.fn(() => 7), error: vi.fn(), dismiss: vi.fn() };
    const rendered = await render(IssueDetailPage, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        provideGlobalFilters(fakeGlobalFilters()),
        { provide: Feedback, useValue: feedback },
      ],
      ...startAt(queryParams, [
        { path: '', children: [] },
        { path: 'issues', children: [] },
        { path: 'issues/:id', children: [] },
      ]),
      inputs: { id: '1' },
    });
    await screen.findByRole('heading', { name: /cannot read x/ });
    return { ...rendered, user: userEvent.setup() };
  }

  const NEXT_PAGE = { url: '/api/internal/issues', params: { cursor: 'page-2' } };

  function listed(ids: number[], more = false): void {
    TestBed.inject(IssueTrail).record(ids, more ? NEXT_PAGE : null);
  }

  function url(): string {
    return TestBed.inject(Router).url;
  }

  it('shows the issue’s place in the list and steps through it with j and k', async () => {
    seedHandlers();
    const { user } = await renderFromList();
    listed([5, 1, 7], true);

    expect(await screen.findByText('2 of 3+ in Unresolved')).toBeInTheDocument();
    await user.keyboard('j');
    await waitFor(() => expect(url()).toBe('/issues/7'));
    await user.keyboard('k');
    await waitFor(() => expect(url()).toBe('/issues/5'));
  });

  it('keeps the list’s filters but not the event when stepping to another issue', async () => {
    seedHandlers();
    await renderFromList({ status: 'resolved', event: 'evt-1' });
    listed([5, 1, 7]);

    expect(await screen.findByRole('link', { name: 'Next issue' })).toHaveAttribute(
      'href',
      '/issues/7?status=resolved',
    );
    expect(screen.getByRole('link', { name: 'Previous issue' })).toHaveAttribute(
      'href',
      '/issues/5?status=resolved',
    );
  });

  it('disables stepping past either end of the list', async () => {
    seedHandlers();
    const { user } = await renderFromList();
    listed([1]);

    expect(await screen.findByText('1 of 1 in Unresolved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous issue' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next issue' })).toBeDisabled();
    await user.keyboard('jk');
    expect(url()).toBe('/');
  });

  it('shows no place in a list the issue is not part of', async () => {
    seedHandlers();
    const { user } = await renderFromList();
    listed([5, 7]);

    await user.keyboard('j');

    expect(screen.queryByText(/ of /)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Next issue' })).not.toBeInTheDocument();
    expect(url()).toBe('/');
  });

  it('goes back to the list with u, keeping its filters', async () => {
    seedHandlers();
    const { user } = await renderFromList({ status: 'resolved', event: 'evt-1' });

    await user.keyboard('u');

    await waitFor(() => expect(url()).toBe('/issues?status=resolved'));
  });

  it('loads the list’s next page when j reaches its last loaded issue', async () => {
    seedHandlers();
    const requests: URLSearchParams[] = [];
    server.use(
      nextPages(({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({ issues: [{ id: 9 }], next_cursor: null });
      }),
    );
    const { user } = await renderFromList();
    listed([5, 1], true);
    expect(await screen.findByText('2 of 2+ in Unresolved')).toBeInTheDocument();

    await user.keyboard('j');

    await waitFor(() => expect(url()).toBe('/issues/9'));
    expect(requests.map((params) => params.get('cursor'))).toEqual(['page-2']);
    expect(screen.queryByText(/\+$/)).not.toBeInTheDocument();
  });

  it('loads the next page from the Next issue button at the last loaded issue', async () => {
    seedHandlers();
    server.use(nextPages(() => HttpResponse.json({ issues: [{ id: 9 }], next_cursor: null })));
    const { user } = await renderFromList();
    listed([5, 1], true);

    await user.click(await screen.findByRole('button', { name: 'Next issue' }));

    await waitFor(() => expect(url()).toBe('/issues/9'));
  });

  it('reports a next page that fails to load and stays on the issue', async () => {
    seedHandlers();
    server.use(nextPages(() => new HttpResponse(null, { status: 500 })));
    const { user } = await renderFromList();
    listed([5, 1], true);
    await screen.findByText('2 of 2+ in Unresolved');

    await user.keyboard('j');

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        'Couldn’t load the next issues in the list. Try again.',
      ),
    );
    expect(url()).toBe('/');
    expect(screen.getByRole('button', { name: 'Next issue' })).toBeEnabled();
  });

  it('keeps the list’s filters but not the event when j opens the next issue', async () => {
    seedHandlers();
    const { user } = await renderFromList({ status: 'resolved', event: 'evt-1' });
    listed([5, 1, 7]);
    await screen.findByText('2 of 3 in Resolved');

    await user.keyboard('j');

    await waitFor(() => expect(url()).toBe('/issues/7?status=resolved'));
  });

  it('loads each further page as j keeps reaching the end of the list', async () => {
    seedHandlers();
    const cursors: (string | null)[] = [];
    server.use(
      nextPages(({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        cursors.push(cursor);
        return HttpResponse.json(
          cursor === 'page-2'
            ? { issues: [{ id: 9 }], next_cursor: 'page-3' }
            : { issues: [{ id: 11 }], next_cursor: null },
        );
      }),
    );
    const { user, rerender } = await renderFromList();
    listed([5, 1], true);
    await screen.findByText('2 of 2+ in Unresolved');
    await user.keyboard('j');
    await waitFor(() => expect(url()).toBe('/issues/9'));

    await rerender({ inputs: { id: '9' }, partialUpdate: true });
    await waitFor(() => expect(screen.getByText('3 of 3+ in Unresolved')).toBeInTheDocument());
    await user.keyboard('j');

    await waitFor(() => expect(url()).toBe('/issues/11'));
    expect(cursors).toEqual(['page-2', 'page-3']);
  });

  it('keeps a list recorded again over a next page that answers late', async () => {
    seedHandlers();
    const nextPage = held();
    server.use(
      nextPages(() =>
        nextPage.answer(() => HttpResponse.json({ issues: [{ id: 9 }], next_cursor: null })),
      ),
    );
    const { user } = await renderFromList();
    listed([5, 1], true);
    await screen.findByText('2 of 2+ in Unresolved');
    await user.keyboard('j');
    await nextPage.requested;

    listed([1, 4]);
    nextPage.release();

    await nextPage.answered;
    await waitFor(() => expect(url()).toBe('/issues/4'));
    expect(TestBed.inject(IssueTrail).positionOf(1)).toMatchObject({ total: 2, next: 4 });
  });

  it('asks for no further page while the neighbouring issue is already loaded', async () => {
    seedHandlers();
    let pageRequests = 0;
    server.use(
      nextPages(() => {
        pageRequests++;
        return HttpResponse.json({ issues: [], next_cursor: null });
      }),
    );
    const { user } = await renderFromList();
    listed([5, 1, 7], true);
    await screen.findByText('2 of 3+ in Unresolved');

    await user.keyboard('j');
    await waitFor(() => expect(url()).toBe('/issues/7'));
    await user.keyboard('k');

    await waitFor(() => expect(url()).toBe('/issues/5'));
    expect(pageRequests).toBe(0);
  });

  it('disables Next issue while the next page is loading', async () => {
    seedHandlers();
    const nextPage = held();
    server.use(
      nextPages(() =>
        nextPage.answer(() => HttpResponse.json({ issues: [{ id: 9 }], next_cursor: null })),
      ),
    );
    const { user } = await renderFromList();
    listed([5, 1], true);

    await user.click(await screen.findByRole('button', { name: 'Next issue' }));
    await nextPage.requested;
    expect(screen.getByRole('button', { name: 'Next issue' })).toBeDisabled();
    nextPage.release();

    await waitFor(() => expect(url()).toBe('/issues/9'));
  });

  it('tells each status button’s keys to assistive tech and in its tooltip', async () => {
    seedHandlers();
    await renderFromList();

    const resolve = screen.getByRole('button', { name: 'Resolve' });
    expect(resolve).toHaveAttribute('aria-keyshortcuts', 'r e');
    expect(resolve).toHaveAccessibleDescription(
      'It reopens if a new event arrives. Shortcut: r or e',
    );
  });

  it('resolves with e as well as r', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('e');

    await screen.findByRole('button', { name: 'Unresolve' });
    expect(patched).toEqual(['resolved']);
  });

  it('remembers the issue so the list can focus it again', async () => {
    seedHandlers();
    await renderFromList();

    expect(TestBed.inject(IssueTrail).returnCandidates()).toEqual([1]);
  });

  it('resolves with r, and unresolves with r again', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('r');
    await screen.findByRole('button', { name: 'Unresolve' });
    await user.keyboard('r');

    await screen.findByRole('button', { name: 'Resolve' });
    expect(patched).toEqual(['resolved', 'unresolved']);
  });

  it('mutes with m and unmutes with m, leaving r alone while muted', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('m');
    await screen.findByRole('button', { name: 'Unmute' });
    await user.keyboard('r');
    await user.keyboard('m');

    await screen.findByRole('button', { name: 'Resolve' });
    expect(patched).toEqual(['muted', 'unresolved']);
  });

  it('no longer changes the status on i', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('i');

    expect(patched).toEqual([]);
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeEnabled();
  });

  it('undoes the last status change with z while its Undo is offered', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('z');
    expect(patched).toEqual([]);
    await user.keyboard('r');
    await screen.findByRole('button', { name: 'Unresolve' });
    await user.keyboard('z');

    await screen.findByRole('button', { name: 'Resolve' });
    expect(patched).toEqual(['resolved', 'unresolved']);
    expect(feedback.dismiss).toHaveBeenCalledWith(7);
    await user.keyboard('z');
    expect(patched).toEqual(['resolved', 'unresolved']);
  });

  it('lets z go once the Undo window has passed', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();
    await user.keyboard('r');
    await screen.findByRole('button', { name: 'Unresolve' });

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 10_001);
    await user.keyboard('z');
    clock.mockRestore();

    expect(patched).toEqual(['resolved']);
    expect(screen.getByRole('button', { name: 'Unresolve' })).toBeInTheDocument();
  });

  it('sends one status change at a time', async () => {
    seedHandlers();
    const change = held();
    const patched: IssueStatus[] = [];
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ request }) => {
        const { status } = (await request.json()) as IssueState;
        patched.push(status);
        return change.answer(() => HttpResponse.json({ ...ISSUE, status }));
      }),
    );
    const { user } = await renderFromList();

    await user.keyboard('r');
    await change.requested;
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeDisabled();
    await user.keyboard('rm');
    change.release();

    await change.answered;
    expect(await screen.findByRole('button', { name: 'Unresolve' })).toBeEnabled();
    expect(patched).toEqual(['resolved']);
  });

  it('leaves r held with a modifier to the browser', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('{Meta>}r{/Meta}');

    expect(patched).toEqual([]);
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeEnabled();
  });

  it('steps to the older event with ] and back to the newer one with [', async () => {
    const older: EventDetail = {
      ...EVENT,
      id: 'evt-0',
      prev_event_id: null,
      next_event_id: 'evt-1',
    };
    seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
    server.use(
      http.get(`${BASE}/events/evt-0`, () => HttpResponse.json(older)),
      http.get(`${BASE}/events/evt-1`, () =>
        HttpResponse.json({ ...EVENT, prev_event_id: 'evt-0' }),
      ),
    );
    const { user } = await renderFromList();
    await screen.findByRole('button', { name: /Older/ });

    await user.keyboard(']');
    await waitFor(() => expect(url()).toBe('/?event=evt-0'));
    await waitFor(() => expect(screen.getByRole('button', { name: '‹ Newer' })).toBeEnabled());
    await user.keyboard('[[');

    await waitFor(() => expect(url()).toBe('/?event=evt-1'));
  });

  it('lists the shortcuts in a dialog on ?, and takes no keys while it is open', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();

    await user.keyboard('?');

    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Issue', 'Events', 'Help']);
    expect(shortcutRows(dialog)).toEqual([
      'Next issue in the list: j',
      'Previous issue in the list: k',
      'Back to the list: u',
      'Resolve or unresolve: r or e',
      'Mute or unmute: m',
      'Undo the last status change: z',
      'Newer event: [',
      'Older event: ]',
      'Show these shortcuts: ?',
    ]);
    await user.keyboard('r');
    expect(patched).toEqual([]);
  });

  it('takes keys again once the shortcuts dialog closes', async () => {
    seedHandlers();
    const patched = patchStatus();
    const { user } = await renderFromList();
    await user.keyboard('?');
    await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.keyboard('r');
    await waitFor(() => expect(patched).toEqual(['resolved']));
  });

  it('keeps the issue’s place when only the event changes', async () => {
    seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
    server.use(
      http.get(`${BASE}/events/evt-0`, () =>
        HttpResponse.json({ ...EVENT, id: 'evt-0', next_event_id: 'evt-1' }),
      ),
    );
    const { user } = await renderFromList({ status: 'resolved' });
    listed([5, 1, 7]);
    await screen.findByText('2 of 3 in Resolved');
    await screen.findByRole('button', { name: /Older/ });

    await user.keyboard(']');

    await waitFor(() => expect(url()).toBe('/?status=resolved&event=evt-0'));
    expect(screen.getByText('2 of 3 in Resolved')).toBeInTheDocument();
  });

  it('drops the issue’s place once the list’s filters change', async () => {
    seedHandlers();
    await renderFromList();
    listed([5, 1, 7]);
    await screen.findByText('2 of 3 in Unresolved');

    await TestBed.inject(Router).navigate([], { queryParams: { status: 'resolved' } });

    await waitFor(() => expect(screen.queryByText('2 of 3 in Unresolved')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Next issue' })).not.toBeInTheDocument();
  });

  it('finds the issue’s place again when the filters return in another order', async () => {
    seedHandlers();
    await renderFromList({ a: '1', status: 'resolved' });
    listed([5, 1, 7]);
    await screen.findByText('2 of 3 in Resolved');

    await TestBed.inject(Router).navigateByUrl('/?status=resolved&a=1');

    await waitFor(() => expect(url()).toBe('/?status=resolved&a=1'));
    expect(screen.getByText('2 of 3 in Resolved')).toBeInTheDocument();
  });

  it('finds the issue’s place in a list recorded under other filters once they match', async () => {
    seedHandlers();
    await renderFromList();
    await TestBed.inject(Router).navigate([], { queryParams: { status: 'resolved' } });
    await waitFor(() => expect(url()).toBe('/?status=resolved'));

    listed([5, 1, 7]);

    expect(await screen.findByText('2 of 3 in Resolved')).toBeInTheDocument();
  });

  it('does nothing on i while the issue is still loading', async () => {
    const issue = held();
    seedHandlers();
    const patched = patchStatus();
    server.use(http.get(`${BASE}/issues/:id`, () => issue.answer(() => HttpResponse.json(ISSUE))));
    feedback = { success: vi.fn(), undoable: vi.fn(() => 7), error: vi.fn(), dismiss: vi.fn() };
    await render(IssueDetailPage, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        provideGlobalFilters(fakeGlobalFilters()),
        { provide: Feedback, useValue: feedback },
      ],
      ...startAt({}, [{ path: '', children: [] }]),
      inputs: { id: '1' },
    });
    await issue.requested;
    const user = userEvent.setup();

    await user.keyboard('ir');
    issue.release();

    await issue.answered;
    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeEnabled();
    expect(patched).toEqual([]);
  });

  it('does nothing on [ or ] when the issue has no stored events', async () => {
    seedHandlers();
    server.use(
      http.get(`${BASE}/issues/:id/events`, () =>
        HttpResponse.json({ events: [], next_cursor: null }),
      ),
    );
    const { user } = await renderFromList();
    await screen.findByText('This issue has no stored events.');

    await user.keyboard('[[]');

    expect(url()).toBe('/');
    expect(screen.getByText('This issue has no stored events.')).toBeInTheDocument();
  });

  it('keeps the issue’s title on the browser tab when the event changes', async () => {
    seedHandlers(ISSUE, { ...EVENT, prev_event_id: 'evt-0' });
    server.use(
      http.get(`${BASE}/events/evt-0`, () =>
        HttpResponse.json({ ...EVENT, id: 'evt-0', next_event_id: 'evt-1' }),
      ),
    );
    feedback = { success: vi.fn(), undoable: vi.fn(() => 7), error: vi.fn(), dismiss: vi.fn() };
    await render(IssueDetailPage, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        provideGlobalFilters(fakeGlobalFilters()),
        { provide: Feedback, useValue: feedback },
        { provide: TitleStrategy, useExisting: PageTitle },
      ],
      ...startAt({}, [{ path: '', title: 'Issue', children: [] }]),
      inputs: { id: '1' },
    });
    await waitFor(() => expect(document.title).toBe('TypeError: cannot read x · Outpost'));
    await screen.findByRole('button', { name: /Older/ });
    const user = userEvent.setup();

    await user.keyboard(']');

    await waitFor(() => expect(TestBed.inject(Router).url).toBe('/?event=evt-0'));
    await waitFor(() => expect(document.title).toBe('TypeError: cannot read x · Outpost'));
  });

  it('names the browser tab after the issue', async () => {
    seedHandlers();
    await renderFromList();

    await waitFor(() => expect(document.title).toBe('TypeError: cannot read x · Outpost'));
  });

  it('moves focus to the title when it switches to another issue, not on first load', async () => {
    seedHandlers();
    const { rerender } = await renderFromList();
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveFocus();
    server.use(
      http.get(`${BASE}/issues/:id`, () =>
        HttpResponse.json({ ...ISSUE, id: 2, title: 'RangeError: other issue' }),
      ),
      http.get(`${BASE}/events/:id`, () => HttpResponse.json({ ...EVENT, issue_id: 2 })),
    );

    await rerender({ inputs: { id: '2' }, partialUpdate: true });

    const heading = await screen.findByRole('heading', { level: 1, name: /other issue/ });
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe('IssueDetailPage opened without a list', () => {
  const RECENT = { ...ISSUE, last_seen: new Date().toISOString() };

  async function openDirectly(
    queryParams: Params = {},
    filters: Provider = provideGlobalFilters(),
  ) {
    const rendered = await startOpening(queryParams, filters);
    await screen.findByRole('heading', { name: /cannot read x/ });
    return { ...rendered, user: userEvent.setup() };
  }

  function startOpening(queryParams: Params = {}, filters: Provider = provideGlobalFilters()) {
    feedback = { success: vi.fn(), undoable: vi.fn(() => 7), error: vi.fn(), dismiss: vi.fn() };
    return render(IssueDetailPage, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        filters,
        { provide: Feedback, useValue: feedback },
      ],
      ...startAt(
        queryParams,
        [
          { path: 'issues', children: [] },
          { path: 'issues/:id', children: [] },
        ],
        '/issues/1',
      ),
      inputs: { id: '1' },
    });
  }

  function serveList(pages: Record<string, IssuePage>): URLSearchParams[] {
    const requests: URLSearchParams[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push(params);
        return HttpResponse.json(pages[params.get('cursor') ?? ''] ?? NO_ISSUES);
      }),
    );
    return requests;
  }

  function page(ids: number[], next: string | null = null): IssuePage {
    return { issues: ids.map((id) => ({ ...ISSUE, id })), next_cursor: next };
  }

  function url(): string {
    return TestBed.inject(Router).url;
  }

  it('places a deep-linked issue in the default list, Unresolved by last seen', async () => {
    seedHandlers(RECENT);
    const requests = serveList({ '': page([5, 1, 7], 'page-2') });
    const { user } = await openDirectly();

    expect(await screen.findByText('2 of 3+ in Unresolved')).toBeInTheDocument();
    const [list] = requests;
    expect(list.get('status')).toBe('unresolved');
    expect(list.get('sort')).toBe('last_seen');
    expect(list.has('project')).toBe(false);
    const from = Date.parse(list.get('from')!);
    expect(Date.now() - from).toBeGreaterThan(13.9 * 86_400_000);
    expect(Date.now() - from).toBeLessThan(14.1 * 86_400_000);

    await user.keyboard('j');
    await waitFor(() => expect(url()).toBe('/issues/7'));
  });

  it('rebuilds the list a reloaded page names in its URL', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const requests = serveList({ '': page([5, 1, 7]) });
    const { user } = await openDirectly({ status: 'resolved', sort: 'count', range: '7d' });

    expect(await screen.findByText('2 of 3 in Resolved, last 7 days')).toBeInTheDocument();
    expect(requests[0].get('status')).toBe('resolved');
    expect(requests[0].get('sort')).toBe('count');

    await user.keyboard('u');
    await waitFor(() => expect(url()).toBe('/issues?status=resolved&sort=count&range=7d'));
  });

  it('places an issue outside the default list in its own status, and says so', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const requests = serveList({ '': page([1, 4]) });
    const { user } = await openDirectly();

    expect(await screen.findByText('1 of 2 in Resolved')).toHaveAttribute(
      'title',
      'Not in Unresolved. 1 of 2 in Resolved.',
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Not in Unresolved. 1 of 2 in Resolved.',
      ),
    );
    expect(requests.map((params) => params.get('status'))).toEqual(['resolved']);
    expect(url()).toBe('/issues/1?status=resolved');

    await user.keyboard('u');
    await waitFor(() => expect(url()).toBe('/issues?status=resolved'));
  });

  it('widens the time range to all time for an issue last seen before it', async () => {
    seedHandlers();
    const requests = serveList({ '': page([3, 1]) });
    await openDirectly();

    expect(await screen.findByText('2 of 2 in Unresolved, all time')).toBeInTheDocument();
    expect(requests.map((params) => params.has('from'))).toEqual([false]);
    expect(url()).toBe('/issues/1?range=all');
  });

  it('keeps the event in the URL when it widens the list', async () => {
    seedHandlers({ ...RECENT, status: 'muted' });
    serveList({ '': page([1]) });
    await openDirectly({ event: 'evt-1' });

    expect(await screen.findByText('1 of 1 in Muted')).toBeInTheDocument();
    expect(url()).toBe('/issues/1?event=evt-1&status=muted');
  });

  it('loads the rebuilt list’s next page when j reaches its end', async () => {
    seedHandlers(RECENT);
    const requests = serveList({ '': page([5, 1], 'page-2'), 'page-2': page([9]) });
    const { user } = await openDirectly();
    expect(await screen.findByText('2 of 2+ in Unresolved')).toBeInTheDocument();

    await user.keyboard('j');

    await waitFor(() => expect(url()).toBe('/issues/9'));
    expect(requests.map((params) => params.get('cursor'))).toEqual([null, 'page-2']);
    expect(requests[1].get('status')).toBe('unresolved');
  });

  it('searches further pages for the issue before placing it', async () => {
    seedHandlers(RECENT);
    serveList({ '': page([5], 'page-2'), 'page-2': page([6, 1], 'page-3') });
    await openDirectly();

    expect(await screen.findByText('3 of 3+ in Unresolved')).toBeInTheDocument();
  });

  it('shows no place, and leaves the URL alone, when the issue is not found in the list', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const network = watchNetwork();
    serveList({
      '': page([2], 'p2'),
      p2: page([3], 'p3'),
      p3: page([4], 'p4'),
      p4: page([5], 'p5'),
      p5: page([1]),
    });
    await openDirectly();
    await network.idle();

    expect(network.paths.filter((path) => path === '/issues')).toHaveLength(4);
    expect(screen.queryByText(/ of /)).not.toBeInTheDocument();
    expect(url()).toBe('/issues/1');
  });

  it('drops a time window the issue has no Event in, to place it in the list', async () => {
    seedHandlers(RECENT);
    server.use(
      http.get(`${BASE}/issues`, ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.has('event_from') ? page([2]) : page([5, 1]),
        ),
      ),
    );
    const from = new Date(Date.parse(RECENT.last_seen) - 60_000).toISOString();
    await openDirectly({ window: `${from}..` });

    expect(await screen.findByText('2 of 2 in Unresolved')).toBeInTheDocument();
    expect(url()).toBe('/issues/1');
  });

  it('shows no place when the list fails to load', async () => {
    seedHandlers(RECENT);
    const network = watchNetwork();
    server.use(http.get(`${BASE}/issues`, () => new HttpResponse(null, { status: 500 })));
    const capture = vi.spyOn(SelfMonitoring.prototype, 'capture');
    await openDirectly();
    await network.idle();

    expect(screen.queryByText(/ of /)).not.toBeInTheDocument();
    expect(feedback.error).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ status: 500 }));
  });

  it('keeps the list it came from over the rebuilt one', async () => {
    seedHandlers(RECENT);
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([1, 2])))),
    );
    await openDirectly();
    await list.requested;

    TestBed.inject(IssueTrail).record([4, 1, 6], null, 'Resolved');
    list.release();
    await list.answered;

    expect(await screen.findByText('2 of 3 in Unresolved')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('drops a rebuilt list that answers after the page moved to another issue', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const list = held();
    server.use(http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([1])))));
    const { rerender } = await openDirectly();
    await list.requested;

    server.use(
      http.get(`${BASE}/issues/:id`, () =>
        HttpResponse.json({ ...RECENT, id: 2, title: 'RangeError: other issue' }),
      ),
    );
    await rerender({ inputs: { id: '2' }, partialUpdate: true });
    list.release();
    await list.answered;

    expect(url()).toBe('/issues/1');
    expect(TestBed.inject(IssueTrail).positionOf(1)).toBeNull();
  });

  it('drops a rebuilt list that answers after the page closed', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const list = held();
    server.use(http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([1])))));
    const { fixture } = await openDirectly();
    await list.requested;

    fixture.destroy();
    list.release();
    await list.answered;

    expect(url()).toBe('/issues/1');
    expect(TestBed.inject(IssueTrail).positionOf(1)).toBeNull();
  });

  it('searches no list for an issue whose place a list already gives', async () => {
    seedHandlers(RECENT);
    const issue = held();
    server.use(http.get(`${BASE}/issues/:id`, () => issue.answer(() => HttpResponse.json(RECENT))));
    const network = watchNetwork();
    await startOpening();
    await issue.requested;

    TestBed.inject(IssueTrail).record([4, 1, 6], null, 'Resolved');
    issue.release();

    expect(await screen.findByText('2 of 3 in Unresolved')).toBeInTheDocument();
    await network.idle();
    expect(network.paths).not.toContain('/issues');
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('widens the list in place, so Back does not return to the narrower link', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const list = held();
    server.use(http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([1])))));
    await openDirectly();
    await list.requested;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    list.release();

    expect(await screen.findByText('1 of 1 in Resolved')).toBeInTheDocument();
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ replaceUrl: true, queryParamsHandling: 'merge' }),
    );
  });

  it('drops a widened list when the page moves to another issue while the URL changes', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const list = held();
    server.use(http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([1])))));
    const { rerender } = await openDirectly();
    await list.requested;
    const router = TestBed.inject(Router);
    const realNavigate = router.navigate.bind(router);
    const navigation = deferred();
    const navigating = deferred();
    vi.spyOn(router, 'navigate').mockImplementationOnce((...args) => {
      navigating.resolve();
      return navigation.promise.then(() => realNavigate(...args));
    });

    list.release();
    await navigating.promise;
    server.use(
      http.get(`${BASE}/issues/:id`, () =>
        HttpResponse.json({ ...RECENT, id: 2, title: 'RangeError: other issue' }),
      ),
    );
    await rerender({ inputs: { id: '2' }, partialUpdate: true });
    navigation.resolve();

    await waitFor(() => expect(url()).toBe('/issues/1?status=resolved'));
    expect(TestBed.inject(IssueTrail).positionOf(1)).toBeNull();
  });

  it('announces nothing when another list places the issue while the URL changes', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    const list = held();
    server.use(http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([1])))));
    await openDirectly();
    await list.requested;
    const router = TestBed.inject(Router);
    const realNavigate = router.navigate.bind(router);
    const moved = deferred();
    const settled = deferred();
    vi.spyOn(router, 'navigate').mockImplementationOnce(async (...args) => {
      const done = await realNavigate(...args);
      moved.resolve();
      await settled.promise;
      return done;
    });
    list.release();
    await moved.promise;

    TestBed.inject(IssueTrail).record([4, 1, 6], null, 'Unresolved');
    settled.resolve();

    expect(await screen.findByText('2 of 3 in Resolved')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('names the list it came from in the label’s tooltip, and announces nothing', async () => {
    seedHandlers(RECENT);
    serveList({ '': page([5, 1, 7]) });
    await openDirectly({ project: '1' });

    expect(await screen.findByText('2 of 3 in Unresolved, filtered')).toHaveAttribute(
      'title',
      '2 of 3 in Unresolved, filtered',
    );
    expect(screen.getByRole('status').textContent!.trim()).toBe('');
    expect(url()).toBe('/issues/1?project=1');
  });

  it('shows the latest event once widening drops an environment the issue is not in', async () => {
    seedHandlers(RECENT);
    serveList({ '': page([1]) });
    const asked: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/issues/:id/events`, ({ request }) => {
        const environment = new URL(request.url).searchParams.get('environment');
        asked.push(environment);
        return HttpResponse.json(environment ? { events: [], next_cursor: null } : eventPage());
      }),
    );
    await openDirectly({ environment: 'staging' }, GlobalFilters);

    expect(await screen.findByText('1 of 1 in Unresolved')).toBeInTheDocument();
    expect(url()).toBe('/issues/1');
    expect(await screen.findByText('checkout')).toBeInTheDocument();
    expect(asked.at(-1)).toBeNull();
    expect(asked.length).toBeLessThanOrEqual(2);
  });

  it('keeps the shown event when widening leaves the environments alone', async () => {
    seedHandlers({ ...RECENT, status: 'resolved' });
    serveList({ '': page([1]) });
    const network = watchNetwork();
    await openDirectly({}, GlobalFilters);

    expect(await screen.findByText('1 of 1 in Resolved')).toBeInTheDocument();
    await network.idle();
    expect(network.paths.filter((path) => path === '/issues/1/events')).toHaveLength(1);
  });

  it('keeps the event the URL names when widening drops an environment', async () => {
    seedHandlers(RECENT);
    serveList({ '': page([1]) });
    const asked: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/events/evt-1`, ({ request }) => {
        const environment = new URL(request.url).searchParams.get('environment');
        asked.push(environment);
        return HttpResponse.json(
          environment ? EVENT : { ...EVENT, prev_event_id: 'evt-0', next_event_id: 'evt-2' },
        );
      }),
    );
    const network = watchNetwork();
    await openDirectly({ environment: 'staging', event: 'evt-1' }, GlobalFilters);

    expect(await screen.findByText('1 of 1 in Unresolved')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Older/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: /Newer/ })).toBeEnabled();
    expect(screen.getByText('evt-1')).toBeInTheDocument();
    await network.idle();
    expect(url()).toBe('/issues/1?event=evt-1');
    expect(asked.at(-1)).toBeNull();
    expect(asked.length).toBeLessThanOrEqual(2);
    expect(network.paths).not.toContain('/issues/1/events');
  });
});
