import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import {
  FakeGlobalFilters,
  fakeGlobalFilters,
  provideGlobalFilters,
} from '../../mocks/global-filters';
import { server } from '../../mocks/node';
import { CHANGELOG_LAST_SEEN_KEY } from '../core/changelog-seen';
import { Project, SessionUser } from '../core/models';
import { Session } from '../core/session';
import { Shell } from './shell';

const BASE = '*/api/internal';

const CHANGELOG = '# Changelog\n\n## 2026-10-28\n\n### Fixed\n\n- Change.\n';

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

/**
 * Renders the shell against a fake GlobalFilters and an environment-intersection
 * endpoint keyed on the in-scope `project` params, so `onProjectsChange` triggers a realistic refetch.
 */
async function renderShell(
  filters: FakeGlobalFilters,
  intersectionFor: (projectIds: string[]) => string[] | 'error' | Promise<string[] | 'error'>,
  session: Session = fakeSession(),
) {
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
    http.get('*/CHANGELOG.md', () => HttpResponse.text(CHANGELOG)),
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
      // Stub /account so the account menu's link resolves and navigates.
      provideRouter([{ path: 'account', children: [] }]),
      { provide: Session, useValue: session },
      provideGlobalFilters(filters),
    ],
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

/**
 * Against the real GlobalFilters, since the rule under test is which of the URL's
 * params a nav link takes along (ADR 0032).
 */
describe('Shell navigation', () => {
  async function renderShellAt(initialRoute: string) {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
      http.get('*/CHANGELOG.md', () => HttpResponse.text(CHANGELOG)),
      http.get(`${BASE}/projects/environments`, () => HttpResponse.json(['production'])),
    );
    return render(Shell, {
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: Session, useValue: fakeSession() },
      ],
      routes: [{ path: 'issues', children: [] }],
      initialRoute,
    });
  }

  it('carries the global filters to another section', async () => {
    await renderShellAt('/issues?project=1&project=2&environment=production&range=7d');

    expect(await screen.findByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/logs?project=1&project=2&environment=production&range=7d',
    );
  });

  it('leaves the page’s own filters behind', async () => {
    await renderShellAt('/issues?project=1&status=resolved&sort=count&query=boom');

    expect(await screen.findByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/logs?project=1',
    );
    expect(screen.getByRole('link', { name: 'Performance' })).toHaveAttribute(
      'href',
      '/performance?project=1',
    );
  });

  it('links to What’s new without carrying filters', async () => {
    await renderShellAt('/issues?project=1&range=7d');

    expect(await screen.findByRole('link', { name: /What’s new/ })).toHaveAttribute(
      'href',
      '/changelog',
    );
  });
});

describe('Shell What’s new dot', () => {
  afterEach(() => localStorage.clear());

  it('shows when a release is newer than the last one seen', async () => {
    localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, '2026-10-14');
    await renderShell(fakeGlobalFilters(), () => []);

    expect(await screen.findByRole('status', { name: 'New changes' })).toBeInTheDocument();
  });

  it('stays hidden on a first visit, which seeds the last seen release', async () => {
    await renderShell(fakeGlobalFilters(), () => []);

    await waitFor(() => expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('2026-10-28'));
    expect(screen.queryByRole('status', { name: 'New changes' })).not.toBeInTheDocument();
  });
});

describe('Shell account menu', () => {
  it('opens from the signed-in email and offers Account and Log out', async () => {
    await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));

    expect(await screen.findByRole('menuitem', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Log out' })).toBeInTheDocument();
  });

  it('navigates to /account from the menu', async () => {
    const { fixture } = await renderShell(fakeGlobalFilters(), () => []);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'me@example.com' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Account' }));

    expect(fixture.debugElement.injector.get(Router).url).toBe('/account');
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

describe('Shell environment-intersection bar', () => {
  it('shows the intersection of Environment Names for the in-scope Projects', async () => {
    // frontend {local,dev,qa} ∩ backend {dev,qa} = dev, qa (computed server-side).
    await renderShell(fakeGlobalFilters({ project: [1, 2] }), () => ['dev', 'qa']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'qa' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'local' })).not.toBeInTheDocument();
  });
});

describe('Shell environment pruning', () => {
  it('prunes the active environment filter to the names still in the new intersection', async () => {
    // Project 1 alone intersects to {local,dev,qa}; adding project 2 narrows to {dev,qa}, so {local,dev} should prune to {dev}.
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    const { fixture } = await renderShell(filters, (ids) =>
      ids.includes('2') ? ['dev', 'qa'] : ['local', 'dev', 'qa'],
    );

    // Initial intersection keeps both names — no prune while the filter stays valid.
    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    expect(filters.setEnvironments).not.toHaveBeenCalled();

    // Widen the selection; the bar refetches and 'local' drops out of the intersection.
    fixture.componentInstance.onProjectsChange([1, 2]);

    await waitFor(() => expect(filters.setEnvironments).toHaveBeenCalledWith(['dev']));
  });

  it('prunes a selection change made before the first intersection lands', async () => {
    // The initial request never resolves; the second response settles first but still reflects a selection change, so it must prune.
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    let releaseInitial!: () => void;
    const initialInFlight = new Promise<void>((resolve) => (releaseInitial = resolve));

    const { fixture } = await renderShell(filters, async (ids) => {
      if (ids.includes('2')) return ['dev', 'qa'];
      await initialInFlight;
      return ['local', 'dev', 'qa'];
    });

    fixture.componentInstance.onProjectsChange([1, 2]);
    releaseInitial();

    await waitFor(() => expect(filters.setEnvironments).toHaveBeenCalledWith(['dev']));
  });

  it('prunes a selection change after the initial intersection request failed', async () => {
    // A failed first load never reaches 'resolved', so the next selection change brings the first settled intersection, which must still prune.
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

    // 'dev' is still in {dev,qa}; give the refetch room to land, then assert no prune.
    await waitFor(() => expect(screen.getByRole('button', { name: 'qa' })).toBeInTheDocument());
    expect(filters.setEnvironments).not.toHaveBeenCalled();
  });

  it('preserves a shared-URL environment filter on the first load, even outside the intersection', async () => {
    // A reloaded/shared URL carries its own environment filter, not a selection change, so 'prod' survives even though it isn't in {dev,qa}.
    const filters = fakeGlobalFilters({ project: [1], environments: ['prod'] });
    await renderShell(filters, () => ['dev', 'qa']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    expect(filters.setEnvironments).not.toHaveBeenCalled();
  });

  it('does not prune when the intersection refetch fails', async () => {
    // On error the resource value falls back to its empty default; a failed refetch must not be treated as an intersection and clear a valid filter.
    const filters = fakeGlobalFilters({ project: [1], environments: ['local', 'dev'] });
    const { fixture } = await renderShell(filters, (ids) =>
      ids.includes('2') ? 'error' : ['local', 'dev', 'qa'],
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument());
    fixture.componentInstance.onProjectsChange([1, 2]);

    // The errored refetch clears the bar (empty default) but must not prune.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'dev' })).not.toBeInTheDocument(),
    );
    expect(filters.setEnvironments).not.toHaveBeenCalled();
  });
});
