import { formatDate } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Params, Router, provideRouter } from '@angular/router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import type { Mock } from 'vitest';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { deferred, held } from '../../../mocks/deferred';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { Feedback } from '../../core/feedback';
import { IssueTrail } from '../../core/issue-trail';
import { Issue, IssuePage, IssueState, Project, Release } from '../../core/models';
import { IssuesPage } from './issues';

const BASE = '*/api/internal';

const ISSUE: Issue = {
  id: 1,
  project_id: 1,
  title: 'TypeError: cannot read x',
  culprit: 'cart.service.ts',
  level: 'error',
  status: 'unresolved',
  first_seen: '2026-06-01T00:00:00Z',
  last_seen: '2026-07-01T00:00:00Z',
  event_count: 42,
  users_affected: 3,
  drops_new_events: false,
  dropped_event_count: 0,
  last_dropped_at: null,
  environments: ['prod'],
  sparkline: [1, 2, 3],
};

const SHOP: Project = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  platform: null,
  created_at: '2026-01-01T00:00:00Z',
};
const BILLING: Project = { ...SHOP, id: 2, slug: 'billing', name: 'Billing' };

const SHOP_2: Release = {
  id: 7,
  version: 'shop@2.0.0',
  created_at: '2026-06-20T00:00:00Z',
  bundle_count: 1,
  artifact_count: 4,
  issue_count: 3,
  first_seen_by_environment: {},
  first_seen_not_retained: false,
};

function page(issues: Issue[], next: string | null = null): IssuePage {
  return { issues, next_cursor: next };
}

let projectsAnswered: Promise<void>;
let feedback: { success: Mock; undoable: Mock; error: Mock; dismiss: Mock };

async function renderIssues(
  queryParams: Params = {},
  filters = fakeGlobalFilters(),
  projects: Project[] = [SHOP],
) {
  const projectsCall = held();
  projectsCall.release();
  projectsAnswered = projectsCall.answered;
  server.use(
    http.get(`${BASE}/projects`, () => projectsCall.answer(() => HttpResponse.json(projects))),
  );
  feedback = { success: vi.fn(), undoable: vi.fn(() => 3), error: vi.fn(), dismiss: vi.fn() };
  return render(IssuesPage, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      provideGlobalFilters(filters),
      { provide: Feedback, useValue: feedback },
    ],
    ...startAt(queryParams, [
      { path: '', children: [] },
      { path: 'issues/:id', children: [] },
    ]),
  });
}

const SECOND: Issue = { ...ISSUE, id: 2, title: 'RangeError: too deep' };

async function renderTwoIssues(queryParams: Params = {}) {
  server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([ISSUE, SECOND]))));
  await renderIssues(queryParams);
  await screen.findByText('RangeError: too deep');
  return userEvent.setup();
}

function issueLink(title: string): HTMLElement {
  return screen.getByRole('link', { name: title });
}

const isListStatus = (region: HTMLElement) => region.id !== 'issues-triage-announcement';

function listStatus(): HTMLElement {
  return screen.getAllByRole('status').find(isListStatus)!;
}

function triageStatus(): HTMLElement {
  return screen.getAllByRole('status').find((region) => !isListStatus(region))!;
}

function shortcutRows(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll('dt')].map((term) => {
    const keys = [...term.nextElementSibling!.querySelectorAll('kbd')].map((k) => k.textContent);
    return `${term.textContent!.trim()}: ${keys.join(' or ')}`;
  });
}

function recordPages(pages: Record<string, IssuePage>) {
  return (cursor: string | null) => HttpResponse.json(pages[cursor ?? 'first']);
}

function currentUrl(): string {
  return TestBed.inject(Router).url;
}

function recordRequests(body: IssuePage = page([ISSUE])): URLSearchParams[] {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get(`${BASE}/issues`, ({ request }) => {
      seen.push(new URL(request.url).searchParams);
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

beforeEach(() => {
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP])),
    http.get(`${BASE}/releases`, () => HttpResponse.json([])),
  );
});

