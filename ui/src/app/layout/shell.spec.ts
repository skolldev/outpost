import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter, Router } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import {
  FakeGlobalFilters,
  fakeGlobalFilters,
  provideGlobalFilters,
} from '../../mocks/global-filters';
import { deferred, held } from '../../mocks/deferred';
import { server } from '../../mocks/node';
import { startAt } from '../../mocks/initial-route';
import { CHANGELOG_LAST_SEEN_KEY } from '../core/changelog-seen';
import { ALL_GLOBAL_FILTERS, showsGlobalFilters } from '../core/filter-scope';
import { Preferences } from '../core/preferences';
import { CHANGELOG_SAMPLE as changelogSample } from '../../../tools/changelog/fixtures/changelog-sample';
import { OutpostVersion, Project, SessionUser } from '../core/models';
import { RangeHold } from '../core/range-hold';
import { Session } from '../core/session';
import { LogsPage } from '../pages/logs/logs';
import { Shell } from './shell';

const BASE = '*/api/internal';

beforeEach(() => {
  server.use(
    http.get(`${BASE}/auth/password-reset-notice`, () => new HttpResponse(null, { status: 204 })),
  );
});

const OUTPOST_VERSION: OutpostVersion = { outpost_version: '0.1.0+abc1234' };

const PROJECTS: Project[] = [
  {
    id: 1,
    slug: 'shop-frontend',
    name: 'shop-frontend',
    platform: 'javascript-angular',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    slug: 'shop-backend',
    name: 'shop-backend',
    platform: 'java',
    created_at: '2026-01-01T00:00:00Z',
  },
];

function fakeSession(logout = () => Promise.resolve()): Session {
  const user = signal<SessionUser | null>({ email: 'me@example.com', role: 'admin' });
  return { user, isAdmin: () => true, logout } as unknown as Session;
}

async function renderShell(
  filters: FakeGlobalFilters,
  intersectionFor: (projectIds: string[]) => string[] | 'error' | Promise<string[] | 'error'>,
  session: Session = fakeSession(),
) {
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
    http.get('*/CHANGELOG.md', () => HttpResponse.text(changelogSample)),
    http.get(`${BASE}/outpost-version`, () => HttpResponse.json(OUTPOST_VERSION)),
    http.get(`${BASE}/projects/environments`, async ({ request }) => {
      const ids = new URL(request.url).searchParams.getAll('project');
      const result = await intersectionFor(ids);
      return result === 'error'
        ? new HttpResponse(null, { status: 500 })
        : HttpResponse.json(result);
    }),
  );
  return render(Shell, {
    providers: [
      provideHttpClient(),
      { provide: Session, useValue: session },
      provideGlobalFilters(filters),
    ],
    ...startAt(
      {},
      [
        { path: '', pathMatch: 'full', children: [], data: ALL_GLOBAL_FILTERS },
        { path: 'account', children: [] },
        { path: 'preferences', children: [] },
      ],
      '/',
    ),
  });
}

describe('Shell project multi-select', () => {
  it('renders a chip per in-scope Project, resolved to its name', async () => {
    await renderShell(fakeGlobalFilters({ project: [1, 2] }), () => []);

    await waitFor(() => expect(screen.getByText('shop-frontend')).toBeInTheDocument());
    expect(screen.getByText('shop-backend')).toBeInTheDocument();
  });

  it('shows the "All projects" placeholder when nothing is selected', async () => {
    await renderShell(fakeGlobalFilters(), () => []);

    await waitFor(() => expect(screen.getByPlaceholderText('All projects')).toBeInTheDocument());
  });
});

async function renderShellAt(
  path: string,
  queryParams: Params = {},
  environments: () => string[] | Promise<string[]> = () => ['production'],
) {
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
    http.get('*/CHANGELOG.md', () => HttpResponse.text(changelogSample)),
    http.get(`${BASE}/outpost-version`, () => HttpResponse.json(OUTPOST_VERSION)),
    http.get(`${BASE}/projects/environments`, async () => HttpResponse.json(await environments())),
  );
  return render(Shell, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      { provide: Session, useValue: fakeSession() },
    ],
    ...startAt(
      queryParams,
      [
        { path: 'issues', children: [], data: ALL_GLOBAL_FILTERS },
        { path: 'releases', children: [], data: showsGlobalFilters() },
        { path: 'releases/release', children: [], data: showsGlobalFilters('environments') },
        { path: 'uptime', children: [], data: showsGlobalFilters('projects', 'environments') },
        { path: 'uptime/:id', children: [], data: showsGlobalFilters() },
      ],
      path,
    ),
  });
}

