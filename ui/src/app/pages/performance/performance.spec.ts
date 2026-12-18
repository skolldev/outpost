import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import {
  FakeGlobalFilters,
  fakeGlobalFilters,
  provideGlobalFilters,
} from '../../../mocks/global-filters';
import { deferred, held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { server } from '../../../mocks/node';
import { Project, Release, TransactionGroup, TransactionGroupPage } from '../../core/models';
import { PerformancePage } from './performance';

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

const SECOND_PROJECT: Project = {
  id: 2,
  slug: 'shop-frontend',
  name: 'shop-frontend',
  platform: 'javascript',
  created_at: '2026-06-01T00:00:00Z',
};

const RELEASES: Release[] = [
  {
    id: 1,
    version: 'shop@2.0.0',
    created_at: '2026-08-01T00:00:00Z',
    bundle_count: 0,
    artifact_count: 0,
    issue_count: 0,
    first_seen_by_environment: {},
    first_seen_not_retained: false,
  },
  {
    id: 2,
    version: 'shop@1.0.0',
    created_at: '2026-07-01T00:00:00Z',
    bundle_count: 0,
    artifact_count: 0,
    issue_count: 0,
    first_seen_by_environment: {},
    first_seen_not_retained: false,
  },
];

const CHECKOUT: TransactionGroup = {
  project_id: 1,
  name: 'GET /api/checkout/{id}',
  op: 'http.server',
  count: 12401,
  last_seen: '2026-08-18T23:00:00Z',
  total_ms: 522521,
  avg_ms: 42.1,
  max_ms: 4100,
  p50_ms: 42,
  p95_ms: 310,
  p99_ms: 1200,
};

const NO_OP: TransactionGroup = {
  project_id: 1,
  name: 'process outbox',
  op: null,
  count: 40,
  last_seen: '2026-08-10T00:00:00Z',
  total_ms: 900,
  avg_ms: 22.5,
  max_ms: 60,
  p50_ms: 20,
  p95_ms: 55,
  p99_ms: 59,
};

const HIGH_CARDINALITY_GROUPS = 5_000;

function page(
  groups: TransactionGroup[],
  overrides: Partial<TransactionGroupPage> = {},
): TransactionGroupPage {
  return {
    from: '2026-07-20T00:00:00Z',
    to: '2026-08-19T00:00:00Z',
    range_clamped: false,
    distinct_groups: groups.length,
    truncated: false,
    groups,
    ...overrides,
  };
}

async function renderPerformance(
  filters: FakeGlobalFilters = fakeGlobalFilters(),
  projects: Project[] = PROJECTS,
  queryParams: Record<string, string> = {},
  releases: () => Response | Promise<Response> = () => HttpResponse.json(RELEASES),
) {
  server.use(http.get(`${BASE}/projects`, () => HttpResponse.json(projects)));
  server.use(http.get(`${BASE}/releases`, releases));
  return render(PerformancePage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
    ...startAt(queryParams, [
      { path: '', children: [] },
      { path: 'performance/group', children: [] },
    ]),
  });
}

async function navigatedTo(path: string): Promise<Record<string, string>> {
  const router = TestBed.inject(Router);
  await waitFor(() => expect(router.url).toContain(path));
  return Object.fromEntries(new URL(router.url, 'http://localhost').searchParams);
}

