import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter, Router } from '@angular/router';
import { render, screen, within } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { server } from '../../../mocks/node';
import { Project, Release, ReleaseArtifact, ReleaseComparison } from '../../core/models';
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

const NOTHING_TO_COMPARE: ReleaseComparison = {
  version: 'shop@1.0.0',
  baseline: null,
  on_release: null,
  on_baseline: null,
  baselines: [],
  counts: { new: 0, returning: 0, ongoing: 0, no_earlier_events_retained: 0, not_seen: 0 },
  issues: [],
};

function serveComparison() {
  return http.get(`${BASE}/releases/release/comparison`, () =>
    HttpResponse.json(NOTHING_TO_COMPARE),
  );
}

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
    serveComparison(),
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

  it('counts and links the Issues on the Release in the header Environments', async () => {
    const asked = serve(RELEASE);
    await renderRelease(
      undefined,
      fakeGlobalFilters({ project: [1], environments: ['prod', 'canary'], range: '7d' }),
    );

    expect(
      await screen.findByRole('link', { name: '5 Issues on shop@1.0.0 in prod, canary' }),
    ).toHaveAttribute(
      'href',
      '/issues?project=1&environment=prod&environment=canary&range=all&release=shop@1.0.0&status=',
    );
    expect(asked[0].searchParams.getAll('environment')).toEqual(['prod', 'canary']);
    expect(screen.getByText('Issues in prod, canary')).toBeInTheDocument();
  });

  it('counts and links the Issues in every Environment when the header names none', async () => {
    const asked = serve(RELEASE);
    await renderRelease(undefined, fakeGlobalFilters({ project: [1] }));

    expect(await screen.findByRole('link', { name: '5 Issues on shop@1.0.0' })).toHaveAttribute(
      'href',
      '/issues?project=1&range=all&release=shop@1.0.0&status=',
    );
    expect(asked[0].searchParams.has('environment')).toBe(false);
    expect(screen.getByText('Issues')).toBeInTheDocument();
  });

  it('compares the Release with a baseline', async () => {
    serve(RELEASE);
    await renderRelease();

    expect(await screen.findByRole('heading', { name: 'Release Comparison' })).toBeInTheDocument();
    expect(
      await screen.findByText(/No other Release of this Project has sent telemetry in prod/),
    ).toBeInTheDocument();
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
      serveComparison(),
    );
    await renderRelease();
    await release.requested;

    expect(await screen.findByRole('status')).toHaveTextContent('Loading Release…');

    release.release();
    await release.answered;

    expect(await screen.findByRole('heading', { name: 'shop@1.0.0' })).toBeInTheDocument();
    expect(screen.queryByText('Loading Release…')).not.toBeInTheDocument();
  });

  it('does not keep one Release on screen while another one loads', async () => {
    const next = held();
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/releases/release`, ({ request }) =>
        new URL(request.url).searchParams.get('version') === 'shop@1.0.0'
          ? HttpResponse.json(RELEASE)
          : next.answer(() => HttpResponse.json({ ...RELEASE, id: 2, version: 'shop@2.0.0' })),
      ),
      http.get(`${BASE}/releases/release/artifacts`, () => HttpResponse.json([ARTIFACT])),
      serveComparison(),
    );
    await renderRelease();
    await screen.findByRole('heading', { name: 'shop@1.0.0' });

    await TestBed.inject(Router).navigate([], {
      queryParams: { release: 'shop@2.0.0' },
      queryParamsHandling: 'merge',
    });
    await next.requested;

    expect(await screen.findByText('Loading Release…')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'shop@1.0.0' })).not.toBeInTheDocument();

    next.release();
    await next.answered;

    expect(await screen.findByRole('heading', { name: 'shop@2.0.0' })).toBeInTheDocument();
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