describe('IssuesPage', () => {
  it('lists issues loaded on init', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([ISSUE]))));
    await renderIssues();

    expect(await screen.findByText('TypeError: cannot read x')).toBeInTheDocument();
    expect(screen.getByText('cart.service.ts')).toBeInTheDocument();
  });

  function emptyListButProjectHasIssues(probe = held()): URLSearchParams[] {
    const probes: URLSearchParams[] = [];
    probe.release();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.has('sort')) return HttpResponse.json(page([]));
        probes.push(params);
        return probe.answer(() => HttpResponse.json(page([ISSUE])));
      }),
    );
    return probes;
  }

  it('names the status and range when filters empty the list, without the DSN hint', async () => {
    const probe = held();
    emptyListButProjectHasIssues(probe);
    await renderIssues();

    expect(
      await screen.findByRole('heading', { name: 'No unresolved issues in the last 14 days.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Try another status or environment, or a longer time range.'),
    ).toBeInTheDocument();
    await probe.answered;
    expect(screen.queryByText(/Check the DSN/)).not.toBeInTheDocument();
  });

  it('leaves out the status on All and the range on All time', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({ status: '' }, fakeGlobalFilters({ range: 'all' }));

    expect(await screen.findByRole('heading', { name: 'No issues.' })).toBeInTheDocument();
  });

  it('says “in the last hour” for the one-hour range', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({ status: 'resolved' }, fakeGlobalFilters({ range: '1h' }));

    expect(
      await screen.findByRole('heading', { name: 'No resolved issues in the last hour.' }),
    ).toBeInTheDocument();
  });

  it('keeps the environments and time range in the title of an emptied search', async () => {
    emptyListButProjectHasIssues();
    await renderIssues(
      { query: 'boom', status: 'resolved' },
      fakeGlobalFilters({ environments: ['prod'], range: '24h' }),
    );

    expect(
      await screen.findByRole('heading', {
        name: 'No resolved issues match “boom” in prod in the last 24 hours.',
      }),
    ).toBeInTheDocument();
  });

  it.each([
    [{}, 'No muted issues.'],
    [{ query: 'boom' }, 'No muted issues match “boom”.'],
  ])('leaves the time range out of an empty Muted title (%j)', async (params, title) => {
    emptyListButProjectHasIssues();
    await renderIssues({ ...params, status: 'muted' });

    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('names the environments that emptied the list', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({}, fakeGlobalFilters({ environments: ['prod', 'staging'] }));

    expect(
      await screen.findByRole('heading', {
        name: 'No unresolved issues in prod, staging in the last 14 days.',
      }),
    ).toBeInTheDocument();
  });

  it('shows no empty-state copy until it knows whether the project has any issues', async () => {
    const probe = held();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) =>
        new URL(request.url).searchParams.has('sort')
          ? HttpResponse.json(page([]))
          : probe.answer(() => HttpResponse.json(page([]))),
      ),
    );
    await renderIssues();

    await probe.requested;
    expect(screen.queryByRole('heading', { name: /No unresolved issues/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No issues yet.' })).not.toBeInTheDocument();
    probe.release();

    expect(await screen.findByRole('heading', { name: 'No issues yet.' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /No unresolved issues/ })).not.toBeInTheDocument();
  });

  it('falls back to the filter copy when the project check fails', async () => {
    server.use(
      http.get(`${BASE}/issues`, ({ request }) =>
        new URL(request.url).searchParams.has('sort')
          ? HttpResponse.json(page([]))
          : new HttpResponse(null, { status: 500 }),
      ),
    );
    await renderIssues();

    expect(
      await screen.findByRole('heading', { name: 'No unresolved issues in the last 14 days.' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Check the DSN/)).not.toBeInTheDocument();
  });

  it('names the search that emptied the list and clears it', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({ query: 'boom' });
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', {
        name: 'No unresolved issues match “boom” in the last 14 days.',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/longer time range/)).not.toBeInTheDocument();
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([ISSUE]))));
    await user.click(screen.getByRole('button', { name: 'Clear search' }));

    expect(await screen.findByText('TypeError: cannot read x')).toBeInTheDocument();
    expect(currentUrl()).not.toContain('query=');
    expect(screen.getByRole('searchbox', { name: 'Search issues' })).toHaveValue('');
  });

  it('widens an emptied search to every status', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({ query: 'boom', status: 'resolved' });
    const user = userEvent.setup();
    await screen.findByRole('heading', {
      name: 'No resolved issues match “boom” in the last 14 days.',
    });
    const seen = recordRequests();

    await user.click(screen.getByRole('button', { name: 'Search all statuses' }));

    expect(await screen.findByText('TypeError: cannot read x')).toBeInTheDocument();
    expect(seen.at(-1)?.has('status')).toBe(false);
    expect(seen.at(-1)?.get('query')).toBe('boom');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers no wider status when the emptied search already covers all of them', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({ query: 'boom', status: '' });

    expect(
      await screen.findByRole('heading', { name: 'No issues match “boom” in the last 14 days.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search all statuses' })).not.toBeInTheDocument();
  });

  it('keeps the DSN hint for projects that have no issues at all', async () => {
    const probes = emptyListButProjectHasIssues();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (!params.has('sort')) probes.push(params);
        return HttpResponse.json(page([]));
      }),
    );
    await renderIssues(
      { query: 'boom', status: 'resolved' },
      fakeGlobalFilters({ project: [3], environments: ['prod'], from: '2026-07-01T00:00:00Z' }),
    );

    expect(await screen.findByRole('heading', { name: 'No issues yet.' })).toBeInTheDocument();
    expect(screen.getByText(/Check the DSN under Settings → Projects/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search all statuses' })).not.toBeInTheDocument();
    expect(probes.map((params) => params.toString())).toEqual(['project=3']);
  });

  it('does not ask whether the project has issues while the list has rows', async () => {
    const seen = recordRequests(page([ISSUE]));
    const network = watchNetwork();
    await renderIssues();

    await screen.findByText('TypeError: cannot read x');
    await network.idle();
    expect(seen.every((params) => params.has('sort'))).toBe(true);
  });

  it.each<[Issue[], string | null, string]>([
    [[ISSUE], null, '1 issue'],
    [[ISSUE, SECOND], null, '2 issues'],
    [[ISSUE, SECOND], 'next', '2+ issues'],
  ])('counts the loaded issues (%#)', async (issues, next, label) => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page(issues, next))));
    await renderIssues();

    await waitFor(() =>
      expect(listStatus()).toHaveTextContent(new RegExp(`^${label.replace('+', '\\+')}$`)),
    );
  });

  it('announces the empty-state title in place of the count', async () => {
    emptyListButProjectHasIssues();
    await renderIssues({ query: 'boom' });

    await screen.findByRole('heading', {
      name: 'No unresolved issues match “boom” in the last 14 days.',
    });
    expect(listStatus()).toHaveTextContent(
      /^No unresolved issues match “boom” in the last 14 days\.$/,
    );
  });

  it('announces a project that has no issues yet', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([]))));
    await renderIssues();

    await screen.findByRole('heading', { name: 'No issues yet.' });
    expect(listStatus()).toHaveTextContent(/^No issues yet\.$/);
  });

  it('announces nothing while the list is still loading', async () => {
    const list = held();
    server.use(http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([])))));
    await renderIssues();

    await list.requested;
    expect(listStatus()).toHaveTextContent(/^$/);
    list.release();
  });

  it('reloads with a status filter when a status tab is clicked', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('status'));
        return HttpResponse.json(page([ISSUE]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    await waitFor(() => expect(seen).toContain('resolved'));
  });

  it.each([
    ['resolved', 0],
    ['', 1],
  ])(
    'badges a resolved issue only where the status tab does not say it (tab %j)',
    async (status, badges) => {
      server.use(
        http.get(`${BASE}/issues`, () =>
          HttpResponse.json(page([{ ...ISSUE, status: 'resolved' }])),
        ),
      );
      await renderIssues({ status });

      const table = within(await screen.findByRole('table'));
      await table.findByText('TypeError: cannot read x');
      expect(table.queryAllByText('resolved')).toHaveLength(badges);
    },
  );

  it('offers muted issues behind their own status filter, whatever the time range', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('status'));
        return HttpResponse.json(
          page([
            { ...ISSUE, status: 'muted' },
            { ...ISSUE, id: 2, title: 'Noise', status: 'muted', drops_new_events: true },
          ]),
        );
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.click(screen.getByRole('button', { name: 'Muted' }));

    await waitFor(() => expect(seen).toContain('muted'));
    expect(seen[0]).toBe('unresolved');
    const table = within(screen.getByRole('table'));
    expect(await table.findByText('muted, dropping')).toBeInTheDocument();
    expect(table.queryByText('muted')).not.toBeInTheDocument();
    expect(screen.getByText('Every muted issue, whatever the time range.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await within(screen.getByRole('table')).findByText('muted')).toBeInTheDocument();
  });

  it('gives last and first seen their full time on hover', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([ISSUE]))));
    await renderIssues();

    const table = within(await screen.findByRole('table'));
    expect(await table.findByText(/^first /)).toHaveAttribute(
      'title',
      formatDate(ISSUE.first_seen, 'MMM d, y, HH:mm:ss', 'en-US'),
    );
    expect(
      table.getByText(/ ago$|^just now$/, { selector: 'div.text-foreground' }),
    ).toHaveAttribute('title', formatDate(ISSUE.last_seen, 'MMM d, y, HH:mm:ss', 'en-US'));
  });

  it('appends the next page when Load more is clicked', async () => {
    const next: Issue = { ...ISSUE, id: 2, title: 'RangeError: out of bounds' };
    let call = 0;
    server.use(
      http.get(`${BASE}/issues`, () => {
        call += 1;
        return HttpResponse.json(call === 1 ? page([ISSUE], 'cursor-2') : page([next]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.click(screen.getByRole('button', { name: /load more/i }));

    expect(await screen.findByText('RangeError: out of bounds')).toBeInTheDocument();
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();
  });

  it('debounces the search box into a query param', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('query'));
        return HttpResponse.json(page([ISSUE]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.type(screen.getByPlaceholderText(/search title/i), 'boom');

    await waitFor(() => expect(seen).toContain('boom'));
    expect(seen.filter((q) => q && q !== 'boom' && 'boom'.startsWith(q))).toHaveLength(0);
  });

  it('starts again from page one when a filter changes after Load more', async () => {
    const seen = recordRequests(page([ISSUE], 'cursor-2'));
    await renderIssues();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /load more/i }));
    await waitFor(() => expect(seen.at(-1)?.get('cursor')).toBe('cursor-2'));

    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    await waitFor(() => expect(seen.at(-1)?.get('status')).toBe('resolved'));
    expect(seen.at(-1)?.get('cursor')).toBeNull();
  });

  it('returns to unresolved and then to every status through the status tabs', async () => {
    const seen = recordRequests();
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');
    await user.click(screen.getByRole('button', { name: 'Resolved' }));
    await waitFor(() => expect(seen.at(-1)?.get('status')).toBe('resolved'));

    await user.click(screen.getByRole('button', { name: 'Unresolved' }));
    await waitFor(() => expect(seen.at(-1)?.get('status')).toBe('unresolved'));

    await user.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(seen.at(-1)?.has('status')).toBe(false));
  });

  it('marks the selected status tab as pressed', async () => {
    recordRequests();
    await renderIssues();
    const user = userEvent.setup();

    expect(screen.getByRole('button', { name: 'Unresolved' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    expect(await screen.findByRole('button', { name: 'Resolved', pressed: true })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Unresolved' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('says the issues are loading until the first page answers', async () => {
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([ISSUE])))),
    );
    await renderIssues();

    await list.requested;
    expect(await screen.findByText('Loading issues…')).toBeInTheDocument();
    list.release();

    await list.answered;
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();
    expect(screen.queryByText('Loading issues…')).not.toBeInTheDocument();
  });

  it('reports a failed list instead of saying there are no issues, and loads it on Try again', async () => {
    let failures = 1;
    server.use(
      http.get(`${BASE}/issues`, () =>
        failures-- > 0 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(page([ISSUE])),
      ),
    );
    await renderIssues();
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Couldn’t load issues.' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /No .*issues/ })).not.toBeInTheDocument();
    expect(listStatus()).toHaveTextContent(/^Couldn’t load issues\.$/);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('TypeError: cannot read x')).toBeInTheDocument();
    expect(listStatus()).toHaveTextContent(/^1 issue$/);
    expect(
      screen.queryByRole('heading', { name: 'Couldn’t load issues.' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the shown issues when the next page fails, and loads it on Try again', async () => {
    let failures = 1;
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        if (!new URL(request.url).searchParams.has('cursor'))
          return HttpResponse.json(page([ISSUE], 'cursor-2'));
        return failures-- > 0
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(page([SECOND]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /load more/i }));

    expect(await screen.findByText('Couldn’t load more issues.')).toBeInTheDocument();
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('RangeError: too deep')).toBeInTheDocument();
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();
  });

  it('groups the thousands of event and user counts', async () => {
    recordRequests(page([{ ...ISSUE, event_count: 3900, users_affected: 1625 }]));
    await renderIssues();

    const table = await screen.findByRole('table');
    expect(await within(table).findByText('3,900')).toBeInTheDocument();
    expect(within(table).getByText('1,625')).toBeInTheDocument();
  });

  it('names each column with the window its figure covers', async () => {
    recordRequests();
    await renderIssues();

    const headers = within(await screen.findByRole('table')).getAllByRole('columnheader');
    expect(headers[0]).toHaveAccessibleName('Select all loaded issues');
    expect(headers.slice(1).map((header) => header.textContent!.trim())).toEqual([
      'Issue',
      'Total events',
      'Total users',
      'Environments',
      'Last seen',
      'Last 14 days',
    ]);
  });

  it('says users were not reported for an issue whose events carried none', async () => {
    recordRequests(page([{ ...ISSUE, users_affected: 0 }]));
    await renderIssues();

    const table = await screen.findByRole('table');
    expect(await within(table).findByText('not reported')).toBeInTheDocument();
  });

  it('counts the users of an issue that has one', async () => {
    recordRequests(page([{ ...ISSUE, users_affected: 1 }]));
    await renderIssues();

    const table = await screen.findByRole('table');
    expect(await within(table).findByText('1')).toBeInTheDocument();
    expect(within(table).queryByText('not reported')).not.toBeInTheDocument();
  });

  it('names each issue’s project beside its culprit when the list spans projects', async () => {
    recordRequests(page([ISSUE, { ...SECOND, project_id: 2, culprit: null }]));
    await renderIssues({}, fakeGlobalFilters(), [SHOP, BILLING]);
    await screen.findByText('RangeError: too deep');

    const [shopRow, billingRow] = within(await screen.findByRole('table'))
      .getAllByRole('row')
      .slice(1);
    expect(await within(shopRow).findByText('Shop')).toBeInTheDocument();
    expect(within(shopRow).getByText('cart.service.ts')).toBeInTheDocument();
    expect(within(shopRow).getByText('·')).toBeInTheDocument();
    expect(within(billingRow).getByText('Billing')).toBeInTheDocument();
    expect(within(billingRow).queryByText('·')).not.toBeInTheDocument();
  });

  it('names the project when the filter picks several', async () => {
    recordRequests();
    await renderIssues({}, fakeGlobalFilters({ project: [1, 2] }), [SHOP, BILLING]);

    expect(await within(await screen.findByRole('table')).findByText('Shop')).toBeInTheDocument();
  });

  it('leaves the project out when the filter picks exactly one', async () => {
    recordRequests();
    await renderIssues({}, fakeGlobalFilters({ project: [1] }), [SHOP, BILLING]);

    const table = await screen.findByRole('table');
    await within(table).findByText('cart.service.ts');
    await projectsAnswered;
    expect(within(table).queryByText('Shop')).not.toBeInTheDocument();
  });

  it('leaves the project out when the installation has only one', async () => {
    recordRequests();
    await renderIssues({}, fakeGlobalFilters(), [SHOP]);

    const table = await screen.findByRole('table');
    await within(table).findByText('cart.service.ts');
    await projectsAnswered;
    expect(within(table).queryByText('Shop')).not.toBeInTheDocument();
  });

  it('reloads sorted by event count when the sort changes', async () => {
    const seen = recordRequests();
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.selectOptions(screen.getByLabelText('Sort Issues'), 'Sort: event count');

    await waitFor(() => expect(seen.at(-1)?.get('sort')).toBe('count'));
  });

  it('reloads newest issues first when sorted by first seen', async () => {
    const seen = recordRequests();
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.selectOptions(screen.getByLabelText('Sort Issues'), 'Sort: first seen');

    await waitFor(() => expect(seen.at(-1)?.get('sort')).toBe('first_seen'));
  });

  describe('a time window', () => {
    const WINDOW = '2026-07-01T10:00:00.000Z..2026-07-01T10:30:00.000Z';

    it('asks for Issues with an Event inside it and shows as a chip that clears it', async () => {
      const requests = recordRequests();
      await renderIssues(
        { window: WINDOW, status: '' },
        fakeGlobalFilters({ from: '2026-06-20T00:00:00Z' }),
      );
      await screen.findByText(ISSUE.title);

      expect(requests[0].get('event_from')).toBe('2026-07-01T10:00:00.000Z');
      expect(requests[0].get('event_to')).toBe('2026-07-01T10:30:00.000Z');
      expect(requests[0].has('from')).toBe(false);
      const chip = screen.getByRole('button', { name: 'Clear the selected time window' });
      expect(chip).toHaveTextContent('Jul 1, 15:30:00 – 16:00:00');

      await userEvent.setup().click(chip);

      await waitFor(() => expect(requests.at(-1)!.get('from')).toBe('2026-06-20T00:00:00Z'));
      expect(requests.at(-1)!.has('event_from')).toBe(false);
      expect(
        screen.queryByRole('button', { name: 'Clear the selected time window' }),
      ).not.toBeInTheDocument();
    });

    it('tells an open end apart from a time range', async () => {
      const requests = recordRequests();
      await renderIssues({ window: '2026-07-01T10:00:00.000Z..' });
      await screen.findByText(ISSUE.title);

      expect(requests[0].get('event_from')).toBe('2026-07-01T10:00:00.000Z');
      expect(requests[0].has('event_to')).toBe(false);
      expect(requests[0].has('from')).toBe(false);
    });

    it('names the window that emptied the list, on Muted too', async () => {
      server.use(
        http.get(`${BASE}/issues`, ({ request }) =>
          HttpResponse.json(
            page(new URL(request.url).searchParams.has('event_from') ? [] : [ISSUE]),
          ),
        ),
      );
      await renderIssues({ window: WINDOW, status: 'muted' });

      expect(
        await screen.findByRole('heading', {
          name: 'No muted issues in the selected time window.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/whatever the time range/)).not.toBeInTheDocument();
    });

    it('still says Muted ignores the time range when no window is set', async () => {
      recordRequests();
      await renderIssues({ status: 'muted' });

      expect(await screen.findByText(/whatever the time range/)).toBeInTheDocument();
    });
  });

  describe('new issues', () => {
    const NOW = new Date('2026-07-01T12:00:00Z');
    const firstSeenAgo = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    it('marks an issue first seen less than an hour ago as new, and no older one', async () => {
      server.use(
        http.get(`${BASE}/issues`, () =>
          HttpResponse.json(
            page([
              { ...ISSUE, id: 1, title: 'Fresh', first_seen: firstSeenAgo(3_599_999) },
              { ...ISSUE, id: 2, title: 'Hour old', first_seen: firstSeenAgo(3_600_000) },
              { ...ISSUE, id: 3, title: 'Old', first_seen: firstSeenAgo(86_400_000) },
            ]),
          ),
        ),
      );
      await renderIssues();

      const fresh = (await screen.findByText('Fresh')).closest('tr')!;
      const badge = within(fresh).getByText('new');
      expect(badge).toHaveAccessibleDescription('First seen less than an hour ago');
      expect(within(issueLink('Hour old').closest('tr')!).queryByText('new')).toBeNull();
      expect(within(issueLink('Old').closest('tr')!).queryByText('new')).toBeNull();
    });
  });

  it('ignores a sort the page does not offer', async () => {
    const seen = recordRequests();
    await renderIssues({ sort: 'p95', status: 'bogus' });

    await screen.findByText('TypeError: cannot read x');
    expect(seen.at(-1)?.get('sort')).toBe('last_seen');
    expect(seen.at(-1)?.get('status')).toBe('unresolved');
  });

  it('opens on the search named in the URL', async () => {
    const seen = recordRequests();
    await renderIssues({ query: 'boom' });

    await screen.findByText('TypeError: cannot read x');
    expect(screen.getByPlaceholderText(/search title/i)).toHaveValue('boom');
    expect(seen.at(-1)?.get('query')).toBe('boom');
  });

  it('follows a search that arrives through the URL', async () => {
    const seen = recordRequests();
    await renderIssues({ query: 'boom' });
    await screen.findByText('TypeError: cannot read x');

    await TestBed.inject(Router).navigateByUrl('/');

    await waitFor(() => expect(screen.getByPlaceholderText(/search title/i)).toHaveValue(''));
    await waitFor(() => expect(seen.at(-1)?.get('query')).toBeNull());
  });

  it('keeps the current rows visible while a reload is in flight', async () => {
    const second = deferred();
    let call = 0;
    server.use(
      http.get(`${BASE}/issues`, async () => {
        call += 1;
        if (call >= 2) {
          await second.promise;
          return HttpResponse.json(page([{ ...ISSUE, id: 9, title: 'Fresh page' }]));
        }
        return HttpResponse.json(page([ISSUE]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    await waitFor(() => expect(call).toBe(2));
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();

    second.resolve();
    expect(await screen.findByText('Fresh page')).toBeInTheDocument();
  });
});

describe('IssuesPage keyboard triage', () => {
  it('links each title to its issue, keeping the page filters', async () => {
    await renderTwoIssues({ status: 'resolved' });

    expect(issueLink('TypeError: cannot read x')).toHaveAttribute(
      'href',
      '/issues/1?status=resolved',
    );
  });

  it('steps down and up the rows with j and k, stopping at the ends', async () => {
    const user = await renderTwoIssues();

    await user.keyboard('j');
    expect(issueLink('TypeError: cannot read x')).toHaveFocus();
    await user.keyboard('j');
    expect(issueLink('RangeError: too deep')).toHaveFocus();
    await user.keyboard('j');
    expect(issueLink('RangeError: too deep')).toHaveFocus();
    await user.keyboard('k');
    expect(issueLink('TypeError: cannot read x')).toHaveFocus();
    await user.keyboard('k');
    expect(issueLink('TypeError: cannot read x')).toHaveFocus();
  });

  it('starts from the last row when k is pressed first', async () => {
    const user = await renderTwoIssues();

    await user.keyboard('k');

    expect(issueLink('RangeError: too deep')).toHaveFocus();
  });

  it('moves with the arrow keys once a row has focus', async () => {
    const user = await renderTwoIssues();

    await user.keyboard('{ArrowDown}');
    expect(document.body).toHaveFocus();

    await user.keyboard('j{ArrowDown}');
    expect(issueLink('RangeError: too deep')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(issueLink('TypeError: cannot read x')).toHaveFocus();
  });

  it('opens the focused issue with Enter', async () => {
    const user = await renderTwoIssues({ status: 'resolved' });

    await user.keyboard('jj{Enter}');

    await waitFor(() => expect(currentUrl()).toBe('/issues/2?status=resolved'));
  });

  it('opens an issue from a click anywhere on its row', async () => {
    const user = await renderTwoIssues({ status: 'resolved' });

    const [firstCount] = within(screen.getByRole('table')).getAllByText('42', { selector: 'td' });
    await user.click(firstCount);

    await waitFor(() => expect(currentUrl()).toBe('/issues/1?status=resolved'));
  });

  it('stays on the list when a click ends a text selection in a row', async () => {
    await renderTwoIssues();
    const before = currentUrl();
    const [culprit] = screen.getAllByText('cart.service.ts');
    const range = document.createRange();
    range.selectNodeContents(culprit);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    expect(window.getSelection()?.toString()).toBe('cart.service.ts');

    fireEvent.click(culprit);
    await new Promise((resolve) => setTimeout(resolve));

    expect(currentUrl()).toBe(before);
    window.getSelection()?.removeAllRanges();
  });

  it('focuses the search with / and lets j and k be typed there', async () => {
    const user = await renderTwoIssues();
    const search = screen.getByRole('searchbox', { name: 'Search issues' });

    await user.keyboard('/');
    expect(search).toHaveFocus();
    expect(search).toHaveValue('');

    await user.keyboard('jk');
    expect(search).toHaveValue('jk');
    expect(search).toHaveFocus();
  });

  it('leaves shortcuts held with a modifier to the browser', async () => {
    const user = await renderTwoIssues();

    await user.keyboard('{Control>}j{/Control}{Meta>}/{/Meta}{Alt>}k{/Alt}');

    expect(document.body).toHaveFocus();
  });

  it('ignores a key another handler already claimed', async () => {
    const user = await renderTwoIssues();
    const claim = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener('keydown', claim, { capture: true });

    await user.keyboard('j');

    document.removeEventListener('keydown', claim, { capture: true });
    expect(document.body).toHaveFocus();
  });

  it('leaves a modified click on a title to the browser', async () => {
    const user = await renderTwoIssues();
    const before = currentUrl();

    await user.keyboard('{Control>}');
    await user.click(issueLink('TypeError: cannot read x'));
    await user.keyboard('{/Control}');
    await new Promise((resolve) => setTimeout(resolve));

    expect(currentUrl()).toBe(before);
  });

  it('leaves j and k to the sort select while it has focus', async () => {
    const user = await renderTwoIssues();
    const sort = screen.getByLabelText('Sort Issues');
    sort.focus();

    await user.keyboard('j');

    expect(sort).toHaveFocus();
  });

  it('does nothing on j when the list is empty', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([]))));
    await renderIssues();
    await screen.findByRole('heading', { name: /No issues yet|No unresolved issues/ });
    const user = userEvent.setup();

    await user.keyboard('jk');

    expect(document.body).toHaveFocus();
  });

  it('moves from the search box to the first issue with the down arrow', async () => {
    const user = await renderTwoIssues();
    await user.click(screen.getByRole('searchbox', { name: 'Search issues' }));

    await user.keyboard('{ArrowDown}');

    expect(issueLink('TypeError: cannot read x')).toHaveFocus();
  });

  it('lists the shortcuts in a dialog on ?, and takes no row keys while it is open', async () => {
    const user = await renderTwoIssues();

    await user.keyboard('?');

    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByRole('heading', { name: 'Issues list' })).toBeInTheDocument();
    expect(shortcutRows(dialog)).toEqual([
      'Next issue: j or ↓',
      'Previous issue: k or ↑',
      'Open the issue: Enter',
      'Search: /',
      'From search to the first issue: ↓',
      'Select or deselect the issue: x',
      'Extend the selection down: ⇧ J',
      'Extend the selection up: ⇧ K',
      'Clear the selection: Esc',
      'Resolve or unresolve: r or e',
      'Mute or unmute: m',
      'Undo the last status change: z',
      'Unresolved: 1',
      'Resolved: 2',
      'Muted: 3',
      'All: 4',
      'Show these shortcuts: ?',
    ]);
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Issues list', 'Triage', 'Status tabs', 'Help']);
    await user.keyboard('j');
    expect(
      screen.getByRole('link', { name: 'TypeError: cannot read x', hidden: true }),
    ).not.toHaveFocus();
  });

  it('takes row keys again once the shortcuts dialog closes', async () => {
    const user = await renderTwoIssues();
    await user.keyboard('?');
    await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.keyboard('j');
    expect(issueLink('TypeError: cannot read x')).toHaveFocus();
  });

  it('opens the shortcuts dialog from its button', async () => {
    const user = await renderTwoIssues();

    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));

    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('gives an issue opened from the list its place in the listed order', async () => {
    await renderTwoIssues({ status: 'resolved' });

    await waitFor(() =>
      expect(TestBed.inject(IssueTrail).positionOf(2)).toEqual({
        index: 1,
        total: 2,
        hasMore: false,
        previous: 1,
        next: null,
        listLabel: 'Resolved',
        widenedFrom: null,
      }),
    );
  });

  it('says the listed order goes on when more issues can be loaded', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([ISSUE], 'next'))));
    await renderIssues();
    await screen.findByText('TypeError: cannot read x');

    await waitFor(() => expect(TestBed.inject(IssueTrail).positionOf(1)?.hasMore).toBe(true));
  });

  async function renderReturningTo(id: number, issues: Issue[], listedBefore?: number[]) {
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page(issues)))),
    );
    await renderIssues();
    await list.requested;
    const trail = TestBed.inject(IssueTrail);
    if (listedBefore) trail.record(listedBefore, null);
    trail.leftFrom(id);
    expect(trail.returnCandidates()).toContain(id);
    list.release();
    await list.answered;
    return trail;
  }

  it('focuses the issue the reader comes back from', async () => {
    const trail = await renderReturningTo(2, [ISSUE, SECOND]);

    await waitFor(() => expect(issueLink('RangeError: too deep')).toHaveFocus());
    expect(trail.positionOf(2)).toMatchObject({ index: 1, total: 2 });
  });

  it('focuses the issue that took the place of one that left the list', async () => {
    const trail = await renderReturningTo(1, [SECOND], [1, 2]);

    await waitFor(() => expect(issueLink('RangeError: too deep')).toHaveFocus());
    expect(trail.positionOf(2)).toMatchObject({ index: 0, total: 1 });
  });

  it('starts the returning candidates at the issue the reader left', async () => {
    await renderReturningTo(2, [ISSUE, SECOND], [1, 2]);

    await waitFor(() => expect(issueLink('RangeError: too deep')).toHaveFocus());
  });

  it('keeps the returning issue until the list has rows to focus', async () => {
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([ISSUE, SECOND])))),
    );
    await render(IssuesPage, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        provideGlobalFilters(fakeGlobalFilters()),
        {
          provide: IssueTrail,
          useFactory: () => {
            const trail = new IssueTrail();
            trail.leftFrom(2);
            return trail;
          },
        },
      ],
      ...startAt({}, [{ path: '', children: [] }]),
    });
    await list.requested;
    list.release();

    await list.answered;
    await waitFor(() => expect(issueLink('RangeError: too deep')).toHaveFocus());
  });

  it('loads more pages until it reaches the issue the reader comes back from', async () => {
    const THIRD: Issue = { ...ISSUE, id: 3, title: 'SyntaxError: deep in page two' };
    const requests = recordPages({ first: page([ISSUE, SECOND], 'two'), two: page([THIRD]) });
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        return cursor ? requests(cursor) : list.answer(() => requests(null));
      }),
    );
    await renderIssues();
    await list.requested;
    const trail = TestBed.inject(IssueTrail);
    trail.record([1, 2, 3], null);
    trail.leftFrom(3);
    list.release();

    await waitFor(() => expect(issueLink('SyntaxError: deep in page two')).toHaveFocus());
    expect(trail.positionOf(3)).toMatchObject({ index: 2, total: 3 });
  });

  it('stops waiting for an issue that was the last on the list and left it', async () => {
    const trail = await renderReturningTo(2, [ISSUE], [1, 2]);

    await waitFor(() => expect(trail.positionOf(1)).toMatchObject({ index: 0, total: 1 }));
    expect(trail.returnCandidates()).toEqual([]);
  });

  it('stops loading towards a returning issue the list no longer reaches', async () => {
    const requests = recordPages({ first: page([ISSUE], 'two'), two: page([SECOND], 'three') });
    const cursors: (string | null)[] = [];
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        cursors.push(cursor);
        return cursor ? requests(cursor) : list.answer(() => requests(null));
      }),
    );
    await renderIssues();
    await list.requested;
    const trail = TestBed.inject(IssueTrail);
    trail.record([1, 2], null);
    trail.leftFrom(42);
    list.release();

    await screen.findByText('RangeError: too deep');
    await waitFor(() => expect(trail.returnCandidates()).toEqual([]));
    expect(cursors).toEqual([null, 'two']);
  });

  it('loads as many pages as it takes to reach the returning issue', async () => {
    const issue = (id: number): Issue => ({ ...ISSUE, id, title: `Error ${id}` });
    const pages = recordPages({
      first: page([issue(1), issue(2)], 'p2'),
      p2: page([issue(3)], 'p3'),
      p3: page([issue(4), issue(5)]),
    });
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        return cursor ? pages(cursor) : list.answer(() => pages(null));
      }),
    );
    await renderIssues();
    await list.requested;
    const trail = TestBed.inject(IssueTrail);
    trail.record([1, 2, 3, 4, 5], null);
    trail.leftFrom(4);
    list.release();

    await waitFor(() => expect(issueLink('Error 4')).toHaveFocus());
    expect(trail.positionOf(4)).toMatchObject({ index: 3, total: 5 });
  });

  it('records the list when the returning issue comes from another list', async () => {
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, () => list.answer(() => HttpResponse.json(page([ISSUE], 'two')))),
    );
    await renderIssues();
    await list.requested;
    const trail = TestBed.inject(IssueTrail);
    trail.leftFrom(42);
    list.release();

    await list.answered;
    await waitFor(() => expect(trail.positionOf(1)).toMatchObject({ index: 0, hasMore: true }));
    expect(trail.returnCandidates()).toEqual([]);
  });

  it('focuses the returning issue once a failed list loads on Try again', async () => {
    let failures = 1;
    const list = held();
    server.use(
      http.get(`${BASE}/issues`, () =>
        failures-- > 0
          ? list.answer(() => new HttpResponse(null, { status: 500 }))
          : HttpResponse.json(page([ISSUE, SECOND])),
      ),
    );
    await renderIssues();
    await list.requested;
    TestBed.inject(IssueTrail).leftFrom(2);
    list.release();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(issueLink('RangeError: too deep')).toHaveFocus());
  });

  it('gives the issue page the request for the list’s next page', async () => {
    const seen: URLSearchParams[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        seen.push(params);
        return HttpResponse.json(params.get('cursor') ? page([SECOND]) : page([ISSUE], 'c2'));
      }),
    );
    await renderIssues({ status: 'resolved' });
    await screen.findByText('TypeError: cannot read x');
    const trail = TestBed.inject(IssueTrail);
    await waitFor(() => expect(trail.positionOf(1)?.hasMore).toBe(true));

    await trail.extend();

    const last = seen.at(-1)!;
    expect([last.get('cursor'), last.get('status')]).toEqual(['c2', 'resolved']);
    expect(trail.positionOf(2)).toMatchObject({ index: 1, total: 2, hasMore: false });
  });

  it('tells the keyboard shortcuts button’s key in its tooltip', async () => {
    await renderTwoIssues();

    expect(screen.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveAccessibleDescription(
      'Keyboard shortcuts (?)',
    );
  });

  it('focuses the returning issue only once', async () => {
    const trail = await renderReturningTo(2, [ISSUE, SECOND]);
    await waitFor(() => expect(issueLink('RangeError: too deep')).toHaveFocus());

    expect(trail.returnCandidates()).toEqual([]);
  });
});

