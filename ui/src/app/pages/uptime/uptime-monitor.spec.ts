import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { UptimeFailedCheck, UptimeIncidentEntry, UptimeMonitorOverview } from '../../core/models';
import { UptimeMonitorPage } from './uptime-monitor';

const BASE = '*/api/internal';

const MONITOR: UptimeMonitorOverview = {
  id: 7,
  project_id: 1,
  project_slug: 'shop-backend',
  environment: 'prod',
  url: 'https://shop.example.com/health',
  interval_seconds: 60,
  status: 'up',
  open_incident: null,
  days: [],
};

const INCIDENT: UptimeIncidentEntry = {
  id: 40,
  opened_at: '2026-11-30T10:02:00Z',
  closed_at: '2026-11-30T10:12:00Z',
  first_failed_at: '2026-11-30T10:00:00Z',
  last_error: 'HTTP 503',
  failed_checks: 12,
};

function failedCheck(overrides: Partial<UptimeFailedCheck> = {}): UptimeFailedCheck {
  return {
    id: 1,
    checked_at: '2026-11-30T10:05:00Z',
    status_code: 503,
    latency_ms: 230,
    error: 'HTTP 503',
    failure_kind: 'http_status',
    requested_url: 'https://shop.example.com/health',
    final_url: 'https://shop.example.com/maintenance',
    response_excerpt: '<h1>Down for maintenance</h1>',
    response_headers: { 'content-type': 'text/html', 'retry-after': '120' },
    incident_id: 40,
    ...overrides,
  };
}

interface Seed {
  incidents?: UptimeIncidentEntry[];
  pages?: Record<string, { failed_checks: UptimeFailedCheck[]; next_cursor: string | null }>;
}

function seed({ incidents = [INCIDENT], pages = {} }: Seed = {}): string[] {
  const requests: string[] = [];
  server.use(
    http.get(`${BASE}/uptime/monitors/:id/overview`, () => HttpResponse.json(MONITOR)),
    http.get(`${BASE}/uptime/monitors/:id/incidents`, () => HttpResponse.json({ incidents })),
    http.get(`${BASE}/uptime/monitors/:id/failed-checks`, ({ request }) => {
      const query = new URL(request.url).search;
      requests.push(query);
      return HttpResponse.json(
        pages[query] ?? { failed_checks: [failedCheck()], next_cursor: null },
      );
    }),
  );
  return requests;
}

function serveChecks(answer: (query: string) => Response | Promise<Response>): void {
  server.use(
    http.get(`${BASE}/uptime/monitors/:id/failed-checks`, ({ request }) =>
      answer(new URL(request.url).search),
    ),
  );
}

function checksPage(status: number, nextCursor: string | null = null) {
  return HttpResponse.json({
    failed_checks: [failedCheck({ id: status, status_code: status, error: `HTTP ${status}` })],
    next_cursor: nextCursor,
  });
}

async function renderPage(inputs: { id: string; day?: string } = { id: '7' }) {
  return render(UptimeMonitorPage, {
    providers: [provideHttpClient(), provideRouter([])],
    inputs,
  });
}