describe('Shell navigation', () => {
  it('carries the global filters to another section', async () => {
    await renderShellAt('/issues', {
      project: ['1', '2'],
      environment: 'production',
      range: '7d',
    });

    expect(await screen.findByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/logs?project=1&project=2&environment=production&range=7d',
    );
  });

  it('leaves the page’s own filters behind', async () => {
    await renderShellAt('/issues', {
      project: '1',
      status: 'resolved',
      sort: 'count',
      query: 'boom',
    });

    expect(await screen.findByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/logs?project=1',
    );
    expect(screen.getByRole('link', { name: 'Performance' })).toHaveAttribute(
      'href',
      '/performance?project=1',
    );
  });
});

describe('Shell range selector', () => {
  it('is offered on Issues', async () => {
    await renderShellAt('/issues');

    expect(await screen.findByText('Last 14 days')).toBeInTheDocument();
  });

  it('is hidden on a page that shows only Projects and Environments', async () => {
    await renderShellAt('/uptime');

    expect(await screen.findByPlaceholderText('All projects')).toBeInTheDocument();
    expect(await screen.findByRole('group', { name: 'Environments' })).toBeInTheDocument();
    expect(screen.queryByText('Last 14 days')).not.toBeInTheDocument();
  });
});

describe('Shell global filter row', () => {
  it('shows Projects, Environments and the range on a page that reads all three', async () => {
    await renderShellAt('/issues');

    const row = await screen.findByRole('group', { name: 'Global filters' });
    expect(within(row).getByPlaceholderText('All projects')).toBeInTheDocument();
    expect(await within(row).findByRole('group', { name: 'Environments' })).toBeInTheDocument();
    expect(within(row).getByText('Last 14 days')).toBeInTheDocument();
  });

  it.each(['/releases', '/uptime/5'])('is gone on %s, which reads none of them', async (url) => {
    await renderShellAt(url);

    expect(await screen.findByRole('link', { name: 'Issues' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Global filters' })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('All projects')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Environments' })).not.toBeInTheDocument();
    expect(screen.queryByText('Last 14 days')).not.toBeInTheDocument();
  });

  it('shows only the Environments on a page that reads only them', async () => {
    await renderShellAt('/releases/release', { project: '1', version: '1.0' });

    const row = await screen.findByRole('group', { name: 'Global filters' });
    expect(await within(row).findByRole('group', { name: 'Environments' })).toBeInTheDocument();
    expect(within(row).queryByPlaceholderText('All projects')).not.toBeInTheDocument();
    expect(within(row).queryByText('Last 14 days')).not.toBeInTheDocument();
  });

  it('is gone on a page that reads only Environments while there are none', async () => {
    const environments = held();
    environments.release();
    await renderShellAt('/releases/release', { project: '1', version: '1.0' }, () =>
      environments.answer(() => []),
    );

    expect(await screen.findByRole('link', { name: 'Issues' })).toBeInTheDocument();
    await environments.answered;
    expect(screen.queryByRole('group', { name: 'Global filters' })).not.toBeInTheDocument();
  });

  it('keeps the selected Projects, Environments and range through a page that hides them', async () => {
    const user = userEvent.setup();
    await renderShellAt('/issues', { project: '1', environment: 'production', range: '7d' });
    expect(await screen.findByText('shop-frontend')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Releases' }));
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Global filters' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/logs?project=1&environment=production&range=7d',
    );

    await user.click(screen.getByRole('link', { name: 'Issues' }));

    const row = await screen.findByRole('group', { name: 'Global filters' });
    expect(within(row).getByText('shop-frontend')).toBeInTheDocument();
    expect(await within(row).findByRole('button', { name: 'production' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(row).getByText('Last 7 days')).toBeInTheDocument();
    expect(TestBed.inject(Router).url).toBe('/issues?project=1&environment=production&range=7d');
  });
});

describe('Shell range selector on a page narrowed to a time window', () => {
  const WINDOW = '2026-07-01T10:00:00.000Z..2026-07-01T10:30:00.000Z';

  async function pick(option: string) {
    const user = userEvent.setup();
    await user.click((await screen.findByText('Last 24 hours')).closest('button')!);
    await user.click(await screen.findByRole('option', { name: option }));
  }

  it.each([
    ['another range', 'Last 7 days', '/issues?range=7d'],
    ['the range already shown', 'Last 24 hours', '/issues?range=24h'],
  ])('replaces the window with %s', async (_, option, expected) => {
    await renderShellAt('/issues', { range: '24h', window: WINDOW });

    await pick(option);

    await waitFor(() => expect(TestBed.inject(Router).url).toBe(expected));
  });
});

describe('Shell range selector held by a page', () => {
  it('is dimmed and says why while a page holds it, and recovers on release', async () => {
    await renderShellAt('/issues');
    const trigger = (await screen.findByText('Last 14 days')).closest('button')!;
    expect(trigger).not.toHaveClass('bg-muted');

    const release = TestBed.inject(RangeHold).hold('Live tail ignores the time range');

    await waitFor(() => expect(trigger).toHaveClass('bg-muted'));
    expect(trigger).toHaveAccessibleDescription('Live tail ignores the time range');
    expect(screen.getByText('Live tail ignores the time range')).toBeVisible();

    release();

    await waitFor(() => expect(trigger).not.toHaveClass('bg-muted'));
    expect(trigger).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText('Live tail ignores the time range')).not.toBeInTheDocument();
  });
});

describe('Shell range selector on Logs', () => {
  const realEventSource = globalThis.EventSource;

  beforeEach(() => {
    globalThis.EventSource = class {
      static readonly CLOSED = 2;
      onopen = null;
      onerror = null;
      onmessage = null;
      readonly close = vi.fn();
    } as unknown as typeof EventSource;
  });

  afterEach(() => {
    globalThis.EventSource = realEventSource;
  });

  it('is marked paused while Logs streams live, and recovers when live tail stops', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
      http.get('*/CHANGELOG.md', () => HttpResponse.text(changelogSample)),
      http.get(`${BASE}/outpost-version`, () => HttpResponse.json(OUTPOST_VERSION)),
      http.get(`${BASE}/projects/environments`, () => HttpResponse.json(['production'])),
      http.get(`${BASE}/logs`, () => HttpResponse.json({ logs: [], next_cursor: null })),
      http.get(`${BASE}/logs/timeline`, () =>
        HttpResponse.json({ from: null, to: null, bucket_seconds: 60, buckets: [] }),
      ),
    );
    await render(Shell, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: Session, useValue: fakeSession() },
      ],
      ...startAt(
        { live: 'true' },
        [{ path: 'logs', component: LogsPage, data: ALL_GLOBAL_FILTERS }],
        '/logs',
      ),
    });
    const trigger = (await screen.findByText('Last 14 days')).closest('button')!;

    await waitFor(() =>
      expect(trigger).toHaveAccessibleDescription('Live tail ignores the time range'),
    );

    await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));

    await waitFor(() => expect(trigger).not.toHaveAttribute('aria-describedby'));
    expect(screen.queryByText('Live tail ignores the time range')).not.toBeInTheDocument();
  });
});

