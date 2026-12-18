import { provideHttpClient } from '@angular/common/http';
import { Params, provideRouter } from '@angular/router';
import { render, screen, within } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { server } from '../../../mocks/node';
import { Project, Release, ReleaseArtifact } from '../../core/models';
import { ReleasePage } from './release';

const BASE = '*/api/internal';

const PROJECT: Project = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  platform: 'javascript',
  created_at: '2026-01-01T00:00:00Z',
};

const RELEASE: Release = {
  id: 1,
  version: 'shop@1.0.0',
  created_at: '2026-07-01T00:00:00Z',
  bundle_count: 2,
  artifact_count: 3,
  issue_count: 5,
  first_seen_by_environment: {},
  first_seen_not_retained: false,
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

function serve(release: Release | null, artifacts: ReleaseArtifact[] = [ARTIFACT]): URL[] {
  const asked: URL[] = [];
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
    http.get(`${BASE}/releases/release`, ({ request }) => {
      asked.push(new URL(request.url));
      return release ? HttpResponse.json(release) : new HttpResponse(null, { status: 404 });
    }),
    http.get(`${BASE}/releases/release/artifacts`, ({ request }) => {
      asked.push(new URL(request.url));
      return HttpResponse.json(artifacts);
    }),
  );
  return asked;
}

async function renderRelease(
  queryParams: Params = { project: 1, release: 'shop@1.0.0' },
  filters = fakeGlobalFilters({ project: [1], environments: ['prod'], range: '7d' }),
) {
  return render(ReleasePage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
    ...startAt(queryParams, [{ path: '', children: [] }]),
  });
}

