import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import {
  FakeGlobalFilters,
  fakeGlobalFilters,
  provideGlobalFilters,
} from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import {
  Project,
  TransactionGroup,
  TransactionGroupDetail,
  TransactionGroupTrend,
} from '../../core/models';
import { TransactionGroupDetailPage } from './transaction-group-detail';

const BASE = '*/api/internal';

const PROJECTS: Project[] = [
  {
    id: 1,
    slug: 'shop-backend',
    name: 'shop-backend',
    platform: 'java',
    created_at: '2026-06-01T00:00:00Z',
  },
];

const CHECKOUT: TransactionGroup = {
  project_id: 1,
  name: 'GET /api/checkout/{id}',
  op: 'http.server',
  count: 12401,
  total_ms: 522521,
  avg_ms: 42.1,
  max_ms: 4100,
  p50_ms: 42,
  p95_ms: 310,
  p99_ms: 1200,
};

const NO_OP: TransactionGroup = { ...CHECKOUT, name: 'process outbox', op: null };

/**
 * Four 6-hour buckets on the grid the server bins to, holding a flat stretch and then
 * a step change in both series — the shape the chart exists to make visible.
 */
const TREND: TransactionGroupTrend = {
  from: '2026-07-20T00:00:00Z',
  bucket_seconds: 21600,
  points: [
    { start: '2026-07-20T00:00:00Z', count: 300, p50_ms: 42, p95_ms: 120 },
    { start: '2026-07-20T06:00:00Z', count: 280, p50_ms: 44, p95_ms: 130 },
    // The regression: both series move, so it is not only the tail that got worse.
    { start: '2026-07-20T12:00:00Z', count: 310, p50_ms: 210, p95_ms: 640 },
    { start: '2026-07-20T18:00:00Z', count: 295, p50_ms: 205, p95_ms: 610 },
  ],
};

function detail(
  group: TransactionGroup,
  overrides: Partial<TransactionGroupDetail> = {},
): TransactionGroupDetail {
  return {
    from: '2026-07-20T00:00:00Z',
    to: '2026-07-21T00:00:00Z',
    range_clamped: false,
    group,
    trend: TREND,
    ...overrides,
  };
}

/** The link the leaderboard produces: the whole key, with `op` omitted when it is null. */
const KEY = { group_project: '1', name: 'GET /api/checkout/{id}', op: 'http.server' };

async function renderDetail(
  queryParams: Record<string, string> = KEY,
  filters: FakeGlobalFilters = fakeGlobalFilters({ project: [1] }),
) {
  server.use(http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)));
  // Joined by hand, not URLSearchParams: the render helper splits the query string
  // unencoded, so percent-encoding here would arrive as a literal `%2F`.
  const query = Object.entries(queryParams)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return render(TransactionGroupDetailPage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
    // `/traces` is a real route here so a click actually navigates, rather than the
    // assertions testing the test's own routing.
    routes: [
      { path: '', children: [] },
      { path: 'traces', children: [] },
    ],
    initialRoute: `/?${query}`,
  });
}