describe('Shell What’s new dot', () => {
  afterEach(() => localStorage.clear());

  it('shows when an Outpost Version is newer than the last one seen', async () => {
    localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, '0.1.0');
    await renderShell(fakeGlobalFilters(), () => []);

    expect(await screen.findByRole('status', { name: 'New changes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /me@example\.com/ })).toContainElement(
      screen.getByRole('status', { name: 'New changes' }),
    );
  });

  it('stays hidden on a first visit, which seeds the last seen version', async () => {
    await renderShell(fakeGlobalFilters(), () => []);

    await waitFor(() => expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('0.2.0'));
    expect(screen.queryByRole('status', { name: 'New changes' })).not.toBeInTheDocument();
  });
});

describe('Shell skip link', () => {
  it('moves focus to the page content and leaves the URL alone', async () => {
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();
    const urlBefore = TestBed.inject(Router).url;

    await user.tab();
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(screen.getByRole('main')).toHaveFocus();
    expect(window.location.hash).toBe('');
    expect(TestBed.inject(Router).url).toBe(urlBefore);
  });
});

describe('Shell account menu', () => {
  it('opens from the signed-in email and offers Account, Preferences, What’s new and Log out', async () => {
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));

    expect(await screen.findByRole('menuitem', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Preferences' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'What’s new' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Log out' })).toBeInTheDocument();
  });

  it('shows the Outpost Version the server runs', async () => {
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));

    expect(await screen.findByText('Outpost 0.1.0+abc1234')).toBeInTheDocument();
  });

  it('navigates to /account from the menu', async () => {
    const { fixture } = await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Account' }));

    expect(fixture.debugElement.injector.get(Router).url).toBe('/account');
  });

  it('navigates to /preferences from the menu', async () => {
    const { fixture } = await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Preferences' }));

    expect(fixture.debugElement.injector.get(Router).url).toBe('/preferences');
  });

  it('logs out from the menu', async () => {
    const logout = vi.fn(() => Promise.resolve());
    await renderShell(fakeGlobalFilters(), () => [], fakeSession(logout));
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Log out' }));

    expect(logout).toHaveBeenCalled();
  });
});

