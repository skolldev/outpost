import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter, Router } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { Project, TraceDetail } from '../../core/models';
import { LEVEL_COLOR } from '../../shared/level-badge';
import { TraceDetailPage } from './trace-detail';

const BASE = '*/api/internal';

const PROJECTS: Project[] = [
  {
    id: 1,
    slug: 'shop-frontend',
    name: 'shop-frontend',
    platform: 'javascript',
    created_at: '2026-06-01T00:00:00Z',
  },
  {
    id: 2,
    slug: 'shop-backend',
    name: 'shop-backend',
    platform: 'java',
    created_at: '2026-06-01T00:00:00Z',
  },
];

const TRACE: TraceDetail = {
  trace_id: 'trace-abc',
  transactions: [
    {
      id: 'txn-fe',
      project_id: 1,
      environment: 'prod',
      release: 'fe@1.0.0',
      trace_id: 'trace-abc',
      span_id: 'fe-root',
      parent_span_id: null,
      name: '/checkout',
      op: 'pageload',
      start_ts: '2026-07-01T00:00:00.000Z',
      end_ts: '2026-07-01T00:00:00.500Z',
      duration_ms: 500,
      status: 'ok',
      data: {},
    },
    {
      id: 'txn-be',
      project_id: 2,
      environment: 'prod',
      release: 'be@1.0.0',
      trace_id: 'trace-abc',
      span_id: 'be-root',
      parent_span_id: 'fe-fetch',
      name: 'GET /api/checkout',
      op: 'http.server',
      start_ts: '2026-07-01T00:00:00.100Z',
      end_ts: '2026-07-01T00:00:00.300Z',
      duration_ms: 200,
      status: 'ok',
      data: {},
    },
  ],
  spans: [
    {
      id: 'span-fetch',
      txn_id: 'txn-fe',
      project_id: 1,
      trace_id: 'trace-abc',
      span_id: 'fe-fetch',
      parent_span_id: 'fe-root',
      op: 'http.client',
      description: 'GET /api/checkout',
      start_ts: '2026-07-01T00:00:00.050Z',
      end_ts: '2026-07-01T00:00:00.320Z',
      duration_ms: 270,
      status: 'ok',
      data: {},
    },
    {
      id: 'span-db',
      txn_id: 'txn-be',
      project_id: 2,
      trace_id: 'trace-abc',
      span_id: 'be-db',
      parent_span_id: 'be-root',
      op: 'db.sql.query',
      description: 'SELECT * FROM orders',
      start_ts: '2026-07-01T00:00:00.120Z',
      end_ts: '2026-07-01T00:00:00.280Z',
      duration_ms: 160,
      status: 'ok',
      data: {},
    },
  ],
  errors: [
    {
      id: 'evt-1',
      project_id: 2,
      issue_id: 7,
      environment: 'prod',
      timestamp: '2026-07-01T00:00:00.250Z',
      span_id: 'be-root',
      level: 'error',
      message: 'order 4711 has no customer',
      exception_type: 'IllegalStateException',
    },
  ],
  logs: [
    {
      id: 'log-1',
      project_id: 2,
      environment: 'prod',
      timestamp: '2026-07-01T00:00:00.200Z',
      trace_id: 'trace-abc',
      span_id: 'be-root',
      level: 'info',
      severity_number: 9,
      body: 'handling checkout',
      attributes: {},
      release: 'be@1.0.0',
    },
  ],
};

const RESOURCE_SPAN = {
  ...TRACE.spans[0],
  id: 'span-res',
  span_id: 'fe-res',
  parent_span_id: 'fe-root',
  op: 'resource.script',
  description: '/assets/main.js',
  start_ts: '2026-07-01T00:00:00.010Z',
  end_ts: '2026-07-01T00:00:00.040Z',
  duration_ms: 30,
};

function selectedRows(): HTMLElement[] {
  return screen.getAllByRole('button', { pressed: true });
}

async function renderTrace(
  trace: TraceDetail | 'notfound' | 'failing' | 'offline' = TRACE,
  queryParams: Params = {},
) {
  server.use(
    http.get(`${BASE}/traces/:id`, () => {
      if (trace === 'notfound') return new HttpResponse(null, { status: 404 });
      if (trace === 'failing') return new HttpResponse(null, { status: 500 });
      if (trace === 'offline') return HttpResponse.error();
      return HttpResponse.json(trace);
    }),
    http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
  );
  return render(TraceDetailPage, {
    providers: [provideHttpClient(), provideRouter([])],
    ...startAt(queryParams, [{ path: '', children: [] }]),
    inputs: { traceId: 'trace-abc' },
  });
}

