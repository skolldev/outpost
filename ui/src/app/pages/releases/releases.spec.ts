import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, Router, provideRouter } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { deferred, held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { server } from '../../../mocks/node';
import { Project, Release, ReleaseArtifact } from '../../core/models';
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

const ARTIFACT: ReleaseArtifact = {
  id: 1,
  debug_id: 'abc-123',
  artifact_type: 'source_map',
  file_path: 'dist/main.js.map',
  size_bytes: 2048,
  bundle_checksum: 'sha-1',
  uploaded_at: '2026-07-01T00:00:00Z',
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

  it('expands a release to reveal its artifact bundles', async () => {
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])),
      http.get(`${BASE}/releases/:version/artifacts`, () => HttpResponse.json([ARTIFACT])),
    );
    await renderReleases();
    const user = userEvent.setup();

    await selectProject(user);
    await user.click(await screen.findByText('shop@1.0.0'));

    expect(await screen.findByText('dist/main.js.map')).toBeInTheDocument();
    expect(screen.getByText('abc-123')).toBeInTheDocument();
  });

  it('notes when an expanded release has no artifact bundles', async () => {
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([{ ...RELEASE, artifact_count: 0 }])),
      http.get(`${BASE}/releases/:version/artifacts`, () => HttpResponse.json([])),
    );
    await renderReleases();
    const user = userEvent.setup();

    await selectProject(user);
    await user.click(await screen.findByText('shop@1.0.0'));

    expect(await screen.findByText(/No artifact bundles uploaded/)).toBeInTheDocument();
  });

  it("drops the previous release's bundles while the next release's load", async () => {
    const NEXT: Release = { ...RELEASE, id: 2, version: 'shop@2.0.0' };
    const NEXT_ARTIFACT: ReleaseArtifact = { ...ARTIFACT, id: 2, file_path: 'dist/next.js.map' };
    const nextArtifacts = deferred();
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE, NEXT])),
      http.get(`${BASE}/releases/:version/artifacts`, async ({ params }) => {
        if (params['version'] === NEXT.version) {
          await nextArtifacts.promise;
          return HttpResponse.json([NEXT_ARTIFACT]);
        }
        return HttpResponse.json([ARTIFACT]);
      }),
    );
    await renderReleases();
    const user = userEvent.setup();
    await selectProject(user);
    await user.click(await screen.findByText('shop@1.0.0'));
    await screen.findByText('dist/main.js.map');

    await user.click(screen.getByText('shop@2.0.0'));

    expect(await screen.findByText(/No artifact bundles uploaded/)).toBeInTheDocument();
    expect(screen.queryByText('dist/main.js.map')).not.toBeInTheDocument();

    nextArtifacts.resolve();

    expect(await screen.findByText('dist/next.js.map')).toBeInTheDocument();
  });

  it('opens the project and release the URL names', async () => {
    server.use(
      http.get(`${BASE}/releases`, ({ request }) =>
        new URL(request.url).searchParams.get('project') === '1'
          ? HttpResponse.json([RELEASE])
          : HttpResponse.json([]),
      ),
      http.get(`${BASE}/releases/:version/artifacts`, () => HttpResponse.json([ARTIFACT])),
    );
    await renderReleases({ project: 1, release: 'shop@1.0.0' });

    expect(await screen.findByText('dist/main.js.map')).toBeInTheDocument();
  });

  it('asks for one project when the URL names several', async () => {
    await renderReleases({ project: [1, 2] });

    expect(screen.getByText(/Select a project to see its releases/)).toBeInTheDocument();
  });

  it('keeps the project and the expanded release in the URL', async () => {
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])),
      http.get(`${BASE}/releases/:version/artifacts`, () => HttpResponse.json([ARTIFACT])),
    );
    await renderReleases({ range: '7d' });
    const user = userEvent.setup();

    await selectProject(user);
    await waitFor(() => expect(query()).toEqual({ range: '7d', project: '1' }));
    await user.click(await screen.findByText('shop@1.0.0'));
    await waitFor(() => expect(query()['release']).toBe('shop@1.0.0'));
    await user.click(screen.getByText('shop@1.0.0'));

    await waitFor(() => expect(query()['release']).toBeUndefined());
    expect(screen.queryByText('dist/main.js.map')).not.toBeInTheDocument();
  });

  it('closes the expanded release when the project changes', async () => {
    const OTHER: Project = { ...PROJECT, id: 2, slug: 'admin', name: 'admin' };
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])),
      http.get(`${BASE}/releases/:version/artifacts`, () => HttpResponse.json([ARTIFACT])),
    );
    await renderReleases({ project: 1, release: 'shop@1.0.0' }, [PROJECT, OTHER]);
    const user = userEvent.setup();
    expect(await screen.findByText('dist/main.js.map')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'admin' }));

    await waitFor(() => expect(query()).toEqual({ project: '2' }));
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

  it('keeps the release list working after its bundles fail to load', async () => {
    const failed = held();
    failed.release();
    server.use(
      http.get(`${BASE}/releases`, () => HttpResponse.json([RELEASE])),
      http.get(`${BASE}/releases/:version/artifacts`, () =>
        failed.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderReleases();
    const user = userEvent.setup();

    await selectProject(user);
    await user.click(await screen.findByText('shop@1.0.0'));
    await failed.answered;

    expect(await screen.findByText(/No artifact bundles uploaded/)).toBeInTheDocument();
    expect(query()['release']).toBe('shop@1.0.0');
  });
});