describe('Shell theme menu', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('offers Light, Dark and System, with the current choice checked', async () => {
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Theme: System' }));

    expect(await screen.findByRole('menuitemradio', { name: 'System' })).toBeChecked();
    expect(screen.getByRole('menuitemradio', { name: 'Light' })).not.toBeChecked();
    expect(screen.getByRole('menuitemradio', { name: 'Dark' })).not.toBeChecked();
  });

  it('switches the page to Dark when Dark is chosen', async () => {
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Theme: System' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }));

    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(screen.getByRole('button', { name: 'Theme: Dark' })).toBeInTheDocument();
  });
});

describe('Shell environment-intersection bar', () => {
  it('shows the intersection of Environment Names for the in-scope Projects', async () => {
    await renderShell(fakeGlobalFilters({ project: [1, 2] }), () => ['dev', 'qa']);

    const group = await screen.findByRole('group', { name: 'Environments' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(['dev', 'qa']);
  });

  it('marks the Environments in the filter as pressed', async () => {
    await renderShell(fakeGlobalFilters({ project: [1, 2], environments: ['qa'] }), () => [
      'dev',
      'qa',
    ]);

    const group = await screen.findByRole('group', { name: 'Environments' });
    expect(within(group).getByRole('button', { name: 'qa' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(group).getByRole('button', { name: 'dev' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
});

describe('Shell when the intersection fails', () => {
  it('still renders the header and the in-scope Projects', async () => {
    const failed = held();
    failed.release();
    await renderShell(fakeGlobalFilters({ project: [1, 2] }), () => failed.answer(() => 'error'));
    await failed.answered;

    await waitFor(() => expect(screen.getByText('shop-frontend')).toBeInTheDocument());
    expect(screen.getByText('shop-backend')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Environments' })).not.toBeInTheDocument();
  });
});

describe('Shell environment pruning', () => {
  it('prunes the active environment filter to the names still in the new intersection', async () => {
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    const { fixture } = await renderShell(filters, (ids) =>
      ids.includes('2') ? ['dev', 'qa'] : ['local', 'dev', 'qa'],
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    expect(filters.setEnvironments).not.toHaveBeenCalled();

    fixture.componentInstance.onProjectsChange([1, 2]);

    await waitFor(() => expect(filters.setEnvironments).toHaveBeenCalledWith(['dev']));
  });

  it('prunes a selection change made before the first intersection lands', async () => {
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    const initial = deferred();

    const { fixture } = await renderShell(filters, async (ids) => {
      if (ids.includes('2')) return ['dev', 'qa'];
      await initial.promise;
      return ['local', 'dev', 'qa'];
    });

    fixture.componentInstance.onProjectsChange([1, 2]);
    initial.resolve();

    await waitFor(() => expect(filters.setEnvironments).toHaveBeenCalledWith(['dev']));
  });

  it('prunes a selection change after the initial intersection request failed', async () => {
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    const { fixture } = await renderShell(filters, (ids) =>
      ids.includes('2') ? ['dev', 'qa'] : 'error',
    );

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'dev' })).not.toBeInTheDocument(),
    );
    fixture.componentInstance.onProjectsChange([1, 2]);

    await waitFor(() => expect(filters.setEnvironments).toHaveBeenCalledWith(['dev']));
  });

  it('leaves the environment filter untouched when every active name survives', async () => {
    const filters = fakeGlobalFilters({ project: [1], environments: ['dev'] });
    const { fixture } = await renderShell(filters, (ids) =>
      ids.includes('2') ? ['dev', 'qa'] : ['local', 'dev', 'qa'],
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    fixture.componentInstance.onProjectsChange([1, 2]);

    await waitFor(() => expect(screen.getByRole('button', { name: 'qa' })).toBeInTheDocument());
    expect(filters.setEnvironments).not.toHaveBeenCalled();
  });

  it('preserves a shared-URL environment filter on the first load, even outside the intersection', async () => {
    const filters = fakeGlobalFilters({ project: [1], environments: ['prod'] });
    await renderShell(filters, () => ['dev', 'qa']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    expect(filters.setEnvironments).not.toHaveBeenCalled();
  });

  it('does not prune when the intersection refetch fails', async () => {
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    const { fixture } = await renderShell(filters, (ids) =>
      ids.includes('2') ? 'error' : ['local', 'dev', 'qa'],
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    fixture.componentInstance.onProjectsChange([1, 2]);

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'dev' })).not.toBeInTheDocument(),
    );
    expect(filters.setEnvironments).not.toHaveBeenCalled();
  });
});

describe('Shell password reset notice', () => {
  function notice(afterSessionBegan: boolean) {
    return http.get(`${BASE}/auth/password-reset-notice`, () =>
      HttpResponse.json({
        reset_at: '2026-12-01T10:00:00Z',
        reset_by: 'alice@example.com',
        after_session_began: afterSessionBegan,
      }),
    );
  }

  it('tells a session that began before the reset who reset the password', async () => {
    server.use(notice(true));
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    expect(
      await screen.findByText(/Your password was reset by alice@example\.com on/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByText(/Your password was reset by/)).not.toBeInTheDocument();
  });

  it('says nothing to the session that the reset itself started', async () => {
    let asked = false;
    server.use(
      http.get(`${BASE}/auth/password-reset-notice`, () => {
        asked = true;
        return HttpResponse.json({
          reset_at: '2026-12-01T10:00:00Z',
          reset_by: 'alice@example.com',
          after_session_began: false,
        });
      }),
    );
    await renderShell(fakeGlobalFilters(), () => []);

    await waitFor(() => expect(asked).toBe(true));
    expect(screen.queryByText(/Your password was reset by/)).not.toBeInTheDocument();
  });
});

describe('Shell page width', () => {
  afterEach(() => localStorage.clear());

  function pageContainers(): HTMLElement[] {
    const headerRows = Array.from(
      screen.getByRole('banner').querySelectorAll<HTMLElement>(':scope > div'),
    );
    return [...headerRows, screen.getByRole('main')];
  }

  it('caps both header rows and the page at the same width while pages are centred', async () => {
    await renderShell(fakeGlobalFilters(), () => []);

    const containers = pageContainers();
    expect(containers).toHaveLength(3);
    for (const container of containers) expect(container).toHaveClass('max-w-[96rem]', 'px-4');
  });

  it('lifts the cap from both header rows and the page together once Full width is chosen', async () => {
    const { fixture } = await renderShell(fakeGlobalFilters(), () => []);

    TestBed.inject(Preferences).setPageWidth('full');
    fixture.detectChanges();

    for (const container of pageContainers()) {
      expect(container).not.toHaveClass('max-w-[96rem]');
      expect(container).toHaveClass('px-4');
    }
  });
});