describe('TraceDetailPage', () => {
  it('renders every transaction and span in the waterfall', async () => {
    await renderTrace();

    expect(await screen.findByText('SELECT * FROM orders')).toBeInTheDocument();
    expect(screen.getAllByText('/checkout').length).toBeGreaterThan(0);
    expect(screen.getAllByText('GET /api/checkout')).toHaveLength(2);
    expect(screen.getAllByText('txn')).toHaveLength(2);
  });

  it('shows a legend with the project names', async () => {
    await renderTrace();

    expect(await screen.findByText('shop-frontend')).toBeInTheDocument();
    expect(await screen.findByText('shop-backend')).toBeInTheDocument();
  });

  it('shows the error count for the trace', async () => {
    await renderTrace();

    expect(await screen.findByText('1 error')).toBeInTheDocument();
  });

  it('opens the span detail panel with a link to the pinned error issue', async () => {
    await renderTrace();
    const user = userEvent.setup();

    await screen.findByText('SELECT * FROM orders');
    const txnRow = screen
      .getAllByText('GET /api/checkout')
      .map((el) => el.closest<HTMLElement>('[role="button"]')!)
      .find((row) => within(row).queryByText('txn'));
    await user.click(txnRow!);

    const issueLink = await screen.findByRole('link', { name: /IllegalStateException/ });
    expect(issueLink).toHaveAttribute('href', expect.stringContaining('/issues/7'));
    const aside = screen.getByRole('complementary');
    expect(within(aside).getByText('shop-backend')).toBeInTheDocument();
  });

  describe('an error link in the span detail panel', () => {
    async function openErrorLink(message: string | null) {
      await renderTrace({ ...TRACE, errors: [{ ...TRACE.errors[0], message }] });
      const user = userEvent.setup();
      await screen.findByText('SELECT * FROM orders');
      const txnRow = screen
        .getAllByText('GET /api/checkout')
        .map((el) => el.closest<HTMLElement>('[role="button"]')!)
        .find((row) => within(row).queryByText('txn'));
      await user.click(txnRow!);
      return screen.findByRole('link', { name: /IllegalStateException/ });
    }

    it('follows the exception type with its message', async () => {
      const link = await openErrorLink('order 4711 has no customer');

      expect(link).toHaveTextContent(/^IllegalStateException — order 4711 has no customer$/);
    });

    it('shows the exception type alone when the error has no message', async () => {
      const link = await openErrorLink(null);

      expect(link).toHaveTextContent(/^IllegalStateException$/);
    });
  });

  it('links to the pinned error issue with the global filters only', async () => {
    await renderTrace(TRACE, {
      project: '2',
      environment: 'prod',
      has_errors: 'true',
      min_duration: '310',
    });
    const user = userEvent.setup();

    await screen.findByText('SELECT * FROM orders');
    const txnRow = screen
      .getAllByText('GET /api/checkout')
      .map((el) => el.closest<HTMLElement>('[role="button"]')!)
      .find((row) => within(row).queryByText('txn'));
    await user.click(txnRow!);

    const issueLink = await screen.findByRole('link', { name: /IllegalStateException/ });
    expect(issueLink).toHaveAttribute('href', '/issues/7?project=2&environment=prod');
  });

  it('hides resource.* spans by default and reveals them via the toggle', async () => {
    const trace: TraceDetail = {
      ...TRACE,
      spans: [
        ...TRACE.spans,
        {
          ...TRACE.spans[0],
          id: 'span-res',
          span_id: 'fe-res',
          parent_span_id: 'fe-root',
          op: 'resource.script',
          description: '/assets/main.js',
          start_ts: '2026-07-01T00:00:00.010Z',
          end_ts: '2026-07-01T00:00:00.040Z',
          duration_ms: 30,
        },
      ],
    };
    await renderTrace(trace);
    const user = userEvent.setup();

    await screen.findByText('SELECT * FROM orders');
    expect(screen.queryByText('/assets/main.js')).not.toBeInTheDocument();
    expect(screen.getByText('Hide resource spans (1)')).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: /resource/i }));

    expect(await screen.findByText('/assets/main.js')).toBeInTheDocument();
  });

  it('shows a not-found state when the trace is unknown', async () => {
    await renderTrace('notfound');

    expect(await screen.findByText('Trace not found.')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this trace.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('reports a failed load instead of not-found, and loads the trace on Try again', async () => {
    await renderTrace('failing');
    const user = userEvent.setup();

    expect(await screen.findByText('Couldn’t load this trace.')).toBeInTheDocument();
    expect(screen.queryByText('Trace not found.')).not.toBeInTheDocument();
    const retried = held();
    server.use(
      http.get(`${BASE}/traces/:id`, () => retried.answer(() => HttpResponse.json(TRACE))),
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await retried.requested;
    expect(await screen.findByText('Loading trace…')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this trace.')).not.toBeInTheDocument();
    retried.release();

    await retried.answered;
    expect(await screen.findByRole('heading', { name: '/checkout' })).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this trace.')).not.toBeInTheDocument();
  });

  it('reports a network failure as a failed load', async () => {
    await renderTrace('offline');

    expect(await screen.findByText('Couldn’t load this trace.')).toBeInTheDocument();
  });

  it('places log markers on the timeline for a trace with no transactions or spans', async () => {
    const trace: TraceDetail = {
      trace_id: 'trace-abc',
      transactions: [],
      spans: [],
      errors: [{ ...TRACE.errors[0], timestamp: '2026-07-07T16:05:00.000Z' }],
      logs: [
        { ...TRACE.logs[0], id: 'log-a', timestamp: '2026-07-07T16:04:05.544Z', body: 'first log' },
        { ...TRACE.logs[0], id: 'log-b', timestamp: '2026-07-07T16:05:48.745Z', body: 'last log' },
      ],
    };
    const view = await renderTrace(trace);

    await screen.findByText('Logs (2)');
    const markers = view.fixture.componentInstance.logMarkers();
    expect(markers).toHaveLength(2);
    expect(markers[0].leftPct).toBeCloseTo(0, 1);
    expect(markers[1].leftPct).toBeCloseTo(100, 1);
  });

  it('colours each log marker by its level, keeping trace apart from debug', async () => {
    const trace: TraceDetail = {
      ...TRACE,
      logs: ['trace', 'debug', 'fatal'].map((level, i) => ({
        ...TRACE.logs[0],
        id: `log-${level}`,
        level,
        body: `${level} log`,
        timestamp: `2026-07-01T00:00:00.${200 + i * 100}Z`,
      })),
    };
    await renderTrace(trace);

    const fill = async (level: string) =>
      (await screen.findByRole('button', { name: `Log: ${level} log` })).getAttribute('style');

    expect(await fill('trace')).toContain(LEVEL_COLOR.trace);
    expect(await fill('debug')).toContain(LEVEL_COLOR.debug);
    expect(await fill('fatal')).toContain(LEVEL_COLOR.fatal);
  });

  describe('the span in the URL', () => {
    it('selects that row and opens its detail', async () => {
      await renderTrace(TRACE, { span: 'be-db' });

      const aside = await screen.findByRole('complementary');
      expect(
        within(aside).getByRole('heading', { name: 'SELECT * FROM orders' }),
      ).toBeInTheDocument();
      expect(selectedRows()).toHaveLength(1);
      expect(within(selectedRows()[0]).getByText('SELECT * FROM orders')).toBeInTheDocument();
      expect(screen.queryByText(/isn’t among the spans received/)).not.toBeInTheDocument();
    });

    it('selects a transaction the URL names by its span', async () => {
      await renderTrace(TRACE, { span: 'fe-root' });

      const aside = await screen.findByRole('complementary');
      expect(within(aside).getByRole('heading', { name: '/checkout' })).toBeInTheDocument();
      expect(screen.queryByText(/isn’t among the spans received/)).not.toBeInTheDocument();
    });

    it('reveals a resource span the toggle would hide', async () => {
      await renderTrace({ ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN] }, { span: 'fe-res' });

      const aside = await screen.findByRole('complementary');
      expect(within(aside).getByRole('heading', { name: '/assets/main.js' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: /resource/i })).not.toBeChecked();
    });

    it('says so when that span was not received, and selects nothing', async () => {
      await renderTrace(TRACE, { span: 'never-arrived' });

      expect(
        await screen.findByText(/isn’t among the spans received for this trace/),
      ).toHaveTextContent('Span never-arrived isn’t among the spans received for this trace.');
      expect(screen.queryByRole('button', { pressed: true })).not.toBeInTheDocument();
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });

    it('is written when a row is selected and cleared when it is closed', async () => {
      await renderTrace(TRACE, { project: '2' });
      const user = userEvent.setup();
      const router = TestBed.inject(Router);

      await user.click(
        (await screen.findByText('SELECT * FROM orders')).closest<HTMLElement>('[role="button"]')!,
      );
      await waitFor(() => expect(router.url).toBe('/?project=2&span=be-db'));

      await user.click(
        within(screen.getByRole('complementary')).getByRole('button', { name: 'Close' }),
      );
      await waitFor(() => expect(router.url).toBe('/?project=2'));
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });

    it('is cleared when hiding resource spans hides the selected one', async () => {
      await renderTrace({ ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN] }, { span: 'fe-res' });
      const user = userEvent.setup();
      const router = TestBed.inject(Router);

      await screen.findByRole('complementary');
      await user.click(screen.getByRole('switch', { name: /resource/i }));

      await waitFor(() => expect(router.url).toBe('/'));
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });
  });
});