describe('UptimeMonitorPage', () => {
  it('shows the Monitor and a failed Check with what the URL answered', async () => {
    seed();
    await renderPage();

    expect(
      await screen.findByRole('heading', { name: 'https://shop.example.com/health' }),
    ).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Failed checks' });
    const check = within(list).getByRole('listitem');
    expect(within(check).getByText('HTTP 503')).toBeInTheDocument();
    expect(within(check).getByText('https://shop.example.com/maintenance')).toBeInTheDocument();
    expect(within(check).getByText('retry-after')).toBeInTheDocument();
  });

  it('shows the response excerpt as text, never as markup', async () => {
    seed();
    await renderPage();

    expect(await screen.findByText('<h1>Down for maintenance</h1>')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Down for maintenance' })).toBeNull();
  });

  it('says when a Check was recorded before details were captured', async () => {
    seed({
      pages: {
        '': {
          failed_checks: [
            failedCheck({
              failure_kind: 'connection_refused',
              status_code: null,
              error: 'java.net.ConnectException: Connection refused',
              requested_url: null,
              final_url: null,
              response_excerpt: null,
              response_headers: null,
              incident_id: null,
            }),
          ],
          next_cursor: null,
        },
      },
    });
    await renderPage();

    const list = await screen.findByRole('list', { name: 'Failed checks' });
    expect(within(list).getByText('Connection refused')).toBeInTheDocument();
    expect(within(list).getByText(/not captured/i)).toBeInTheDocument();
    expect(within(list).getByText(/lone failure/i)).toBeInTheDocument();
  });

  it('shows the Incident timeline with downtime measured from recognition', async () => {
    seed();
    await renderPage();

    const timeline = await screen.findByRole('list', { name: 'Incidents' });
    const incident = within(timeline).getByRole('listitem');
    expect(within(incident).getByText('Resolved')).toBeInTheDocument();
    expect(within(incident).getByText(/down 10m/i)).toBeInTheDocument();
  });

  describe('the times of an Incident', () => {
    async function timesOf(incident: Partial<UptimeIncidentEntry>) {
      seed({ incidents: [{ ...INCIDENT, ...incident }] });
      await renderPage();
      const list = await screen.findByRole('list', { name: 'Incidents' });
      return [...within(list).getByRole('listitem').querySelectorAll('dt')].map((term) => [
        term.textContent!.trim(),
        term.nextElementSibling!.textContent!.replace(/\s+/g, ' ').trim(),
      ]);
    }

    it('names the first failure, the opening and the recovery, each with its date', async () => {
      expect(
        await timesOf({
          first_failed_at: '2026-11-30T18:25:00Z',
          opened_at: '2026-11-30T18:35:00Z',
          closed_at: '2026-11-30T18:45:00Z',
        }),
      ).toEqual([
        ['First failure', 'Nov 30, 2026, 11:55:00 PM'],
        ['Opened', 'Dec 1, 2026, 12:05:00 AM'],
        ['Recovered', 'Dec 1, 2026, 12:15:00 AM'],
      ]);
    });

    it('leaves the recovery out while the Incident is ongoing', async () => {
      const times = await timesOf({ closed_at: null });

      expect(times.map(([label]) => label)).toEqual(['First failure', 'Opened']);
    });

    it.each([
      ['was not recorded', null],
      ['is later than the opening, its early Checks gone', '2026-11-30T10:03:00Z'],
      ['is the Check that opened the Incident, the two before it gone', INCIDENT.opened_at],
    ])('says the first failure is not available when it %s', async (_, first_failed_at) => {
      const times = await timesOf({ first_failed_at });

      expect(times[0]).toEqual(['First failure', 'not available']);
    });
  });

  describe('the links into an Incident’s time', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T12:00:00Z') });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const TEN_PAST: Partial<UptimeIncidentEntry> = {
      first_failed_at: '2026-11-30T10:00:00Z',
      opened_at: '2026-11-30T10:10:00Z',
      closed_at: '2026-11-30T10:42:00Z',
    };

    async function linkParams(
      name: string,
      incident: Partial<UptimeIncidentEntry> = {},
      intervalSeconds = 60,
    ) {
      seed({ incidents: [{ ...INCIDENT, ...TEN_PAST, ...incident }] });
      server.use(
        http.get(`${BASE}/uptime/monitors/:id/overview`, () =>
          HttpResponse.json({ ...MONITOR, interval_seconds: intervalSeconds }),
        ),
      );
      await renderPage();
      const href = (await screen.findByRole('link', { name })).getAttribute('href')!;
      const url = new URL(href, 'http://outpost.test');
      return { path: url.pathname, params: Object.fromEntries(url.searchParams) };
    }

    const SCOPE = { project: '1', environment: 'prod', range: '24h' };
    const WINDOW = '2026-11-30T09:55:00.000Z..2026-11-30T10:42:00.000Z';

    it.each([
      ['View logs', '/logs', {}],
      ['View issues', '/issues', { status: '' }],
      ['View traces', '/traces', {}],
    ])('%s carries the Monitor’s scope and the Incident’s window', async (name, path, extra) => {
      expect(await linkParams(name)).toEqual({
        path,
        params: { ...SCOPE, window: WINDOW, ...extra },
      });
    });

    it('replaces the Project, Environment and range the header selects', async () => {
      seed({ incidents: [{ ...INCIDENT, ...TEN_PAST }] });
      await render(UptimeMonitorPage, {
        providers: [
          provideHttpClient(),
          provideRouter([]),
          provideGlobalFilters(
            fakeGlobalFilters({ project: [9], environments: ['staging'], range: '30d' }),
          ),
        ],
        inputs: { id: '7' },
      });

      const link = await screen.findByRole('link', { name: 'View logs' });
      const params = new URL(link.getAttribute('href')!, 'http://outpost.test').searchParams;
      expect(params.getAll('project')).toEqual(['1']);
      expect(params.getAll('environment')).toEqual(['prod']);
      expect(params.get('range')).toBe('24h');
    });

    it('reaches one check interval back when the Monitor checks rarely', async () => {
      const { params } = await linkParams('View logs', {}, 3600);

      expect(params['window']).toBe('2026-11-30T09:00:00.000Z..2026-11-30T10:42:00.000Z');
    });

    it('starts on the day before when the first failure follows midnight', async () => {
      const { params } = await linkParams('View logs', {
        first_failed_at: '2026-11-30T00:02:00Z',
        opened_at: '2026-11-30T00:12:00Z',
        closed_at: '2026-11-30T00:20:00Z',
      });

      expect(params['window']).toBe('2026-11-29T23:57:00.000Z..2026-11-30T00:20:00.000Z');
    });

    it('holds an Incident that opened on the day after its first failure', async () => {
      const { params } = await linkParams('View logs', {
        first_failed_at: '2026-11-29T23:55:00Z',
        opened_at: '2026-11-30T00:05:00Z',
        closed_at: '2026-11-30T00:20:00Z',
      });

      expect(params['window']).toBe('2026-11-29T23:50:00.000Z..2026-11-30T00:20:00.000Z');
    });

    it('widens the range of its links before the window slides out of it', async () => {
      vi.useFakeTimers({
        toFake: ['Date', 'setInterval', 'clearInterval'],
        now: new Date('2026-11-30T10:30:00Z'),
      });
      const { params } = await linkParams('View logs', { closed_at: null });
      expect(params['range']).toBe('1h');

      vi.advanceTimersByTime(21 * 60_000);

      await vi.waitFor(() =>
        expect(screen.getByRole('link', { name: 'View logs' })).toHaveAttribute(
          'href',
          expect.stringContaining('range=24h'),
        ),
      );
    });

    it('leaves the end open while the Incident is ongoing', async () => {
      const { params } = await linkParams('View logs', { closed_at: null });

      expect(params['window']).toBe('2026-11-30T09:55:00.000Z..');
    });

    it.each([
      [null, 600, '2026-11-30T09:40:00.000Z'],
      [null, 60, '2026-11-30T10:05:00.000Z'],
      ['2026-11-30T10:20:00Z', 600, '2026-11-30T09:40:00.000Z'],
      ['2026-11-30T10:10:00Z', 600, '2026-11-30T09:40:00.000Z'],
    ])(
      'starts three intervals before the opening when the first failure is %s (every %is)',
      async (first_failed_at, interval, from) => {
        const { params } = await linkParams('View logs', { first_failed_at }, interval);

        expect(params['window']).toBe(`${from}..2026-11-30T10:42:00.000Z`);
      },
    );

    it('picks a range that still holds an old Incident', async () => {
      const { params } = await linkParams('View logs', {
        first_failed_at: '2026-10-01T10:00:00Z',
        opened_at: '2026-10-01T10:10:00Z',
        closed_at: '2026-10-01T10:20:00Z',
      });

      expect(params['range']).toBe('all');
    });
  });

  it('expands an Incident to list the failed Checks that make it up', async () => {
    const requests = seed({
      pages: {
        '?incident_id=40': {
          failed_checks: [failedCheck({ id: 9, error: 'HTTP 502', status_code: 502 })],
          next_cursor: null,
        },
      },
    });
    await renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /show 12 failed checks/i }));

    const members = await screen.findByRole('list', { name: 'Failed checks in this incident' });
    expect(within(members).getByText('HTTP 502')).toBeInTheDocument();
    expect(requests).toContain('?incident_id=40');
  });

  it('narrows to the day it was opened for', async () => {
    const requests = seed();
    await renderPage({ id: '7', day: '2026-11-30' });

    expect(await screen.findByText(/showing nov 30, 2026/i)).toBeInTheDocument();
    await waitFor(() => expect(requests).toContain('?day=2026-11-30'));
    expect(screen.getByRole('link', { name: /all 90 days/i })).toBeInTheDocument();
  });

  it('loads the next page of failed Checks', async () => {
    seed({
      pages: {
        '': { failed_checks: [failedCheck({ id: 1 })], next_cursor: 'abc' },
        '?cursor=abc': {
          failed_checks: [failedCheck({ id: 2, error: 'HTTP 500', status_code: 500 })],
          next_cursor: null,
        },
      },
    });
    await renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    const list = screen.getByRole('list', { name: 'Failed checks' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('offers to try a failed Load more again and keeps what is shown', async () => {
    seed({ incidents: [] });
    let attempts = 0;
    serveChecks((query) => {
      if (query !== '?cursor=abc') return checksPage(503, 'abc');
      return ++attempts === 1 ? new HttpResponse(null, { status: 500 }) : checksPage(502);
    });
    await renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Couldn’t load more failed checks.')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Failed checks' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await within(list).findByText('HTTP 502')).toBeInTheDocument();
    expect(within(list).getByText('HTTP 503')).toBeInTheDocument();
  });

  it('keeps the new day’s Checks when the previous day’s next page answers late', async () => {
    seed({ incidents: [] });
    const late = held();
    serveChecks((query) => {
      if (query.includes('cursor=abc')) return late.answer(() => checksPage(502));
      return query === '?day=2026-11-30' ? checksPage(503, 'abc') : checksPage(500);
    });
    const { rerender } = await renderPage({ id: '7', day: '2026-11-30' });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await late.requested;

    await rerender({ inputs: { id: '7', day: '2026-11-27' } });
    expect(await screen.findByText('HTTP 500')).toBeInTheDocument();
    late.release();
    await late.answered;

    const list = screen.getByRole('list', { name: 'Failed checks' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText('HTTP 500')).toBeInTheDocument();
  });

  it('keeps the previous day’s Checks on screen until the new day’s answer', async () => {
    seed({ incidents: [] });
    const next = held();
    serveChecks((query) =>
      query === '?day=2026-11-27' ? next.answer(() => checksPage(500)) : checksPage(503),
    );
    const { rerender } = await renderPage({ id: '7', day: '2026-11-30' });
    expect(await screen.findByText('HTTP 503')).toBeInTheDocument();

    await rerender({ inputs: { id: '7', day: '2026-11-27' } });
    await next.requested;

    expect(
      await screen.findByRole('status', { name: 'Loading failed checks' }),
    ).toBeInTheDocument();
    expect(screen.getByText('HTTP 503')).toBeInTheDocument();

    next.release();
    expect(await screen.findByText('HTTP 500')).toBeInTheDocument();
    expect(screen.queryByText('HTTP 503')).not.toBeInTheDocument();
  });

  it('keeps the Monitor and its Incidents when the failed Checks fail to load', async () => {
    seed();
    let attempts = 0;
    serveChecks(() =>
      ++attempts === 1 ? new HttpResponse(null, { status: 500 }) : checksPage(503),
    );
    await renderPage();

    expect(await screen.findByText('Couldn’t load failed checks.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: MONITOR.url })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Incidents' })).toBeInTheDocument();
    expect(screen.queryByText('No failed checks in the last 90 days.')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    const list = await screen.findByRole('list', { name: 'Failed checks' });
    expect(within(list).getByText('HTTP 503')).toBeInTheDocument();
  });

  it.each([
    [undefined, 'No failed checks in the last 90 days.'],
    ['2026-11-30', 'No failed checks on this day.'],
  ])('says there are no failed Checks only once that is known (day %s)', async (day, message) => {
    seed({ incidents: [] });
    const checks = held();
    serveChecks(() =>
      checks.answer(() => HttpResponse.json({ failed_checks: [], next_cursor: null })),
    );
    await renderPage({ id: '7', day });
    await checks.requested;

    expect(
      await screen.findByRole('status', { name: 'Loading failed checks' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();

    checks.release();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading failed checks' })).not.toBeInTheDocument();
  });

  it('pages an Incident’s Checks apart from the Monitor’s', async () => {
    seed();
    serveChecks((query) => {
      if (query === '?incident_id=40') return checksPage(502, 'abc');
      if (query === '?incident_id=40&cursor=abc') return checksPage(504);
      return checksPage(503);
    });
    await renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /show 12 failed checks/i }));

    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    const members = screen.getByRole('list', { name: 'Failed checks in this incident' });
    expect(await within(members).findByText('HTTP 504')).toBeInTheDocument();
    expect(within(members).getByText('HTTP 502')).toBeInTheDocument();
    expect(within(members).queryByText('Part of an incident')).not.toBeInTheDocument();
    const all = screen.getByRole('list', { name: 'Failed checks' });
    expect(within(all).getAllByRole('listitem')).toHaveLength(1);
    expect(within(all).getByText('Part of an incident')).toBeInTheDocument();
  });

  it('says so when an Incident’s Checks are no longer stored', async () => {
    seed({ pages: { '?incident_id=40': { failed_checks: [], next_cursor: null } } });
    await renderPage();

    await userEvent.click(await screen.findByRole('button', { name: /show 12 failed checks/i }));

    expect(await screen.findByText('No failed checks in this incident.')).toBeInTheDocument();
  });

  describe('the Incidents after the day changes', () => {
    async function changeDay(before: UptimeIncidentEntry[], after: UptimeIncidentEntry[]) {
      seed();
      const next = held();
      server.use(
        http.get(`${BASE}/uptime/monitors/:id/incidents`, ({ request }) =>
          new URL(request.url).searchParams.get('day') === '2026-11-27'
            ? next.answer(() => HttpResponse.json({ incidents: after }))
            : HttpResponse.json({ incidents: before }),
        ),
      );
      const { rerender } = await renderPage({ id: '7', day: '2026-11-30' });
      await screen.findByRole('heading', { name: 'Incidents' });
      expect(screen.queryByRole('status', { name: 'Loading incidents' })).not.toBeInTheDocument();
      await rerender({ inputs: { id: '7', day: '2026-11-27' } });
      await next.requested;
      expect(await screen.findByRole('status', { name: 'Loading incidents' })).toBeInTheDocument();
      return next;
    }

    it('says there are none only once the new day has answered', async () => {
      const next = await changeDay([], []);
      expect(screen.queryByText('No incidents on this day.')).not.toBeInTheDocument();

      next.release();

      expect(await screen.findByText('No incidents on this day.')).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Loading incidents' })).not.toBeInTheDocument();
    });

    it('collapses an open Incident that the new day also has', async () => {
      seed();
      server.use(
        http.get(`${BASE}/uptime/monitors/:id/incidents`, ({ request }) =>
          HttpResponse.json({
            incidents: [
              new URL(request.url).searchParams.has('day')
                ? INCIDENT
                : { ...INCIDENT, last_error: 'HTTP 504' },
            ],
          }),
        ),
      );
      const { rerender } = await renderPage({ id: '7', day: '2026-11-30' });
      await userEvent.click(await screen.findByRole('button', { name: /show 12 failed checks/i }));
      const members = { name: 'Failed checks in this incident' };
      expect(await screen.findByRole('list', members)).toBeInTheDocument();

      await rerender({ inputs: { id: '7', day: undefined } });

      expect(await screen.findByText('HTTP 504')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /show 12 failed checks/i })).toBeInTheDocument();
      expect(screen.queryByRole('list', members)).not.toBeInTheDocument();
    });

    it('keeps the previous day’s on screen until the new day has answered', async () => {
      const next = await changeDay([INCIDENT], [{ ...INCIDENT, id: 41, last_error: 'HTTP 504' }]);
      const list = screen.getByRole('list', { name: 'Incidents' });
      expect(within(list).getByText('HTTP 503')).toBeInTheDocument();

      next.release();

      expect(await within(list).findByText('HTTP 504')).toBeInTheDocument();
      expect(within(list).queryByText('HTTP 503')).not.toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Loading incidents' })).not.toBeInTheDocument();
    });
  });

  it('leaves an Incident hidden when its Checks answer after it was hidden', async () => {
    seed();
    const late = held();
    serveChecks((query) =>
      query === '?incident_id=40' ? late.answer(() => checksPage(502)) : checksPage(503),
    );
    await renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /show 12 failed checks/i }));
    await late.requested;

    await userEvent.click(screen.getByRole('button', { name: /hide failed checks/i }));
    late.release();
    await late.answered;

    expect(screen.getByRole('button', { name: /show 12 failed checks/i })).toBeInTheDocument();
    expect(screen.queryByText('HTTP 502')).not.toBeInTheDocument();
  });

  it('offers to try again when an Incident’s Checks fail to load', async () => {
    seed();
    let attempts = 0;
    serveChecks((query) => {
      if (query !== '?incident_id=40') return checksPage(503);
      return ++attempts === 1 ? new HttpResponse(null, { status: 500 }) : checksPage(502);
    });
    await renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /show 12 failed checks/i }));

    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    const members = await screen.findByRole('list', { name: 'Failed checks in this incident' });
    expect(within(members).getByText('HTTP 502')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('shows that the Monitor is loading until it answers', async () => {
    seed();
    const monitor = held();
    server.use(
      http.get(`${BASE}/uptime/monitors/:id/overview`, () =>
        monitor.answer(() => HttpResponse.json(MONITOR)),
      ),
    );
    await renderPage();
    await monitor.requested;

    expect(await screen.findByRole('status', { name: 'Loading monitor' })).toBeInTheDocument();
    monitor.release();

    expect(await screen.findByRole('heading', { name: MONITOR.url })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading monitor' })).not.toBeInTheDocument();
  });

  it('says the Monitor is unavailable when it fails to load', async () => {
    seed();
    server.use(
      http.get(
        `${BASE}/uptime/monitors/:id/overview`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    await renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Uptime Monitor unavailable');
  });

  it('says so when the Monitor does not exist', async () => {
    server.use(
      http.get(
        `${BASE}/uptime/monitors/:id/overview`,
        () => new HttpResponse(null, { status: 404 }),
      ),
      http.get(
        `${BASE}/uptime/monitors/:id/incidents`,
        () => new HttpResponse(null, { status: 404 }),
      ),
      http.get(
        `${BASE}/uptime/monitors/:id/failed-checks`,
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
    await renderPage();

    expect(await screen.findByText(/no such uptime monitor/i)).toBeInTheDocument();
  });
});