describe('ReleasePage', () => {
  it('shows the Release the URL names, with its Project and artifacts', async () => {
    const asked = serve(RELEASE);
    await renderRelease();

    expect(await screen.findByRole('heading', { name: 'shop@1.0.0' })).toBeInTheDocument();
    expect(asked[0].searchParams.get('project')).toBe('1');
    expect(asked[0].searchParams.get('version')).toBe('shop@1.0.0');
    expect(screen.getByText('Shop')).toBeInTheDocument();
    const artifacts = within(await screen.findByRole('table', { name: 'Artifacts' }));
    expect(await artifacts.findByText('dist/main.js.map')).toBeInTheDocument();
    expect(artifacts.getByText('abc-123')).toBeInTheDocument();
    expect(artifacts.getByText('2.0 KB')).toBeInTheDocument();
  });

  it('lists when the Release was first seen in each Environment, earliest first', async () => {
    serve({
      ...RELEASE,
      first_seen_by_environment: {
        production: '2026-07-03T10:00:00Z',
        staging: '2026-07-02T08:30:00.5Z',
        canary: '2026-07-02T08:30:00Z',
        beta: '2026-07-02T08:30:00Z',
      },
    });
    await renderRelease();

    const firstSeen = within(await screen.findByRole('table', { name: 'First seen' }));
    const rows = firstSeen.getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent.trim())).toEqual([
      'beta',
      'canary',
      'staging',
      'production',
    ]);
    expect(within(rows[3]).getByText('Jul 3, 2026, 15:30:00')).toHaveAttribute(
      'datetime',
      '2026-07-03T10:00:00Z',
    );
    expect(
      screen.getByText(/when Outpost first received telemetry from this Release/),
    ).toHaveTextContent('not when it was deployed');
  });

  it('says so when Outpost has received no telemetry from the Release', async () => {
    serve(RELEASE);
    await renderRelease();

    expect(
      await screen.findByText('Outpost has received no telemetry from this Release yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'First seen' })).not.toBeInTheDocument();
  });

  it('says First seen is not known for a Release whose earliest telemetry was already deleted', async () => {
    serve({ ...RELEASE, first_seen_not_retained: true });
    await renderRelease();

    expect(await screen.findByText(/First seen is not known for this Release/)).toHaveTextContent(
      'its earliest telemetry may already have been deleted',
    );
    expect(
      screen.queryByText('Outpost has received no telemetry from this Release yet.'),
    ).not.toBeInTheDocument();
  });

  it('links the Issue count to exactly the Issues it counts', async () => {
    serve(RELEASE);
    await renderRelease();

    expect(await screen.findByRole('link', { name: '5 Issues on shop@1.0.0' })).toHaveAttribute(
      'href',
      '/issues?project=1&release=shop@1.0.0&status=&range=all',
    );
  });

  it('shows a count of zero Issues without a link', async () => {
    serve({ ...RELEASE, issue_count: 0 });
    await renderRelease();

    await screen.findByRole('heading', { name: 'shop@1.0.0' });
    expect(screen.queryByRole('link', { name: /Issues? on/ })).not.toBeInTheDocument();
  });

  it('opens Logs and Performance for the Release, keeping the header filters', async () => {
    serve(RELEASE);
    await renderRelease();

    expect(await screen.findByRole('link', { name: 'Logs from this Release' })).toHaveAttribute(
      'href',
      '/logs?project=1&environment=prod&range=7d&release=shop@1.0.0',
    );
    expect(screen.getByRole('link', { name: 'Performance on this Release' })).toHaveAttribute(
      'href',
      '/performance?project=1&environment=prod&range=7d&release=shop@1.0.0',
    );
  });

  it('returns to the Releases list without the Release', async () => {
    serve(RELEASE);
    await renderRelease({ project: 1, release: 'shop@1.0.0', range: '7d' });

    expect(await screen.findByRole('link', { name: '← Releases' })).toHaveAttribute(
      'href',
      '/releases?project=1&range=7d',
    );
  });

  it('explains how to upload when the Release has no artifacts', async () => {
    serve({ ...RELEASE, bundle_count: 0, artifact_count: 0 }, []);
    await renderRelease();

    expect(await screen.findByText(/No artifact bundles uploaded/)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Artifacts' })).not.toBeInTheDocument();
  });

  it('says so when the Project has no such Release', async () => {
    serve(null, []);
    await renderRelease({ project: 1, release: 'shop@9.9.9' });

    expect(
      await screen.findByRole('heading', { name: 'No Release shop@9.9.9 in this Project.' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No artifact bundles uploaded/)).not.toBeInTheDocument();
  });

  it('asks for a Project and a Release when the link names neither', async () => {
    serve(RELEASE);
    await renderRelease({});

    expect(
      await screen.findByRole('heading', { name: 'This link is missing its Release.' }),
    ).toBeInTheDocument();
  });

  it('asks for the artifacts of a version that holds a slash by Project and version', async () => {
    const version = 'shop/web@1.0.0+build.7';
    const asked = serve({ ...RELEASE, version });
    await renderRelease({ project: 1, release: version });

    await within(await screen.findByRole('table', { name: 'Artifacts' })).findByText(
      'dist/main.js.map',
    );
    const artifacts = asked.find((url) => url.pathname.endsWith('/releases/release/artifacts'))!;
    expect(artifacts.searchParams.get('project')).toBe('1');
    expect(artifacts.searchParams.get('version')).toBe(version);
  });

  it('says it is loading until the Release arrives', async () => {
    const release = held();
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/releases/release`, () => release.answer(() => HttpResponse.json(RELEASE))),
      http.get(`${BASE}/releases/release/artifacts`, () => HttpResponse.json([ARTIFACT])),
    );
    await renderRelease();
    await release.requested;

    expect(await screen.findByRole('status')).toHaveTextContent('Loading Release…');

    release.release();
    await release.answered;

    expect(await screen.findByRole('heading', { name: 'shop@1.0.0' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says so when the artifacts cannot be loaded, instead of showing an empty table', async () => {
    serve(RELEASE);
    server.use(
      http.get(`${BASE}/releases/release/artifacts`, () => new HttpResponse(null, { status: 500 })),
    );
    await renderRelease();

    expect(
      await screen.findByText(/Could not load the artifacts of this Release\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Artifacts' })).not.toBeInTheDocument();
  });
});
