import { provideHttpClient } from '@angular/common/http';
import { Params, provideRouter } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { fakeGlobalFilters, provideGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { EventDetail, EventPage, IssueDetail } from '../../core/models';
import { IssueDetailPage } from './issue-detail';

const BASE = '*/api/internal';

const ISSUE: IssueDetail = {
  id: 1,
  project_id: 1,
  title: 'TypeError: cannot read x',
  culprit: 'cart.service.ts',
  level: 'error',
  status: 'unresolved',
  first_seen: '2026-06-01T00:00:00Z',
  last_seen: '2026-07-01T00:00:00Z',
  event_count: 42,
  users_affected: 7,
  ignored_event_count: 0,
  last_ignored_at: null,
  env_stats: [{ environment: 'prod', event_count: 42, last_seen: '2026-07-01T00:00:00Z' }],
};

const EVENT: EventDetail = {
  id: 'evt-1',
  timestamp: '2026-07-01T00:00:00Z',
  environment: 'prod',
  release: 'shop@1.0.0',
  level: 'error',
  message: null,
  user_ident: null,
  trace_id: null,
  project_id: 1,
  issue_id: 1,
  exception_type: 'TypeError',
  symbolication_status: 'symbolicated',
  prev_event_id: null,
  next_event_id: null,
  data: {
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'cannot read x',
          stacktrace: {
            frames: [
              {
                filename: 'cart.service.ts',
                function: 'checkout',
                lineno: 12,
                in_app: true,
              },
            ],
          },
        },
      ],
    },
  },
};

function eventPage(): EventPage {
  return { events: [{ ...EVENT }], next_cursor: null };
}

function seedHandlers(issue: IssueDetail = ISSUE, event: EventDetail = EVENT) {
  server.use(
    http.get(`${BASE}/issues/:id`, () => HttpResponse.json(issue)),
    http.get(`${BASE}/issues/:id/events`, () => HttpResponse.json(eventPage())),
    http.get(`${BASE}/events/:id`, () => HttpResponse.json(event)),
  );
}

async function renderDetail(queryParams: Params = {}, filters = fakeGlobalFilters()) {
  return render(IssueDetailPage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters(filters)],
    ...startAt(queryParams, [{ path: '', children: [] }]),
    inputs: { id: '1' },
  });
}

describe('IssueDetailPage', () => {
  it('renders the issue header and its latest event stacktrace', async () => {
    seedHandlers();
    await renderDetail();

    expect(await screen.findByRole('heading', { name: /cannot read x/ })).toBeInTheDocument();
    expect(await screen.findByText('checkout')).toBeInTheDocument();
    expect(screen.getAllByText('cart.service.ts').length).toBeGreaterThan(0);
  });

  it('links to the event’s trace with the global filters only', async () => {
    seedHandlers(ISSUE, { ...EVENT, trace_id: 'trace-abc' });
    await renderDetail(
      { status: 'resolved', sort: 'count', query: 'boom' },
      fakeGlobalFilters({ project: [1], range: '7d' }),
    );

    const link = await screen.findByRole('link', { name: /View trace/ });
    expect(link).toHaveAttribute('href', '/traces/trace-abc?project=1&range=7d');
  });

  it('shows a symbolication warning when source maps are missing', async () => {
    seedHandlers(ISSUE, {
      ...EVENT,
      symbolication_status: 'missing_sourcemap',
      data: {
        ...EVENT.data,
        _outpost_symbolication: {
          status: 'missing_sourcemap',
          missing: [{ debug_id: 'abc-123', abs_path: '/dist/main.js' }],
        },
      },
    });
    await renderDetail();

    expect(await screen.findByText(/minified/i)).toBeInTheDocument();
    expect(screen.getByText(/abc-123/)).toBeInTheDocument();
  });

  it('toggles the issue status via the resolve button', async () => {
    let patched: { status: string } | null = null;
    seedHandlers();
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ request }) => {
        patched = (await request.json()) as typeof patched;
        return HttpResponse.json({ ...ISSUE, status: 'resolved' });
      }),
    );
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Resolve' }));

    await waitFor(() => expect(patched).toEqual({ status: 'resolved' }));
    expect(await screen.findByRole('button', { name: 'Unresolve' })).toBeInTheDocument();
  });

  it('ignores the issue and then says how much it is dropping', async () => {
    let patched: { status: string } | null = null;
    seedHandlers();
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ request }) => {
        patched = (await request.json()) as typeof patched;
        return HttpResponse.json({ ...ISSUE, status: 'ignored' });
      }),
    );
    await renderDetail();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Ignore' }));

    await waitFor(() => expect(patched).toEqual({ status: 'ignored' }));
    expect(await screen.findByRole('button', { name: 'Un-ignore' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
    expect(screen.getByText(/Ignored · no events dropped yet/)).toBeInTheDocument();
  });

  it('shows the dropped count of an ignored issue and un-ignores it', async () => {
    let patched: { status: string } | null = null;
    seedHandlers({
      ...ISSUE,
      status: 'ignored',
      ignored_event_count: 1234,
      last_ignored_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    });
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ request }) => {
        patched = (await request.json()) as typeof patched;
        return HttpResponse.json({ ...ISSUE, status: 'unresolved' });
      }),
    );
    await renderDetail();
    const user = userEvent.setup();

    expect(
      await screen.findByText(/Ignored · 1,234 events dropped, last 5m ago/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Un-ignore' }));

    await waitFor(() => expect(patched).toEqual({ status: 'unresolved' }));
    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeInTheDocument();
    expect(screen.queryByText(/events dropped/)).not.toBeInTheDocument();
  });
});
