import { provideHttpClient } from '@angular/common/http';
import { Params, provideRouter, Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { server } from '../../../mocks/node';
import { ComparedIssue, ReleaseComparison } from '../../core/models';
import { ReleaseComparisonSection } from './release-comparison';

const URL_PATTERN = '*/api/internal/releases/release/comparison';

const ON_RELEASE = {
  event_count: 3,
  first_seen: '2026-07-03T10:00:00Z',
  last_seen: '2026-07-04T10:00:00Z',
};

const ON_BASELINE = {
  event_count: 1,
  first_seen: '2026-06-20T10:00:00Z',
  last_seen: '2026-06-21T10:00:00Z',
};

function issue(id: number, title: string, patch: Partial<ComparedIssue>): ComparedIssue {
  return {
    id,
    title,
    culprit: 'checkout.ts',
    level: 'error',
    status: 'unresolved',
    category: 'new',
    on_release: ON_RELEASE,
    on_baseline: null,
    ...patch,
  };
}

const COMPARISON: ReleaseComparison = {
  version: 'shop@1.2.0',
  baseline: 'shop@1.1.0',
  on_release: {
    event_count: 12,
    first_seen: '2026-07-03T10:00:00Z',
    last_seen: '2026-07-05T10:00:00Z',
  },
  on_baseline: {
    event_count: 40,
    first_seen: '2026-06-20T10:00:00Z',
    last_seen: '2026-07-01T10:00:00Z',
  },
  baselines: [
    { version: 'shop@1.1.0', first_seen: '2026-06-20T10:00:00Z' },
    { version: 'shop@1.0.0', first_seen: '2026-06-01T10:00:00Z' },
  ],
  counts: { new: 1, returning: 1, ongoing: 1, no_earlier_events_retained: 0, not_seen: 1 },
  issues: [
    issue(1, 'TypeError: fresh', { category: 'new' }),
    issue(2, 'RangeError: back', { category: 'returning' }),
    issue(3, 'Error: steady', {
      category: 'ongoing',
      status: 'resolved',
      on_baseline: ON_BASELINE,
    }),
    issue(4, 'Error: gone', { category: 'not_seen', on_release: null, on_baseline: ON_BASELINE }),
  ],
};

function serve(comparison: ReleaseComparison = COMPARISON): URL[] {
  const asked: URL[] = [];
  server.use(
    http.get(URL_PATTERN, ({ request }) => {
      asked.push(new URL(request.url));
      return HttpResponse.json(comparison);
    }),
  );
  return asked;
}

async function renderComparison(
  queryParams: Params = {},
  filters = fakeGlobalFilters({ project: [1], environments: ['prod', 'canary'], range: '7d' }),
) {
  return render(ReleaseComparisonSection, {
    inputs: { project: 1, version: 'shop@1.2.0' },
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
    ...startAt(queryParams, [{ path: '', children: [] }]),
  });
}

function titlesIn(table: HTMLElement): string[] {
  return within(table)
    .getAllByRole('link')
    .map((link) => link.textContent.trim());
}

describe('ReleaseComparisonSection', () => {
  it('asks for the comparison of this Release in the header Environments, with no baseline or range', async () => {
    const asked = serve();
    await renderComparison();

    await screen.findByRole('table', { name: /^New/ });
    expect(asked).toHaveLength(1);
    expect(asked[0].searchParams.get('project')).toBe('1');
    expect(asked[0].searchParams.get('version')).toBe('shop@1.2.0');
    expect(asked[0].searchParams.getAll('environment')).toEqual(['prod', 'canary']);
    expect([...asked[0].searchParams.keys()].sort()).toEqual([
      'environment',
      'environment',
      'project',
      'version',
    ]);
  });

  it('asks about every Environment when the header names none', async () => {
    const asked = serve();
    await renderComparison({}, fakeGlobalFilters({ project: [1] }));

    await screen.findByRole('table', { name: /^New/ });
    expect(asked[0].searchParams.has('environment')).toBe(false);
    expect(screen.getByText(/Issues with an Event on this Release, set against/)).toHaveTextContent(
      'set against shop@1.1.0.',
    );
  });

  it('sorts each Issue into New, Returning, Ongoing or Not seen on this Release', async () => {
    serve();
    await renderComparison();

    expect(titlesIn(await screen.findByRole('table', { name: 'New 1' }))).toEqual([
      'TypeError: fresh',
    ]);
    expect(titlesIn(screen.getByRole('table', { name: 'Returning 1' }))).toEqual([
      'RangeError: back',
    ]);
    expect(titlesIn(screen.getByRole('table', { name: 'Ongoing 1' }))).toEqual(['Error: steady']);
    expect(titlesIn(screen.getByRole('table', { name: 'Not seen on this Release 1' }))).toEqual([
      'Error: gone',
    ]);
    expect(screen.getByText(/Seen on shop@1.1.0, with no Event on this Release/)).toHaveTextContent(
      'That does not show they are fixed.',
    );
    expect(screen.getByText('Has earlier Events, but none on shop@1.1.0.')).toBeInTheDocument();
    expect(screen.getByText('Also seen on shop@1.1.0.')).toBeInTheDocument();
  });

  it('leaves out a category with no Issues', async () => {
    serve();
    await renderComparison();

    await screen.findByRole('table', { name: 'New 1' });
    expect(
      screen.queryByRole('heading', { name: /No earlier Events retained/ }),
    ).not.toBeInTheDocument();
  });

  it('says New and Returning cannot be told apart once earlier Events are no longer retained', async () => {
    serve({
      ...COMPARISON,
      counts: { ...COMPARISON.counts, new: 0, no_earlier_events_retained: 1 },
      issues: [issue(1, 'TypeError: fresh', { category: 'no_earlier_events_retained' })],
    });
    await renderComparison();

    expect(
      titlesIn(await screen.findByRole('table', { name: 'No earlier Events retained 1' })),
    ).toEqual(['TypeError: fresh']);
    expect(screen.getByText(/these could be New or Returning/)).toHaveTextContent(
      'The Data Retention Policy has deleted Events from before shop@1.1.0 was First seen',
    );
    expect(screen.queryByRole('heading', { name: /^New/ })).not.toBeInTheDocument();
  });

  it('shows the status of a resolved Issue without letting it decide the category', async () => {
    serve();
    await renderComparison();

    const ongoing = within(await screen.findByRole('table', { name: 'Ongoing 1' }));
    expect(ongoing.getByText('resolved')).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'New 1' })).queryByText('resolved'),
    ).not.toBeInTheDocument();
  });

  it("shows each Issue's Event count on both Releases", async () => {
    serve();
    await renderComparison();

    const steady = within(
      within(await screen.findByRole('table', { name: 'Ongoing 1' })).getByRole('row', {
        name: /Error: steady/,
      }),
    );
    expect(steady.getAllByRole('cell').map((cell) => cell.textContent.trim())).toEqual([
      '3 Events',
      expect.any(String),
      '1 Event',
    ]);
    expect(steady.getByTitle('Jul 4, 2026, 15:30:00')).toHaveAttribute(
      'datetime',
      '2026-07-04T10:00:00Z',
    );
    const fresh = within(
      within(screen.getByRole('table', { name: 'New 1' })).getByRole('row', {
        name: /TypeError: fresh/,
      }),
    );
    expect(fresh.getAllByRole('cell').at(-1)).toHaveTextContent('0 Events');
    const gone = within(
      within(screen.getByRole('table', { name: 'Not seen on this Release 1' })).getByRole('row', {
        name: /Error: gone/,
      }),
    );
    expect(gone.getAllByRole('cell')[0]).toHaveTextContent('1 Event');
    expect(gone.getByTitle('Jun 21, 2026, 15:30:00')).toBeInTheDocument();
  });

  it("shows each Release's raw Event count beside its first and last Event, and no rate", async () => {
    serve();
    await renderComparison();

    const volume = within(
      await screen.findByRole('table', { name: 'Event volume of both Releases' }),
    );
    const release = within(volume.getByRole('row', { name: /shop@1\.2\.0/ }));
    expect(release.getAllByRole('cell').map((cell) => cell.textContent.trim())).toEqual([
      '12',
      'Jul 3, 2026, 15:30:00',
      'Jul 5, 2026, 15:30:00',
    ]);
    const baseline = within(volume.getByRole('row', { name: /shop@1\.1\.0/ }));
    expect(baseline.getAllByRole('cell').map((cell) => cell.textContent.trim())).toEqual([
      '40',
      'Jun 20, 2026, 15:30:00',
      'Jul 1, 2026, 15:30:00',
    ]);
    expect(screen.getByText(/Event counts are not a rate/)).toBeInTheDocument();
  });

  it('shows zero Events for a Release with none in the chosen Environments', async () => {
    serve({ ...COMPARISON, on_release: null });
    await renderComparison();

    const volume = within(
      await screen.findByRole('table', { name: 'Event volume of both Releases' }),
    );
    const release = within(volume.getByRole('row', { name: /shop@1\.2\.0/ }));
    expect(release.getAllByRole('cell').map((cell) => cell.textContent.trim())).toEqual([
      '0',
      '–',
      '–',
    ]);
  });

  it('opens an Issue with the header filters and this Project', async () => {
    serve();
    await renderComparison({}, fakeGlobalFilters({ project: [1], environments: ['prod'] }));

    expect(await screen.findByRole('link', { name: 'TypeError: fresh' })).toHaveAttribute(
      'href',
      '/issues/1?project=1&environment=prod',
    );
  });

  it('names the default baseline and compares with another one the reader picks', async () => {
    const asked = serve();
    await renderComparison();
    const user = userEvent.setup();

    const select = await screen.findByLabelText('Baseline');
    expect(select).toHaveValue('shop@1.1.0');
    expect(within(select).queryByRole('option', { name: 'Choose a Release' })).toBeNull();

    await user.selectOptions(select, 'shop@1.0.0');

    await waitFor(() => expect(asked.at(-1)!.searchParams.get('baseline')).toBe('shop@1.0.0'));
    expect(TestBed.inject(Router).url).toContain('baseline=shop@1.0.0');
  });

  it('compares with the baseline a link names', async () => {
    const asked = serve({ ...COMPARISON, baseline: 'shop@1.0.0' });
    await renderComparison({ baseline: 'shop@1.0.0' });

    expect(await screen.findByLabelText('Baseline')).toHaveValue('shop@1.0.0');
    expect(asked[0].searchParams.get('baseline')).toBe('shop@1.0.0');
  });

  it('keeps the comparison on screen while another baseline loads', async () => {
    const second = held();
    let calls = 0;
    server.use(
      http.get(URL_PATTERN, () =>
        ++calls === 1
          ? HttpResponse.json(COMPARISON)
          : second.answer(() =>
              HttpResponse.json({
                ...COMPARISON,
                baseline: 'shop@1.0.0',
                counts: { ...COMPARISON.counts, new: 0, returning: 0, ongoing: 0, not_seen: 0 },
                issues: [],
              }),
            ),
      ),
    );
    await renderComparison();
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText('Baseline'), 'shop@1.0.0');
    await second.requested;

    expect(await screen.findByRole('status')).toHaveTextContent('Comparing…');
    expect(screen.getByRole('table', { name: 'New 1' })).toBeInTheDocument();

    second.release();
    await second.answered;

    expect(await screen.findByText('Neither Release has an Issue in prod, canary.')).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'New 1' })).not.toBeInTheDocument();
  });

  it('says how many Issues a long category leaves out', async () => {
    serve({ ...COMPARISON, counts: { ...COMPARISON.counts, new: 250 } });
    await renderComparison();

    await screen.findByRole('table', { name: 'New 250' });
    expect(screen.getByText(/No retained Event before the first one/)).toHaveTextContent(
      'Showing the 1 with the most Events.',
    );
    expect(screen.getByText('Also seen on shop@1.1.0.')).not.toHaveTextContent('Showing');
  });

  it('asks the reader to choose when no Release was first seen before this one', async () => {
    serve({
      ...COMPARISON,
      baseline: null,
      on_baseline: null,
      counts: { new: 0, returning: 0, ongoing: 0, no_earlier_events_retained: 0, not_seen: 0 },
      issues: [],
    });
    await renderComparison();

    const select = await screen.findByLabelText('Baseline');
    expect(select).toHaveValue('');
    expect(within(select).getByRole('option', { name: 'Choose a Release' })).toBeInTheDocument();
    expect(screen.getByText(/Choose one to compare with\./)).toHaveTextContent(
      'Outpost has not seen this Release in prod, canary before any other',
    );
    expect(
      screen.queryByRole('table', { name: 'Event volume of both Releases' }),
    ).not.toBeInTheDocument();
  });

  it('says there is nothing to compare with when no other Release has telemetry', async () => {
    serve({
      ...COMPARISON,
      baseline: null,
      on_baseline: null,
      baselines: [],
      counts: { new: 0, returning: 0, ongoing: 0, no_earlier_events_retained: 0, not_seen: 0 },
      issues: [],
    });
    await renderComparison();

    expect(
      await screen.findByText(
        /No other Release of this Project has sent telemetry in prod, canary/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Baseline')).not.toBeInTheDocument();
  });

  it('says a baseline cannot be used and offers the default one', async () => {
    const asked: URL[] = [];
    server.use(
      http.get(URL_PATTERN, ({ request }) => {
        const url = new URL(request.url);
        asked.push(url);
        return url.searchParams.has('baseline')
          ? HttpResponse.json({ detail: 'baseline must be another Release' }, { status: 400 })
          : HttpResponse.json(COMPARISON);
      }),
    );
    await renderComparison({ baseline: 'uploaded-only' });
    const user = userEvent.setup();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'uploaded-only cannot be the baseline: it is not another Release of this Project with telemetry in prod, canary.',
    );

    await user.click(
      screen.getByRole('button', { name: 'Compare with the Release first seen before this one' }),
    );

    expect(await screen.findByLabelText('Baseline')).toHaveValue('shop@1.1.0');
    expect(asked.at(-1)!.searchParams.has('baseline')).toBe(false);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says so when the comparison cannot be loaded', async () => {
    server.use(http.get(URL_PATTERN, () => new HttpResponse(null, { status: 500 })));
    await renderComparison();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the comparison. Try loading the page again.',
    );
    expect(screen.queryByRole('button', { name: /Compare with the Release/ })).toBeNull();
  });

  it('says the comparison cannot be loaded when a picked baseline fails for another reason', async () => {
    server.use(http.get(URL_PATTERN, () => new HttpResponse(null, { status: 500 })));
    await renderComparison({ baseline: 'shop@1.0.0' });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the comparison. Try loading the page again.',
    );
    expect(screen.queryByRole('button', { name: /Compare with the Release/ })).toBeNull();
  });

  it('says it is loading until the comparison arrives', async () => {
    const comparison = held();
    server.use(http.get(URL_PATTERN, () => comparison.answer(() => HttpResponse.json(COMPARISON))));
    await renderComparison();
    await comparison.requested;

    expect(await screen.findByRole('status')).toHaveTextContent('Loading comparison…');

    comparison.release();
    await comparison.answered;

    expect(await screen.findByRole('table', { name: 'New 1' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