/** Records one query param of every detail request the page issues. */
function recordParam(param: string, body: TransactionGroupDetail): (string | null)[] {
  const seen: (string | null)[] = [];
  server.use(
    http.get(`${BASE}/transaction-groups/detail`, ({ request }) => {
      seen.push(new URL(request.url).searchParams.get(param));
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

/** The query params a deep link navigates to, read off the router after clicking it. */
async function clickAndReadParams(name: RegExp): Promise<Record<string, string>> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('link', { name }));
  const router = TestBed.inject(Router);
  await waitFor(() => expect(router.url).toContain('/traces'));
  return Object.fromEntries(new URL(router.url, 'http://localhost').searchParams);
}

describe('TransactionGroupDetailPage', () => {
  it('shows the statistics of the Transaction Group named by the link', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail();

    expect(await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' })).toBeVisible();
    expect(screen.getByText('http.server')).toBeInTheDocument();
    expect(screen.getByText('12,401')).toBeInTheDocument();
    // p50 42ms, p95 310ms, p99 1.20s, avg 42.1ms, max 4.10s, total 8.7min.
    expect(screen.getByText('310ms')).toBeInTheDocument();
    expect(screen.getByText('1.20s')).toBeInTheDocument();
    expect(screen.getByText('4.10s')).toBeInTheDocument();
    expect(screen.getByText('8.7min')).toBeInTheDocument();
  });

  /**
   * The chart turns the statistics into a report — a p95 that stepped up on a given
   * afternoon is a bug, not just a ranking. Asserted through its accessible name and
   * axis text, not the geometry, which is the component's own business.
   */
  it('charts p50 and p95 over the window the statistics were computed for', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail();

    // Both series named, the ladder's width for this range, and the worst point on it.
    expect(
      await screen.findByRole('img', { name: /p50 and p95 duration per 6 hours/i }),
    ).toBeVisible();
    expect(screen.getByRole('img', { name: /peak p95 640ms/i })).toBeVisible();
    // The axis scales to a round number above the peak, so a step change has headroom to show.
    expect(screen.getByText('750ms')).toBeInTheDocument();
    expect(screen.getByText('375ms')).toBeInTheDocument();
  });

  it('names both percentiles and the sample count of a bucket', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail();
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    // The per-bucket `<title>`, which is what a pointer over that column surfaces.
    expect(screen.getByText(/p50 210ms, p95 640ms, 310 Transactions/)).toBeInTheDocument();
  });

  /**
   * A group can exist over the window while every bucket is empty of filtered
   * Transactions. An empty plot with axes would read as "all zero"; the words say what's true.
   */
  it('says so when there is nothing to chart', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () =>
        HttpResponse.json(
          detail(CHECKOUT, { trend: { ...TREND, points: [] } as TransactionGroupTrend }),
        ),
      ),
    );
    await renderDetail();

    expect(await screen.findByText(/no Transactions in this window to chart/i)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /p50 and p95/i })).not.toBeInTheDocument();
  });

  /**
   * (Project, name, op) is the whole key, so a link with no `op` asks for the group
   * whose op is null — not for "any op", which names a set of groups rather than one.
   */
  it('keeps the statistics and chart on screen while a filter change refetches them', async () => {
    let release: () => void = () => undefined;
    let requests = 0;
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, async () => {
        if (++requests > 1) await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(detail(CHECKOUT));
      }),
    );
    const filters = fakeGlobalFilters({ project: [1] });
    const { fixture } = await renderDetail(KEY, filters);
    const chart = await screen.findByRole('img', { name: /p50 and p95 duration per 6 hours/i });

    filters.environments.set(['staging']);
    fixture.detectChanges();

    await waitFor(() => expect(requests).toBe(2));
    expect(screen.getByRole('heading', { name: 'GET /api/checkout/{id}' })).toBeVisible();
    expect(screen.getByText('12,401')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /p50 and p95 duration per 6 hours/i })).toBe(chart);
    release();
  });

  it('asks for the null-op group when the link carries no op', async () => {
    const seen = recordParam('op', detail(NO_OP));
    await renderDetail({ group_project: '1', name: 'process outbox' });

    await screen.findByRole('heading', { name: 'process outbox' });
    expect(seen).toEqual([null]);
    expect(screen.getByText('no op')).toBeInTheDocument();
  });

  it('carries the Project, Environment Name and time range into the request', async () => {
    const seen: URLSearchParams[] = [];
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json(detail(CHECKOUT));
      }),
    );
    await renderDetail(
      KEY,
      fakeGlobalFilters({ from: '2026-08-05T00:00:00Z', environments: ['production'] }),
    );

    await waitFor(() => expect(seen).not.toHaveLength(0));
    const params = seen[seen.length - 1];
    expect(params.get('project')).toBe('1');
    expect(params.get('name')).toBe('GET /api/checkout/{id}');
    expect(params.get('environment')).toBe('production');
    expect(params.get('from')).toBe('2026-08-05T00:00:00Z');
  });

  /**
   * The group's Project is its identity, not the global Project filter — which may
   * name several Projects, or none.
   */
  it('reads the group’s Project from its own param, not the global Project filter', async () => {
    const seen = recordParam('project', detail(CHECKOUT));
    await renderDetail({ ...KEY, project: '2' });

    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });
    expect(seen).toEqual(['1']);
  });

  /** Links shared before `group_project` existed carried the identity in `project`. */
  it('still opens a link that names the group’s Project as `project`', async () => {
    const seen = recordParam('project', detail(CHECKOUT));
    await renderDetail({ project: '1', name: 'GET /api/checkout/{id}', op: 'http.server' });

    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });
    expect(seen).toEqual(['1']);
  });

  /** Inherited from the leaderboard's own Release filter, so both views agree. */
  it('carries a Release filter through from the list it was opened from', async () => {
    const seen = recordParam('release', detail(CHECKOUT));
    await renderDetail({ ...KEY, release: 'shop@2.0.0' });

    await waitFor(() => expect(seen).toContain('shop@2.0.0'));
  });

  it('says so when the server clamped the range to 30 days', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () =>
        HttpResponse.json(detail(CHECKOUT, { range_clamped: true })),
      ),
    );
    await renderDetail();

    expect(await screen.findByText(/Showing the last 30 days/i)).toBeInTheDocument();
  });

  it('shows the clamp notice when a clamped window contains no Transactions', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () =>
        HttpResponse.json(
          {
            detail: 'no Transactions',
            from: '2026-07-20T00:00:00Z',
            to: '2026-08-19T00:00:00Z',
            range_clamped: true,
          },
          { status: 404 },
        ),
      ),
    );
    await renderDetail({ ...KEY, range: 'all' });

    expect(await screen.findByText(/Showing the last 30 days/i)).toBeInTheDocument();
    expect(screen.queryByText(/widen/i)).not.toBeInTheDocument();
  });

  /**
   * A key that names nothing in this window is the expected outcome of a shared link to
   * an endpoint that has since gone quiet — a state to explain, not a failure to report.
   */
  it('explains an empty window rather than reporting an error', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () =>
        HttpResponse.json({ detail: 'no Transactions' }, { status: 404 }),
      ),
    );
    await renderDetail();

    expect(
      await screen.findByText(/No Transactions in this Transaction Group/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a load error when the statistics cannot be computed', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () =>
        HttpResponse.json({ detail: 'failed' }, { status: 500 }),
      ),
    );
    await renderDetail();

    expect(await screen.findByRole('alert')).toHaveTextContent('Transaction Group unavailable');
  });

  it('says a link naming no Transaction Group cannot be opened', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail({ op: 'http.server' });

    expect(await screen.findByText(/does not name a Transaction Group/)).toBeInTheDocument();
  });

  /**
   * The slow link is the tail the percentiles could only point at: everything at or
   * above p95, with no upper bound.
   */
  it('links to the Traces page filtered to this group’s slow Traces', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail(KEY, fakeGlobalFilters({ environments: ['production'] }));
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    const params = await clickAndReadParams(/slow traces/i);

    expect(params['query']).toBe('GET /api/checkout/{id}');
    expect(params['min_duration']).toBe('310');
    expect(params['max_duration']).toBeUndefined();
  });

  /**
   * The typical link is bounded on both sides: median up to where the tail begins.
   * Without the upper bound, "typical" would include every cache hit, no more useful
   * to diff against a slow request than another slow one.
   */
  it('links to the Traces page filtered to this group’s typical Traces', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail();
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    const params = await clickAndReadParams(/typical traces/i);

    expect(params['query']).toBe('GET /api/checkout/{id}');
    expect(params['min_duration']).toBe('42');
    expect(params['max_duration']).toBe('310');
  });

  it('preserves fractional percentile thresholds in Trace links', async () => {
    const fractional = { ...CHECKOUT, p50_ms: 42.4, p95_ms: 310.6 };
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(fractional))),
    );
    await renderDetail();
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    const params = await clickAndReadParams(/typical traces/i);

    expect(params['min_duration']).toBe('42.4');
    expect(params['max_duration']).toBe('310.6');
  });

  /**
   * The Traces page must open on the slice the user was reading — the global Project,
   * environment and range filters carry over, while the group's identity and the
   * leaderboard's own sort mean nothing there (ADR 0032).
   */
  it('carries only the global filters through to the Traces page', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail(
      { ...KEY, sort: 'p95' },
      fakeGlobalFilters({ project: [2], environments: ['production'], range: '7d' }),
    );
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    const params = await clickAndReadParams(/slow traces/i);

    expect(params['project']).toBe('2');
    expect(params['environment']).toBe('production');
    expect(params['range']).toBe('7d');
    expect(params['group_project']).toBeUndefined();
    expect(params['name']).toBeUndefined();
    expect(params['op']).toBeUndefined();
    expect(params['sort']).toBeUndefined();
  });

  /** The statistics were computed for one Release, so the Traces behind them are too. */
  it('names the Release being read in Trace links', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () => HttpResponse.json(detail(CHECKOUT))),
    );
    await renderDetail({ ...KEY, release: 'shop@2.0.0' });
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    const params = await clickAndReadParams(/slow traces/i);

    expect(params['release']).toBe('shop@2.0.0');
  });

  it('replaces an all-time range with the effective clamped window in Trace links', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups/detail`, () =>
        HttpResponse.json(detail(CHECKOUT, { range_clamped: true })),
      ),
    );
    await renderDetail({ ...KEY, range: 'all' });
    await screen.findByRole('heading', { name: 'GET /api/checkout/{id}' });

    const params = await clickAndReadParams(/slow traces/i);

    expect(params['range']).toBe('30d');
  });
});