function recordParam(param: string, body: TransactionGroupPage): (string | null)[] {
  const seen: (string | null)[] = [];
  server.use(
    http.get(`${BASE}/transaction-groups`, ({ request }) => {
      seen.push(new URL(request.url).searchParams.get(param));
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

describe('PerformancePage', () => {
  it('lists a row per Transaction Group with its statistics', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance();

    await screen.findByText('GET /api/checkout/{id}');
    const table = within(screen.getByRole('table'));
    expect(table.getByText('shop-backend')).toBeInTheDocument();
    expect(table.getByText('http.server')).toBeInTheDocument();
    expect(table.getByText('12,401')).toBeInTheDocument();
    expect(table.getByText('310ms')).toBeInTheDocument();
    expect(table.getByText('1.20s')).toBeInTheDocument();
    expect(table.getByText('4.10s')).toBeInTheDocument();
  });

  it('says when each Transaction Group last ran, with the exact time on hover', async () => {
    vi.useFakeTimers({ now: new Date('2026-08-19T00:00:00Z'), toFake: ['Date'] });
    try {
      server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
      await renderPerformance();

      const lastSeen = await within(await screen.findByRole('table')).findByText('1h ago');
      expect(lastSeen).toHaveAttribute('title', 'Aug 19, 2026, 04:30:00');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders a group with no op rather than dropping it', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([NO_OP]))));
    await renderPerformance();

    await screen.findByText('process outbox');
    expect(within(screen.getByRole('table')).getByText('no op')).toBeInTheDocument();
  });

  it('shows the empty state when no Transaction Groups match', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([]))));
    await renderPerformance();

    expect(
      await screen.findByText(/No Transactions match the current filters/),
    ).toBeInTheDocument();
  });

  it('shows a load error instead of claiming that no Transactions match', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups`, () =>
        HttpResponse.json({ detail: 'failed' }, { status: 500 }),
      ),
    );
    await renderPerformance();

    expect(await screen.findByRole('alert')).toHaveTextContent('Performance unavailable');
    expect(screen.queryByText(/No Transactions match the current filters/)).not.toBeInTheDocument();
  });

  it('renders distinct groups whose tuple keys would collide when joined with spaces', async () => {
    const first = { ...CHECKOUT, name: 'alpha beta', op: 'gamma' };
    const second = { ...CHECKOUT, name: 'alpha', op: 'beta gamma' };
    server.use(
      http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([first, second]))),
    );
    await renderPerformance();

    const table = within(screen.getByRole('table'));
    expect(await table.findByText('alpha beta')).toBeInTheDocument();
    expect(table.getByText('alpha')).toBeInTheDocument();
  });

  it('says so when the server clamped the range to 30 days', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups`, () =>
        HttpResponse.json(page([CHECKOUT], { range_clamped: true })),
      ),
    );
    await renderPerformance();

    expect(await screen.findByText(/Showing the last 30 days/i)).toBeInTheDocument();
  });

  it('raises no clamp notice when the window was answered as asked', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance();

    await screen.findByText('GET /api/checkout/{id}');
    expect(screen.queryByText(/Showing the last 30 days/i)).not.toBeInTheDocument();
  });

  it('warns about name cardinality above the threshold, naming unparameterized URLs', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups`, () =>
        HttpResponse.json(page([CHECKOUT], { distinct_groups: HIGH_CARDINALITY_GROUPS + 1 })),
      ),
    );
    await renderPerformance();

    expect(await screen.findByText(/5,001 distinct Transaction Groups/)).toBeInTheDocument();
    expect(screen.getByText(/unparameterized URLs/)).toBeInTheDocument();
    expect(screen.getByText(/routing integration/)).toBeInTheDocument();
  });

  it('raises no cardinality warning for a normally instrumented Project', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups`, () =>
        HttpResponse.json(page([CHECKOUT], { distinct_groups: HIGH_CARDINALITY_GROUPS })),
      ),
    );
    await renderPerformance();

    await screen.findByText('GET /api/checkout/{id}');
    expect(screen.queryByText(/distinct Transaction Groups/)).not.toBeInTheDocument();
  });

  it('still warns about cardinality when every group fell below the sample floor', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups`, () =>
        HttpResponse.json(page([], { distinct_groups: 412_903 })),
      ),
    );
    await renderPerformance();

    expect(await screen.findByText(/412,903 distinct Transaction Groups/)).toBeInTheDocument();
    expect(screen.getByText(/No Transactions match the current filters/)).toBeInTheDocument();
  });

  it('says the list was cut, and how much of it is on screen', async () => {
    server.use(
      http.get(`${BASE}/transaction-groups`, () =>
        HttpResponse.json(page([CHECKOUT, NO_OP], { truncated: true })),
      ),
    );
    await renderPerformance();

    expect(await screen.findByText(/Showing the top 2 Transaction Groups/)).toBeInTheDocument();
    expect(screen.getByText(/no next page/)).toBeInTheDocument();
  });

  it('raises no truncation notice when the whole list fits', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance();

    await screen.findByText('GET /api/checkout/{id}');
    expect(screen.queryByText(/Showing the top/)).not.toBeInTheDocument();
  });

  it('keeps the rows on screen while a filter change refetches them', async () => {
    const refetch = deferred();
    let requests = 0;
    server.use(
      http.get(`${BASE}/transaction-groups`, async () => {
        if (++requests > 1) await refetch.promise;
        return HttpResponse.json(page([CHECKOUT, NO_OP], { truncated: true }));
      }),
    );
    await renderPerformance();
    await screen.findByText('GET /api/checkout/{id}');

    await userEvent.setup().selectOptions(screen.getByLabelText('Sort Transaction Groups'), 'p95');

    await waitFor(() => expect(requests).toBe(2));
    expect(screen.getByText('GET /api/checkout/{id}')).toBeInTheDocument();
    expect(screen.getByText('process outbox')).toBeInTheDocument();
    expect(screen.getByText(/Showing the top 2 Transaction Groups/)).toBeInTheDocument();
    refetch.resolve();
  });

  it('ranks by total time until asked for another ranking', async () => {
    const seen = recordParam('sort', page([CHECKOUT]));
    await renderPerformance();
    const user = userEvent.setup();
    await screen.findByText('GET /api/checkout/{id}');
    expect(seen).toEqual(['total_ms']);

    await user.selectOptions(screen.getByLabelText('Sort Transaction Groups'), 'p95');

    await waitFor(() => expect(seen).toContain('p95'));
  });

  it('asks for every ranking it offers', async () => {
    const seen = recordParam('sort', page([CHECKOUT]));
    await renderPerformance();
    const user = userEvent.setup();
    await screen.findByText('GET /api/checkout/{id}');
    const sort = screen.getByLabelText('Sort Transaction Groups');

    for (const value of ['p95', 'p50', 'count', 'total_ms']) {
      await user.selectOptions(sort, value);
      await waitFor(() => expect(seen).toContain(value));
    }
  });

  it('debounces the search box into the request', async () => {
    const seen = recordParam('query', page([CHECKOUT]));
    await renderPerformance();
    const user = userEvent.setup();
    await screen.findByText('GET /api/checkout/{id}');

    await user.type(screen.getByPlaceholderText(/search by transaction name/i), 'cart');

    await waitFor(() => expect(seen).toContain('cart'));
    expect(seen.filter((q) => q && q !== 'cart' && 'cart'.startsWith(q))).toHaveLength(0);
  });

  it('narrows to a Release when one is chosen', async () => {
    const seen = recordParam('release', page([CHECKOUT]));
    await renderPerformance();
    const user = userEvent.setup();
    await screen.findByText('GET /api/checkout/{id}');
    expect(seen).toEqual([null]);

    await screen.findByRole('option', { name: 'shop@2.0.0' });
    await user.selectOptions(screen.getByLabelText('Filter by Release'), 'shop@2.0.0');

    await waitFor(() => expect(seen).toContain('shop@2.0.0'));
  });

  it('cannot list Releases while the view spans more than one Project', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance(fakeGlobalFilters({ project: [1, 2] }), [...PROJECTS, SECOND_PROJECT]);

    await screen.findByText('GET /api/checkout/{id}');
    expect(screen.getByLabelText('Filter by Release')).toBeDisabled();
    expect(screen.getByText(/Select a single Project to filter by Release/)).toBeInTheDocument();
  });

  it('shows a Release it cannot list, so a shared link can still be cleared', async () => {
    const seen = recordParam('release', page([CHECKOUT]));
    await renderPerformance(fakeGlobalFilters({ project: [1, 2] }), [...PROJECTS, SECOND_PROJECT], {
      release: 'shop@9.9.9',
    });
    const user = userEvent.setup();
    await screen.findByText('GET /api/checkout/{id}');

    expect(seen).toContain('shop@9.9.9');
    const select = screen.getByLabelText('Filter by Release');
    expect(select).toHaveValue('shop@9.9.9');
    expect(select).toBeEnabled();

    await user.selectOptions(select, '');

    await waitFor(() => expect(seen).toContain(null));
  });

  it('opens the detail view for the Transaction Group whose row was clicked', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('row', { name: /GET \/api\/checkout/ }));

    const params = await navigatedTo('/performance/group');
    expect(params).toMatchObject({
      group_project: '1',
      name: 'GET /api/checkout/{id}',
      op: 'http.server',
    });
  });

  it('leaves the global Project filter as it was when a group is opened', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance(fakeGlobalFilters(), PROJECTS, { project: '2' });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('row', { name: /GET \/api\/checkout/ }));

    const params = await navigatedTo('/performance/group');
    expect(params['project']).toBe('2');
    expect(params['group_project']).toBe('1');
  });

  it('omits the op for a group that has none', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([NO_OP]))));
    await renderPerformance();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('row', { name: /process outbox/ }));

    const params = await navigatedTo('/performance/group');
    expect(params['name']).toBe('process outbox');
    expect(params['op']).toBeUndefined();
  });

  it('carries the current filters into the detail view', async () => {
    server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT]))));
    await renderPerformance(fakeGlobalFilters(), PROJECTS, {
      environment: 'production',
      range: '7d',
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('row', { name: /GET \/api\/checkout/ }));

    const params = await navigatedTo('/performance/group');
    expect(params['environment']).toBe('production');
    expect(params['range']).toBe('7d');
  });

  it('carries the global time-range filter into the request', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/transaction-groups`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('from'));
        return HttpResponse.json(page([CHECKOUT]));
      }),
    );
    await renderPerformance(fakeGlobalFilters({ from: '2026-08-05T00:00:00Z' }));

    await waitFor(() => expect(seen).toContain('2026-08-05T00:00:00Z'));
  });

  it('still filters by Release after the Release list fails to load', async () => {
    const failed = held();
    failed.release();
    const seen = recordParam('release', page([CHECKOUT]));
    await renderPerformance(fakeGlobalFilters(), PROJECTS, { release: 'shop@9.9.9' }, () =>
      failed.answer(() => new HttpResponse(null, { status: 500 })),
    );
    const user = userEvent.setup();
    await failed.answered;
    await screen.findByText('GET /api/checkout/{id}');

    const select = screen.getByLabelText('Filter by Release');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent?.trim()),
    ).toEqual(['All releases', 'shop@9.9.9']);

    await user.selectOptions(select, '');

    await waitFor(() => expect(seen).toContain(null));
  });

  describe('keyboard access', () => {
    async function renderTwoGroups(queryParams: Record<string, string> = {}) {
      server.use(
        http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([CHECKOUT, NO_OP]))),
      );
      await renderPerformance(fakeGlobalFilters(), PROJECTS, queryParams);
      await screen.findByText('process outbox');
      return userEvent.setup();
    }

    function groupLink(name: string | RegExp): HTMLElement {
      return within(screen.getByRole('table')).getByRole('link', { name });
    }

    function currentUrl(): string {
      return TestBed.inject(Router).url;
    }

    it('links each group name to its detail view, keeping the page filters', async () => {
      await renderTwoGroups({ sort: 'p95' });

      const href = groupLink('process outbox').getAttribute('href') ?? '';
      const params = new URL(href, 'http://localhost').searchParams;
      expect(params.get('group_project')).toBe('1');
      expect(params.get('name')).toBe('process outbox');
      expect(params.get('sort')).toBe('p95');
    });

    it('steps down and up the rows with j and k, stopping at the ends', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('j');
      expect(groupLink(/checkout/)).toHaveFocus();
      await user.keyboard('jj');
      expect(groupLink('process outbox')).toHaveFocus();
      await user.keyboard('kk');
      expect(groupLink(/checkout/)).toHaveFocus();
    });

    it('starts from the last row when k is pressed first', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('k');

      expect(groupLink('process outbox')).toHaveFocus();
    });

    it('moves with the arrow keys once a row has focus', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('{ArrowDown}');
      expect(document.body).toHaveFocus();

      await user.keyboard('j{ArrowDown}');
      expect(groupLink('process outbox')).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(groupLink(/checkout/)).toHaveFocus();
    });

    it('opens the focused group with Enter', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('jj{Enter}');

      const params = await navigatedTo('/performance/group');
      expect(params['name']).toBe('process outbox');
    });

    it('focuses the search with / and moves to the first group with ↓', async () => {
      const user = await renderTwoGroups();
      const search = screen.getByRole('searchbox', { name: 'Search by transaction name' });

      await user.keyboard('/');
      expect(search).toHaveFocus();
      await user.keyboard('jk');
      expect(search).toHaveValue('jk');

      await user.keyboard('{ArrowDown}');
      expect(groupLink(/checkout/)).toHaveFocus();
    });

    it('leaves shortcuts held with a modifier to the browser', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('{Control>}j{/Control}{Meta>}/{/Meta}');

      expect(document.body).toHaveFocus();
    });

    it('moves nowhere on an empty list', async () => {
      server.use(http.get(`${BASE}/transaction-groups`, () => HttpResponse.json(page([]))));
      await renderPerformance();
      await screen.findByText('No Transactions match the current filters.');
      const user = userEvent.setup();
      const search = screen.getByRole('searchbox', { name: 'Search by transaction name' });

      await user.keyboard('j');
      expect(document.body).toHaveFocus();
      await user.keyboard('/{ArrowDown}');
      expect(search).toHaveFocus();
    });

    it('ignores keys that are not shortcuts', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('x');

      expect(document.body).toHaveFocus();
    });

    it('lists the shortcuts on ?, and moves no row while they are open', async () => {
      const user = await renderTwoGroups();

      await user.keyboard('?');

      const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      expect(within(dialog).getByText('Open the Transaction Group')).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Performance' })).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Help' })).toBeInTheDocument();
      expect(within(dialog).getByText('Show these shortcuts')).toBeInTheDocument();
      await user.keyboard('j');
      expect(document.activeElement?.hasAttribute('data-group-link')).toBe(false);
    });

    it('leaves a modified click on a group name to the browser', async () => {
      const user = await renderTwoGroups();
      const before = currentUrl();

      await user.keyboard('{Meta>}');
      await user.click(groupLink('process outbox'));
      await user.keyboard('{/Meta}');
      await new Promise((resolve) => setTimeout(resolve));

      expect(currentUrl()).toBe(before);
    });

    it('stays on the list when a click ends a text selection in a row', async () => {
      await renderTwoGroups();
      const before = currentUrl();
      const [count] = within(screen.getByRole('table')).getAllByText('12,401');
      window.getSelection()?.selectAllChildren(count);

      fireEvent.click(count);
      await new Promise((resolve) => setTimeout(resolve));

      window.getSelection()?.removeAllRanges();
      expect(currentUrl()).toBe(before);
    });
  });
});
