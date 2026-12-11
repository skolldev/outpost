import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { UptimeMonitorOverview } from '../../core/models';
import { UptimePage } from './uptime';
import { formatUtcDay } from './uptime-stripes';

const BASE = '*/api/internal';

function utcDaysAgo(days: number): string {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(todayUtc - days * 86_400_000).toISOString().slice(0, 10);
}

function monitor(overrides: Partial<UptimeMonitorOverview> = {}): UptimeMonitorOverview {
  return {
    id: 1,
    project_id: 1,
    project_slug: 'shop-frontend',
    environment: 'prod',
    url: 'https://shop.example.com/health',
    interval_seconds: 60,
    status: 'up',
    open_incident: null,
    days: [
      { date: utcDaysAgo(1), total: 1440, failures: 0, uptime_pct: 100, avg_latency_ms: 87 },
      { date: utcDaysAgo(0), total: 720, failures: 180, uptime_pct: 75, avg_latency_ms: 120 },
    ],
    ...overrides,
  };
}

function seedOverview(monitors: UptimeMonitorOverview[]) {
  server.use(http.get(`${BASE}/uptime/overview`, () => HttpResponse.json({ monitors })));
}

async function renderUptime(filters = fakeGlobalFilters()) {
  return render(UptimePage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
  });
}

describe('UptimePage', () => {
  it('shows an empty state when no monitors exist', async () => {
    seedOverview([]);
    await renderUptime();

    expect(await screen.findByText(/No uptime monitors configured yet/)).toBeInTheDocument();
  });

  it('asks only for the monitors in the selected projects and environments', async () => {
    const requested: URLSearchParams[] = [];
    server.use(
      http.get(`${BASE}/uptime/overview`, ({ request }) => {
        requested.push(new URL(request.url).searchParams);
        return HttpResponse.json({ monitors: [monitor()] });
      }),
    );
    const filters = fakeGlobalFilters({ project: [1, 2], environments: ['prod'] });
    await renderUptime(filters);

    expect(await screen.findByText('https://shop.example.com/health')).toBeInTheDocument();
    expect(requested.at(-1)?.getAll('project')).toEqual(['1', '2']);
    expect(requested.at(-1)?.getAll('environment')).toEqual(['prod']);

    filters.setEnvironments(['staging']);

    await vi.waitFor(() => expect(requested.at(-1)?.getAll('environment')).toEqual(['staging']));
  });

  it('says no monitors match when the filter leaves none', async () => {
    seedOverview([]);
    await renderUptime(fakeGlobalFilters({ project: [1] }));

    expect(
      await screen.findByText(/No uptime monitors in the selected projects or environments/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No uptime monitors configured yet/)).not.toBeInTheDocument();
  });

  it('shows a load error and retries the request', async () => {
    let requests = 0;
    server.use(
      http.get(`${BASE}/uptime/overview`, () => {
        requests++;
        return requests === 1
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json({ monitors: [monitor()] });
      }),
    );
    await renderUptime();
    const user = userEvent.setup();

    expect(await screen.findByText('Could not load uptime data.')).toBeInTheDocument();
    expect(screen.queryByText(/No uptime monitors configured yet/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('https://shop.example.com/health')).toBeInTheDocument();
    expect(requests).toBe(2);
  });

  it('renders one row per monitor with 90 stripes', async () => {
    seedOverview([monitor(), monitor({ id: 2, url: 'https://api.example.com/health' })]);
    await renderUptime();

    expect(await screen.findByText('https://shop.example.com/health')).toBeInTheDocument();
    expect(screen.getByText('https://api.example.com/health')).toBeInTheDocument();
    const stripes = screen.getAllByRole('link', { name: /: (no checks|[\d.]+% uptime)/ });
    expect(stripes).toHaveLength(180);
  });

  it("links a Monitor's URL to its page", async () => {
    seedOverview([monitor()]);
    await renderUptime();

    const link = await screen.findByRole('link', { name: 'https://shop.example.com/health' });
    expect(link).toHaveAttribute('href', '/uptime/1');
  });

  it('shows an open incident card', async () => {
    seedOverview([
      monitor({
        status: 'down',
        open_incident: {
          id: 9,
          monitor_id: 1,
          opened_at: '2026-07-19T05:00:00Z',
          last_error: 'HTTP 503',
        },
      }),
    ]);
    await renderUptime();

    expect(await screen.findByText('Down')).toBeInTheDocument();
    expect(screen.getByText('HTTP 503')).toBeInTheDocument();
    expect(screen.getByText(/since/)).toBeInTheDocument();
  });

  it("names each stripe by its day's summary and links it to that day", async () => {
    seedOverview([monitor()]);
    await renderUptime();

    const today = utcDaysAgo(0);
    const stripe = await screen.findByRole('link', {
      name: `${formatUtcDay(today)}: 75% uptime, 180 failed / 720 checks, avg 120 ms`,
    });
    expect(stripe).toHaveAttribute('href', `/uptime/1?day=${today}`);
  });

  it('colors a stripe by uptime, tolerating a stray failure', async () => {
    seedOverview([
      monitor({
        days: [
          { date: utcDaysAgo(4), total: 1440, failures: 0, uptime_pct: 100, avg_latency_ms: 80 },
          { date: utcDaysAgo(3), total: 1440, failures: 1, uptime_pct: 99.93, avg_latency_ms: 80 },
          { date: utcDaysAgo(2), total: 1440, failures: 3, uptime_pct: 99.79, avg_latency_ms: 80 },
          { date: utcDaysAgo(1), total: 1440, failures: 360, uptime_pct: 75, avg_latency_ms: 80 },
        ],
      }),
    ]);
    await renderUptime();
    const color = async (daysAgo: number) =>
      (
        await screen.findByRole('link', {
          name: new RegExp(`^${formatUtcDay(utcDaysAgo(daysAgo))}: `),
        })
      ).style.backgroundColor;

    expect(await color(4)).toBe('var(--level-success)');
    expect(await color(3)).toBe('var(--level-success)');
    expect(await color(2)).toBe('var(--level-warn)');
    expect(await color(1)).toBe('var(--level-error)');
    expect(await color(45)).toBe('var(--level-muted-bg)');
  });

  it('names days without data as having no checks', async () => {
    seedOverview([monitor()]);
    await renderUptime();

    expect(
      await screen.findByRole('link', { name: `${formatUtcDay(utcDaysAgo(45))}: no checks` }),
    ).toBeInTheDocument();
  });
});