describe('IssuesPage for screen readers', () => {
  it('names the page and the status filter', async () => {
    await renderTwoIssues();

    expect(screen.getByRole('heading', { level: 1, name: 'Issues' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument();
  });

  it('reads each sparkline as the issue’s events over the last 14 days', async () => {
    server.use(
      http.get(`${BASE}/issues`, () =>
        HttpResponse.json(
          page([
            { ...ISSUE, sparkline: [1, 2, 3] },
            { ...SECOND, sparkline: [0, 1, 0] },
          ]),
        ),
      ),
    );
    await renderIssues();
    await screen.findByText('RangeError: too deep');

    expect(screen.getByRole('img', { name: '6 events in the last 14 days' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '1 event in the last 14 days' })).toBeInTheDocument();
  });

  it('reads an issue without a sparkline as no events', async () => {
    server.use(
      http.get(`${BASE}/issues`, () =>
        HttpResponse.json(page([{ ...ISSUE, sparkline: undefined }])),
      ),
    );
    await renderIssues();

    expect(
      await screen.findByRole('img', { name: '0 events in the last 14 days' }),
    ).toBeInTheDocument();
  });
});

describe('IssuesPage list triage', () => {
  const THIRD: Issue = { ...ISSUE, id: 3, title: 'SyntaxError: bad token' };

  function serveList(issues: Issue[]): string[] {
    const patched: string[] = [];
    const byId = new Map(issues.map((issue) => [issue.id, issue]));
    server.use(
      http.get(`${BASE}/issues`, () => HttpResponse.json(page(issues))),
      http.patch(`${BASE}/issues/:id`, async ({ params, request }) => {
        const state = (await request.json()) as IssueState;
        patched.push(
          `${String(params['id'])}:${state.status}${state.drops_new_events ? '+drop' : ''}`,
        );
        return HttpResponse.json({ ...byId.get(Number(params['id'])), ...state, env_stats: [] });
      }),
    );
    return patched;
  }

  async function renderThree(queryParams: Params = {}, issues = [ISSUE, SECOND, THIRD]) {
    const patched = serveList(issues);
    await renderIssues(queryParams);
    await screen.findByText(issues[issues.length - 1].title);
    return { patched, user: userEvent.setup() };
  }

  function titles(): string[] {
    return screen.getAllByRole('link').map((link) => link.textContent!.trim());
  }

  function selectedBar(): HTMLElement {
    return screen.getByRole('toolbar', { name: 'Selected issues' });
  }

  it('resolves the focused row with r, takes it off the list and focuses the next row', async () => {
    const { patched, user } = await renderThree();

    await user.keyboard('jjr');

    await waitFor(() => expect(titles()).toEqual([ISSUE.title, THIRD.title]));
    expect(patched).toEqual(['2:resolved']);
    await waitFor(() => expect(issueLink(THIRD.title)).toHaveFocus());
    expect(feedback.undoable).toHaveBeenCalledWith(
      { message: 'Issue resolved.', consequence: 'It reopens if a new event arrives.' },
      expect.any(Function),
    );
  });

  it('focuses the row above when the last row leaves', async () => {
    const { user } = await renderThree();

    await user.keyboard('km');

    await waitFor(() => expect(titles()).toEqual([ISSUE.title, SECOND.title]));
    await waitFor(() => expect(issueLink(SECOND.title)).toHaveFocus());
  });

  it('mutes the focused row with m', async () => {
    const { patched, user } = await renderThree();

    await user.keyboard('jm');

    await waitFor(() => expect(titles()).toEqual([SECOND.title, THIRD.title]));
    expect(patched).toEqual(['1:muted']);
  });

  it('puts a triaged row back in its place with z and focuses it', async () => {
    const { patched, user } = await renderThree();
    await user.keyboard('jjr');
    await waitFor(() => expect(titles()).toHaveLength(2));

    await user.keyboard('z');

    await waitFor(() => expect(titles()).toEqual([ISSUE.title, SECOND.title, THIRD.title]));
    expect(patched).toEqual(['2:resolved', '2:unresolved']);
    await waitFor(() => expect(issueLink(SECOND.title)).toHaveFocus());
    expect(feedback.dismiss).toHaveBeenCalledWith(3);
  });

  it('puts the row back from the toast’s Undo as well', async () => {
    const { user } = await renderThree();
    await user.keyboard('jr');
    await waitFor(() => expect(titles()).toHaveLength(2));

    (feedback.undoable.mock.lastCall![1] as () => void)();

    await waitFor(() => expect(titles()).toEqual([ISSUE.title, SECOND.title, THIRD.title]));
  });

  it('announces each change, a repeated one included, and its Undo', async () => {
    const { user } = await renderThree();
    const region = triageStatus();
    const announced: string[] = [];
    const observer = new MutationObserver(() => announced.push(region.textContent!.trim()));
    observer.observe(region, { characterData: true, childList: true, subtree: true });
    expect(region).toHaveTextContent(/^$/);

    await user.keyboard('jr');
    await waitFor(() => expect(titles()).toHaveLength(2));
    await waitFor(() => expect(issueLink(SECOND.title)).toHaveFocus());
    await user.keyboard('r');
    await waitFor(() => expect(titles()).toHaveLength(1));
    await user.keyboard('z');
    await waitFor(() => expect(titles()).toHaveLength(2));
    observer.disconnect();

    const resolved = 'Issue resolved. It reopens if a new event arrives.';
    expect(announced).toEqual([
      resolved,
      '',
      resolved,
      '',
      'Status change undone. The issue is back as it was.',
    ]);
  });

  it('announces nothing for a change that failed after one that worked', async () => {
    const { user } = await renderThree();
    await user.keyboard('jr');
    await waitFor(() => expect(triageStatus()).toHaveTextContent('Issue resolved.'));
    server.use(http.patch(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 500 })));

    await user.keyboard('jr');

    await waitFor(() => expect(feedback.error).toHaveBeenCalled());
    await TestBed.inject(ApplicationRef).whenStable();
    expect(triageStatus()).toHaveTextContent(/^$/);
  });

  it('keeps an undone row out of a list searched for something else since', async () => {
    const { patched, user } = await renderThree();
    await user.keyboard('jjr');
    await waitFor(() => expect(titles()).toEqual([ISSUE.title, THIRD.title]));
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const query = new URL(request.url).searchParams.get('query');
        return HttpResponse.json(page(query === 'Syntax' ? [THIRD] : [ISSUE, SECOND, THIRD]));
      }),
    );
    await user.type(screen.getByRole('searchbox', { name: 'Search issues' }), 'Syntax');
    await waitFor(() => expect(titles()).toEqual([THIRD.title]));

    const network = watchNetwork();

    (feedback.undoable.mock.lastCall![1] as () => void)();

    await network.idle();
    await TestBed.inject(ApplicationRef).whenStable();
    expect(patched).toEqual(['2:resolved', '2:unresolved']);
    expect(titles()).toEqual([THIRD.title]);
    expect(feedback.success).toHaveBeenCalledWith(
      'Status change undone. The issue is back as it was.',
    );
  });

  it('does nothing on r or m when no row has focus and nothing is selected', async () => {
    const { patched, user } = await renderThree();

    await user.keyboard('rm');

    expect(patched).toEqual([]);
    expect(titles()).toHaveLength(3);
  });

  it('selects rows with x and extends the selection with shift+j, then resolves them together', async () => {
    const { patched, user } = await renderThree();

    await user.keyboard('jx');
    expect(within(selectedBar()).getByText('1 selected')).toBeInTheDocument();
    await user.keyboard('{Shift>}J{/Shift}');
    expect(within(selectedBar()).getByText('2 selected')).toBeInTheDocument();
    expect(listStatus()).toHaveTextContent('2 issues selected.');
    await user.keyboard('r');

    await waitFor(() => expect(titles()).toEqual([THIRD.title]));
    expect(patched).toEqual(['1:resolved', '2:resolved']);
    expect(feedback.undoable).toHaveBeenCalledWith(
      { message: '2 issues resolved.', consequence: 'Each reopens if a new event arrives.' },
      expect.any(Function),
    );
    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('restores a whole bulk change in its original order with z', async () => {
    const { user } = await renderThree();
    await user.keyboard('jx{Shift>}J{/Shift}m');
    await waitFor(() => expect(titles()).toEqual([THIRD.title]));

    await user.keyboard('z');

    await waitFor(() => expect(titles()).toEqual([ISSUE.title, SECOND.title, THIRD.title]));
  });

  it('extends the selection upwards with shift+k', async () => {
    const { user } = await renderThree();

    await user.keyboard('k{Shift>}K{/Shift}');

    expect(within(selectedBar()).getByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: `Select ${SECOND.title}` })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: `Select ${THIRD.title}` })).toBeChecked();
  });

  it('deselects a row with x again', async () => {
    const { user } = await renderThree();

    await user.keyboard('jxx');

    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('clears the selection with Esc or the Clear button', async () => {
    const { user } = await renderThree();
    await user.keyboard('jx');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
    await user.keyboard('x');
    await user.click(within(selectedBar()).getByRole('button', { name: 'Clear' }));

    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('swaps the status tabs and search for the bulk bar while rows are selected', async () => {
    const { user } = await renderThree();

    await user.keyboard('jx');

    expect(screen.queryByRole('group', { name: 'Status' })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    const bar = selectedBar();
    expect(within(bar).getByRole('button', { name: 'Resolve' })).toHaveAttribute(
      'aria-keyshortcuts',
      'r e',
    );
    expect(within(bar).getByRole('button', { name: 'Mute' })).toHaveAttribute(
      'aria-keyshortcuts',
      'm',
    );
  });

  it('mutes the selection from the bulk bar’s button', async () => {
    const { patched, user } = await renderThree();
    await user.keyboard('jx');

    await user.click(within(selectedBar()).getByRole('button', { name: 'Mute' }));

    await waitFor(() => expect(patched).toEqual(['1:muted']));
  });

  it('selects with a row’s checkbox without opening the issue', async () => {
    const { user } = await renderThree();

    await user.click(screen.getByRole('checkbox', { name: `Select ${SECOND.title}` }));

    expect(within(selectedBar()).getByText('1 selected')).toBeInTheDocument();
    expect(currentUrl()).toBe('/');
  });

  it('selects every loaded row from the header checkbox, and none on a second click', async () => {
    const { user } = await renderThree();
    const all = screen.getByRole('checkbox', { name: 'Select all loaded issues' });

    await user.click(all);
    expect(within(selectedBar()).getByText('3 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select all loaded issues' }));

    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('marks a selected row', async () => {
    const { user } = await renderThree();

    await user.keyboard('jx');

    expect(issueLink(ISSUE.title).closest('tr')).toHaveAttribute('data-selected');
    expect(issueLink(SECOND.title).closest('tr')).not.toHaveAttribute('data-selected');
  });

  it('offers Unmute and no Resolve for a selection of muted issues', async () => {
    const muted = [ISSUE, SECOND].map((issue) => ({ ...issue, status: 'muted' as const }));
    const { patched, user } = await renderThree({ status: 'muted' }, muted);

    await user.keyboard('jx');
    const bar = selectedBar();
    expect(within(bar).queryByRole('button', { name: /resolve/i })).not.toBeInTheDocument();
    await user.keyboard('r');
    expect(patched).toEqual([]);
    await user.click(within(bar).getByRole('button', { name: 'Unmute' }));

    await waitFor(() => expect(patched).toEqual(['1:unresolved']));
  });

  it('offers Unresolve for a selection of resolved issues', async () => {
    const resolved = [ISSUE, SECOND].map((issue) => ({ ...issue, status: 'resolved' as const }));
    const { patched, user } = await renderThree({ status: 'resolved' }, resolved);

    await user.keyboard('jx');
    await user.click(within(selectedBar()).getByRole('button', { name: 'Unresolve' }));

    await waitFor(() => expect(patched).toEqual(['1:unresolved']));
  });

  it('resolves only the unresolved issues of a mixed selection', async () => {
    const mixed = [
      ISSUE,
      { ...SECOND, status: 'resolved' as const },
      { ...THIRD, status: 'muted' as const },
    ];
    const { patched, user } = await renderThree({ status: '' }, mixed);

    await user.click(screen.getByRole('checkbox', { name: 'Select all loaded issues' }));
    await user.keyboard('r');

    await waitFor(() => expect(patched).toEqual(['1:resolved']));
    await waitFor(() => expect(selectedBar()).toHaveTextContent('2 selected'));
  });

  it('triages a listed row in place while a further page loads', async () => {
    const pages = recordPages({ first: page([ISSUE, SECOND], 'two'), two: page([THIRD]) });
    const patched = serveList([ISSUE, SECOND, THIRD]);
    const cursors: (string | null)[] = [];
    const further = held();
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        cursors.push(cursor);
        return cursor ? further.answer(() => pages(cursor)) : pages(null);
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    await further.requested;
    issueLink(ISSUE.title).focus();

    await user.keyboard('r');

    await waitFor(() => expect(titles()).toEqual([SECOND.title]));
    expect(patched).toEqual(['1:resolved']);
    further.release();
    await waitFor(() => expect(titles()).toEqual([SECOND.title, THIRD.title]));
    expect(cursors).toEqual([null, 'two']);
  });

  it('keeps a triaged row on the All tab and shows its new status', async () => {
    const { user } = await renderThree({ status: '' });

    await user.keyboard('jm');

    expect(await within(screen.getByRole('table')).findByText('muted')).toBeInTheDocument();
    expect(titles()).toHaveLength(3);
    expect(issueLink(ISSUE.title)).toHaveFocus();
  });

  it('keeps a row whose status change failed', async () => {
    serveList([ISSUE, SECOND, THIRD]);
    server.use(http.patch(`${BASE}/issues/:id`, () => new HttpResponse(null, { status: 500 })));
    await renderIssues();
    await screen.findByText(THIRD.title);
    const user = userEvent.setup();

    await user.keyboard('jr');

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('Couldn’t change the issue’s status. Try again.'),
    );
    expect(titles()).toHaveLength(3);
  });

  it.each([
    ['1', 'Unresolved', 'resolved'],
    ['2', 'Resolved', 'unresolved'],
    ['3', 'Muted', 'unresolved'],
    ['4', 'All', 'unresolved'],
  ])('switches to a status tab with %s', async (key, tab, from) => {
    const { user } = await renderThree({ status: from });

    await user.keyboard(key);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: tab })).toHaveAttribute('aria-pressed', 'true'),
    );
  });

  it('names each tab’s key', async () => {
    await renderThree();

    expect(screen.getByRole('button', { name: 'Muted' })).toHaveAttribute('aria-keyshortcuts', '3');
  });

  it('drops the selection when the status tab changes', async () => {
    const { user } = await renderThree();
    await user.keyboard('jx2');

    await waitFor(() => expect(currentUrl()).toContain('status=resolved'));
    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('clears the selection and focuses the search on /', async () => {
    const { user } = await renderThree();
    await user.keyboard('jx');

    await user.keyboard('/');

    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveFocus());
    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('starts at a row on shift+j when no row has focus', async () => {
    const { user } = await renderThree();

    await user.keyboard('{Shift>}J{/Shift}');

    expect(issueLink(ISSUE.title)).toHaveFocus();
    expect(screen.queryByRole('toolbar', { name: 'Selected issues' })).not.toBeInTheDocument();
  });

  it('narrows to a Release when one is chosen', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([SHOP_2])));
    const seen = recordRequests();
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText(ISSUE.title);
    expect(seen.at(-1)!.get('release')).toBeNull();

    await screen.findByRole('option', { name: 'shop@2.0.0' });
    await user.selectOptions(screen.getByLabelText('Filter by Release'), 'shop@2.0.0');

    await waitFor(() => expect(seen.at(-1)!.get('release')).toBe('shop@2.0.0'));
    expect(currentUrl()).toContain('release=shop@2.0.0');
  });

  it('names the Release when nothing on it matches', async () => {
    server.use(
      http.get(`${BASE}/issues`, ({ request }) =>
        HttpResponse.json(page(new URL(request.url).searchParams.has('release') ? [] : [ISSUE])),
      ),
    );
    await renderIssues({ release: 'shop@2.0.0' });

    expect(
      await screen.findByRole('heading', {
        name: 'No unresolved issues on shop@2.0.0 in the last 14 days.',
      }),
    ).toBeInTheDocument();
  });

  it('cannot list Releases while the view spans more than one Project', async () => {
    recordRequests();
    await renderIssues({}, fakeGlobalFilters({ project: [1, 2] }), [SHOP, BILLING]);

    await screen.findByText(ISSUE.title);
    expect(screen.getByLabelText('Filter by Release')).toBeDisabled();
    expect(screen.getByText('Select a single Project to filter by Release')).toBeInTheDocument();
  });

  it('shows a Release it cannot list, so a shared link can still be cleared', async () => {
    const seen = recordRequests();
    await renderIssues({ release: 'shop@9.9.9' }, fakeGlobalFilters({ project: [1, 2] }), [
      SHOP,
      BILLING,
    ]);
    const user = userEvent.setup();
    await screen.findByText(ISSUE.title);

    expect(seen.at(-1)!.get('release')).toBe('shop@9.9.9');
    expect(currentUrl()).toContain('release=shop@9.9.9');
    const select = screen.getByLabelText('Filter by Release');
    expect(select).toHaveValue('shop@9.9.9');
    expect(select).toBeEnabled();

    await user.selectOptions(select, '');

    await waitFor(() => expect(seen.at(-1)!.get('release')).toBeNull());
    expect(currentUrl()).not.toContain('release');
  });
});
