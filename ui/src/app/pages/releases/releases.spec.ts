import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, Router, provideRouter } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { server } from '../../../mocks/node';
import { Project, Release } from '../../core/models';
import { ReleasesPage } from './releases';

const BASE = '*/api/internal';

const PROJECT: Project = {
  id: 1,
  slug: 'shop',
  name: 'shop',
  platform: 'javascript',
  created_at: '2026-01-01T00:00:00Z',
};

const RELEASE: Release = {
  id: 1,
  version: 'shop@1.0.0',
  created_at: '2026-07-01T00:00:00Z',
  bundle_count: 2,
  artifact_count: 3,
  issue_count: 1,
};

async function renderReleases(queryParams: Params = {}, projects: Project[] = [PROJECT]) {
  server.use(http.get(`${BASE}/projects`, () => HttpResponse.json(projects)));
  return render(ReleasesPage, {
    providers: [provideHttpClient(), provideRouter([])],
    ...startAt(queryParams, [{ path: '', children: [] }]),
  });
}

function query(): Params {
  const router = TestBed.inject(Router);
  return router.parseUrl(router.url).queryParams;
}

async function selectProject(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: 'shop' }));
}

describe('ReleasesPage', () => {
  it('prompts to pick a project when none is selected', async () => {
    await renderReleases();

    expect(screen.getByText(/Select a project to see its releases/)).toBeInTheDocument();
  });

  it('lists releases for the selected project', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])));
    await renderReleases();
    const user = userEvent.setup();

    await selectProject(user);

    expect(await screen.findByText('shop@1.0.0')).toBeInTheDocument();
  });

  it('shows the empty state when the project has no releases', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([])));
    await renderReleases();
    const user = userEvent.setup();

    await selectProject(user);

    expect(await screen.findByText(/No releases yet/)).toBeInTheDocument();
  });

  it('links the Issue count to exactly the Issues it counts', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])));
    await renderReleases({ project: 1, environment: 'prod', range: '7d' });

    const row = within(await screen.findByRole('row', { name: /shop@1\.0\.0/ }));
    expect(row.getByRole('link', { name: '1 Issue on shop@1.0.0' })).toHaveAttribute(
      'href',
      '/issues?project=1&release=shop@1.0.0&status=&range=all',
    );
  });

  it('shows a count of zero as plain text', async () => {
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([{ ...RELEASE, issue_count: 0 }])),
    );
    await renderReleases({ project: 1 });

    const row = within(await screen.findByRole('row', { name: /shop@1\.0\.0/ }));
    expect(row.queryByRole('link', { name: /Issue/ })).not.toBeInTheDocument();
    expect(row.getAllByRole('cell').at(-1)).toHaveTextContent(/^0$/);
  });

  it('opens a Release on its own page, keeping the header filters', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])));
    await renderReleases({ project: 1, range: '7d' });

    expect(await screen.findByRole('link', { name: 'shop@1.0.0' })).toHaveAttribute(
      'href',
      '/releases/release?project=1&range=7d&release=shop@1.0.0',
    );
  });

  it('dates a Release by when Outpost created it, not when it was first seen', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])));
    await renderReleases({ project: 1 });

    await screen.findByText('shop@1.0.0');
    expect(screen.getByRole('columnheader', { name: 'Created' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'First seen' })).not.toBeInTheDocument();
  });

  it('asks for one project when the URL names several', async () => {
    await renderReleases({ project: [1, 2] });

    expect(screen.getByText(/Select a project to see its releases/)).toBeInTheDocument();
  });

  it('keeps the project in the URL', async () => {
    server.use(http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])));
    await renderReleases({ range: '7d' });
    const user = userEvent.setup();

    await selectProject(user);

    await waitFor(() => expect(query()).toEqual({ range: '7d', project: '1' }));
  });

  it('keeps the project picker working after the release list fails to load', async () => {
    const failed = held();
    failed.release();
    server.use(
      http.get(`${BASE}/releases`, () =>
        failed.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderReleases();
    const user = userEvent.setup();

    await selectProject(user);
    await failed.answered;

    expect(await screen.findByText(/No releases yet/)).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveTextContent('shop');
  });
});
