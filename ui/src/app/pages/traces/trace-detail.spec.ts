import { provideHttpClient } from '@angular/common/http';
import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter, Router } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { Project, TraceDetail, TraceTransaction } from '../../core/models';
import { Feedback } from '../../core/feedback';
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

const NO_ERRORS: TraceDetail = { ...TRACE, errors: [] };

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
  return screen.getAllByRole('row', { selected: true });
}

function spanRow(name: RegExp): HTMLElement {
  return within(screen.getByRole('treegrid', { name: 'Spans' })).getByRole('row', { name });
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
    await renderTrace(NO_ERRORS);

    expect(await screen.findByText('SELECT * FROM orders')).toBeInTheDocument();
    expect(screen.getAllByText('/checkout').length).toBeGreaterThan(0);
    expect(screen.getAllByText('GET /api/checkout')).toHaveLength(2);
    expect(screen.getAllByText('txn')).toHaveLength(2);
  });

  it('shows a legend with the project names', async () => {
    await renderTrace(NO_ERRORS);

    expect(await screen.findByText('shop-frontend')).toBeInTheDocument();
    expect(await screen.findByText('shop-backend')).toBeInTheDocument();
  });

  it('names the browser tab after the trace’s first transaction', async () => {
    document.title = 'Outpost';
    await renderTrace();
    await screen.findByRole('treegrid', { name: 'Spans' });

    expect(document.title).toBe('/checkout · Trace · Outpost');
  });

  it('copies the trace ID in one action, then offers the copy again', async () => {
    await renderTrace();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Copy trace ID' }));

    expect(await navigator.clipboard.readText()).toBe('trace-abc');
    expect(screen.getByRole('button', { name: 'Trace ID copied' })).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Copy trace ID' }, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it('keeps showing the copy for its full time after a second copy', async () => {
    await renderTrace();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Copy trace ID' }));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await user.click(screen.getByRole('button', { name: 'Trace ID copied' }));
    await new Promise((resolve) => setTimeout(resolve, 800));

    expect(screen.getByRole('button', { name: 'Trace ID copied' })).toBeInTheDocument();
  });

  it('says so when the trace ID could not be copied', async () => {
    await renderTrace();
    const user = userEvent.setup();
    const error = vi.spyOn(TestBed.inject(Feedback), 'error').mockImplementation(() => undefined);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

    await user.click(await screen.findByRole('button', { name: 'Copy trace ID' }));

    await waitFor(() => expect(error).toHaveBeenCalledWith('Couldn’t copy the trace ID.'));
    expect(screen.getByRole('button', { name: 'Copy trace ID' })).toBeInTheDocument();
  });

  it('labels the span details in words, timing the start from the trace start', async () => {
    await renderTrace(TRACE, { span: 'be-db' });
    const panel = within(await screen.findByRole('complementary'));

    const terms = panel.getAllByRole('term').map((term) => term.textContent?.trim());
    expect(terms).toEqual([
      'Type',
      'Operation',
      'Duration',
      'Starts at',
      'Status',
      'Project',
      'Span ID',
    ]);
    const values = panel.getAllByRole('definition').map((value) => value.textContent?.trim());
    expect(values.slice(0, 4)).toEqual([
      'Span',
      'db.sql.query',
      '160ms',
      '+120ms from trace start',
    ]);
  });

  it('gathers log records close together in time into one marker that lists them all', async () => {
    const trace: TraceDetail = {
      ...TRACE,
      logs: [
        { ...TRACE.logs[0], id: 'log-a', body: 'first', timestamp: '2026-07-01T00:00:00.200Z' },
        {
          ...TRACE.logs[0],
          id: 'log-b',
          level: 'error',
          body: 'second',
          timestamp: '2026-07-01T00:00:00.204Z',
        },
        { ...TRACE.logs[0], id: 'log-c', body: 'later', timestamp: '2026-07-01T00:00:00.400Z' },
      ],
    };
    await renderTrace(trace);
    const user = userEvent.setup();

    const cluster = await screen.findByRole('button', {
      name: '2 log records from +200ms to +204ms',
    });
    expect(screen.getByRole('button', { name: 'Log: later' })).toBeInTheDocument();
    expect(cluster.style.left).toBe('40%');
    expect(cluster.querySelector('span')!.getAttribute('style')).toContain(LEVEL_COLOR.error);
    expect(cluster).toHaveTextContent('2');
    await user.click(cluster);

    expect(await screen.findByText('first')).toBeInTheDocument();
    expect(screen.getByText('second')).toBeInTheDocument();
    expect(screen.getByText('+204ms')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Open in Logs →' })).toHaveLength(2);
  });

  it('keeps a log marker at the end of the timeline inside it, with its count before the dot', async () => {
    const at = (id: string, ms: number) => ({
      ...TRACE.logs[0],
      id,
      timestamp: `2026-07-01T00:00:00.${String(ms).padStart(3, '0')}Z`,
    });
    await renderTrace({ ...TRACE, logs: [at('log-a', 494), at('log-b', 500), at('log-c', 0)] });

    const cluster = await screen.findByRole('button', { name: /^2 log records/ });
    expect(cluster.style.left).toBe('');
    expect(parseFloat(cluster.style.right)).toBeCloseTo(1.2);
    expect(cluster).toHaveClass('flex-row-reverse');
    const start = screen.getByRole('button', { name: 'Log: handling checkout' });
    expect(start.style.left).toBe('0%');
    expect(start).not.toHaveClass('flex-row-reverse');
  });

  it('colours a group of log records by its most severe record, wherever it sits', async () => {
    await renderTrace({
      ...TRACE,
      logs: [
        { ...TRACE.logs[0], id: 'log-a', level: 'error', timestamp: '2026-07-01T00:00:00.200Z' },
        { ...TRACE.logs[0], id: 'log-b', level: 'info', timestamp: '2026-07-01T00:00:00.201Z' },
      ],
    });

    const cluster = await screen.findByRole('button', { name: /^2 log records/ });
    expect(cluster.querySelector('span')!.getAttribute('style')).toContain(LEVEL_COLOR.error);
  });

  it('names a group of log records at one moment by that moment', async () => {
    await renderTrace({
      ...TRACE,
      logs: [TRACE.logs[0], { ...TRACE.logs[0], id: 'log-2', body: 'again' }],
    });

    expect(
      await screen.findByRole('button', { name: '2 log records at +200ms' }),
    ).toBeInTheDocument();
  });

  it('shows a log record’s time in the popover as a local time', async () => {
    await renderTrace();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Log: handling checkout' }));

    expect(await screen.findByText('Jul 1, 2026, 05:30:00.200')).toBeInTheDocument();
  });

  it('shows the error count for the trace', async () => {
    await renderTrace();

    expect(await screen.findByText('1 error')).toHaveAttribute('data-variant', 'error');
  });

  it('leads back to the list with the filters but without the selected span', async () => {
    await renderTrace(TRACE, { project: '2', span: 'be-db' });

    await screen.findByRole('complementary');
    expect(screen.getByRole('link', { name: '← Traces' })).toHaveAttribute(
      'href',
      '/traces?project=2',
    );
  });

  it('leads back to the list without the span when the trace is not found', async () => {
    await renderTrace('notfound', { project: '2', span: 'be-db' });

    expect(await screen.findByRole('link', { name: '← Back to traces' })).toHaveAttribute(
      'href',
      '/traces?project=2',
    );
  });

  it('hides resource spans from the toggle’s label text', async () => {
    await renderTrace({ ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN] });
    const user = userEvent.setup();

    await screen.findByText('SELECT * FROM orders');
    expect(screen.queryByText('/assets/main.js')).not.toBeInTheDocument();

    await user.click(screen.getByText('Hide resource spans (1)'));

    expect(await screen.findByText('/assets/main.js')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Hide resource spans (1)' })).not.toBeChecked();
  });

  describe('the header numbers, which match the Traces list', () => {
    it('show the root transaction’s received duration and the spans received, not the transactions', async () => {
      await renderTrace();

      expect(
        await screen.findByTitle('Duration received for the root transaction, /checkout.'),
      ).toHaveTextContent(/^500ms$/);
      expect(screen.getByText('2 spans')).toBeInTheDocument();
    });

    it('label the root and the window when telemetry outside the root widens the timeline', async () => {
      await renderTrace({
        ...TRACE,
        logs: [
          ...TRACE.logs,
          { ...TRACE.logs[0], id: 'log-late', timestamp: '2026-07-01T00:00:01.700Z' },
        ],
      });

      expect(await screen.findByText('500ms root · 1.70s window')).toHaveAttribute(
        'title',
        'Duration received for the root transaction, /checkout. Window: from the first to the last transaction, span, error or log record received for this trace.',
      );
    });

    const transaction = (
      id: string,
      name: string,
      start_ts: string,
      duration_ms: number,
      parent_span_id: string | null = null,
    ): TraceTransaction => ({
      ...TRACE.transactions[0],
      id,
      span_id: `${id}-span`,
      parent_span_id,
      name,
      start_ts,
      duration_ms,
    });

    describe.each([
      {
        rule: 'a parentless transaction before an earlier child',
        root: transaction('txn-root', '/root', '2026-07-01T00:00:00.000Z', 300),
        other: transaction('txn-child', '/child', '2026-06-30T23:59:59.000Z', 400, 'elsewhere'),
      },
      {
        rule: 'the earliest of two parentless transactions',
        root: transaction('txn-zz', '/root', '2026-07-01T00:00:00.000Z', 300),
        other: transaction('txn-aa', '/later', '2026-07-01T00:00:00.100Z', 400),
      },
      {
        rule: 'the lower id when two start together',
        root: transaction('txn-aa', '/root', '2026-07-01T00:00:00.000Z', 300),
        other: transaction('txn-zz', '/twin', '2026-07-01T00:00:00.000Z', 400),
      },
      {
        rule: 'the lower id when two start on the same whole second',
        root: transaction('txn-aa', '/root', '2026-07-01T00:00:00Z', 300),
        other: transaction('txn-zz', '/twin', '2026-07-01T00:00:00Z', 400),
      },
      {
        rule: 'the earlier microsecond within one millisecond',
        root: transaction('txn-zz', '/root', '2026-07-01T00:00:00.000100Z', 300),
        other: transaction('txn-aa', '/later', '2026-07-01T00:00:00.000900Z', 400),
      },
      {
        rule: 'a sub-millisecond start before a later millisecond',
        root: transaction('txn-zz', '/root', '2026-07-01T00:00:00.000900Z', 300),
        other: transaction('txn-aa', '/later', '2026-07-01T00:00:00.100000Z', 400),
      },
      {
        rule: 'the earlier start across a second boundary',
        root: transaction('txn-zz', '/root', '2026-07-01T00:00:00.900Z', 300),
        other: transaction('txn-aa', '/later', '2026-07-01T00:00:01.100Z', 400),
      },
    ])('take as root $rule, as the list does', ({ root, other }) => {
      it.each([
        ['root first', [root, other]],
        ['root last', [other, root]],
      ])('with the %s', async (_, transactions) => {
        await renderTrace({ ...TRACE, transactions });

        expect(
          await screen.findByTitle(/^Duration received for the root transaction, \/root\./),
        ).toHaveTextContent(/^300ms/);
      });
    });

    it('report only the window when no transaction was received', async () => {
      await renderTrace({ ...TRACE, transactions: [], spans: [TRACE.spans[0]] });

      expect(await screen.findByText('270ms window')).toHaveAttribute(
        'title',
        'Window: from the first to the last transaction, span, error or log record received for this trace.',
      );
      expect(screen.getByText('1 span')).toBeInTheDocument();
    });

    it('leave out of the hidden count a resource span drawn as its transaction', async () => {
      const sameAsTransaction = { ...RESOURCE_SPAN, id: 'span-dup', span_id: 'be-root' };
      await renderTrace({ ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN, sameAsTransaction] });

      expect(await screen.findByText('4 spans (1 hidden)')).toBeInTheDocument();
    });

    it('count hidden resource spans and drop the note once they are shown', async () => {
      await renderTrace({ ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN] });
      const user = userEvent.setup();

      expect(await screen.findByText('3 spans (1 hidden)')).toBeInTheDocument();
      await user.click(screen.getByRole('switch', { name: /^Hide resource spans/ }));
      expect(await screen.findByText('3 spans')).toBeInTheDocument();
    });
  });

  it('opens the span detail panel with a link to the pinned error issue', async () => {
    await renderTrace(TRACE, { span: 'be-root' });

    const aside = await screen.findByRole('complementary');
    const issueLink = within(aside).getByRole('link', { name: /IllegalStateException/ });
    expect(issueLink).toHaveAttribute('href', expect.stringContaining('/issues/7'));
    expect(within(aside).getByText('shop-backend')).toBeInTheDocument();
  });

  describe('an error link in the span detail panel', () => {
    async function openErrorLink(message: string | null) {
      await renderTrace(
        { ...TRACE, errors: [{ ...TRACE.errors[0], message }] },
        { span: 'be-root' },
      );
      const aside = await screen.findByRole('complementary');
      return within(aside).getByRole('link', { name: /IllegalStateException/ });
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

  it('links to the pinned error’s event with the global filters only', async () => {
    await renderTrace(TRACE, {
      project: '2',
      environment: 'prod',
      has_errors: 'true',
      min_duration: '310',
      span: 'be-root',
    });

    const aside = await screen.findByRole('complementary');
    const issueLink = within(aside).getByRole('link', { name: /IllegalStateException/ });
    expect(issueLink).toHaveAttribute('href', '/issues/7?project=2&environment=prod&event=evt-1');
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

  it('keeps showing the trace it moved to when the previous trace answers late', async () => {
    const cart: TraceDetail = {
      ...NO_ERRORS,
      trace_id: 'trace-cart',
      transactions: [{ ...TRACE.transactions[0], name: '/cart' }, TRACE.transactions[1]],
    };
    const late = held();
    server.use(
      http.get(`${BASE}/traces/:id`, ({ params }) =>
        params['id'] === 'trace-abc'
          ? late.answer(() => HttpResponse.json(TRACE))
          : HttpResponse.json(cart),
      ),
      http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
    );
    const view = await render(TraceDetailPage, {
      providers: [provideHttpClient(), provideRouter([])],
      ...startAt({}, [{ path: '', children: [] }]),
      inputs: { traceId: 'trace-abc' },
    });
    await late.requested;

    await view.rerender({ inputs: { traceId: 'trace-cart' }, partialUpdate: true });
    expect(await screen.findByRole('heading', { name: '/cart' })).toBeInTheDocument();
    late.release();

    await late.answered;
    expect(screen.getByRole('heading', { name: '/cart' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '/checkout' })).not.toBeInTheDocument();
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
      (await screen.findByRole('button', { name: `Log: ${level} log` }))
        .querySelector('span')!
        .getAttribute('style');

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
      expect(screen.queryByRole('row', { selected: true })).not.toBeInTheDocument();
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });

    it('is written when a row is selected and cleared when it is closed', async () => {
      await renderTrace(TRACE, { project: '2' });
      const user = userEvent.setup();
      const router = TestBed.inject(Router);

      await user.click(
        (await screen.findByText('SELECT * FROM orders')).closest<HTMLElement>('[role="row"]')!,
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
  describe('context row', () => {
    it('shows the environment of the trace once', async () => {
      await renderTrace();

      await screen.findByText('SELECT * FROM orders');
      const badges = document.querySelectorAll('[data-environment]');
      expect([...badges].map((badge) => badge.textContent?.trim())).toEqual(['prod']);
    });

    it('links each release to its Release page, scoped to its project', async () => {
      await renderTrace(TRACE, { environment: 'prod' });

      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).getByRole('link', { name: /fe@1\.0\.0/ })).toHaveAttribute(
        'href',
        '/releases?environment=prod&project=1&release=fe@1.0.0',
      );
      expect(within(related).getByRole('link', { name: /be@1\.0\.0/ })).toHaveAttribute(
        'href',
        '/releases?environment=prod&project=2&release=be@1.0.0',
      );
    });

    it('lists a release shared by two transactions of one project once', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          TRACE.transactions[0],
          { ...TRACE.transactions[1], project_id: 1, release: 'fe@1.0.0' },
        ],
      };
      await renderTrace(trace);

      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).getAllByRole('link', { name: /Release/ })).toHaveLength(1);
    });

    it('omits a release for transactions that carry none', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: TRACE.transactions.map((txn) => ({ ...txn, release: null })),
      };
      await renderTrace(trace);

      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).queryByRole('link', { name: /Release/ })).not.toBeInTheDocument();
    });

    it("links to the trace's log records on the Logs page", async () => {
      await renderTrace(TRACE, { project: '1' });

      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).getByRole('link', { name: 'View 1 log →' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc&range=all',
      );
    });

    it('counts several log records in the link', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        logs: [TRACE.logs[0], { ...TRACE.logs[0], id: 'log-2' }],
      };
      await renderTrace(trace);

      expect(await screen.findByRole('link', { name: 'View 2 logs →' })).toBeInTheDocument();
    });

    it('says when no log records arrived for the trace', async () => {
      await renderTrace({ ...TRACE, logs: [] });

      expect(await screen.findByText('No log records arrived for this trace.')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /View \d+ log/ })).not.toBeInTheDocument();
    });
  });

  it('places a log marker at its offset and shows that offset in its popover', async () => {
    await renderTrace();
    const user = userEvent.setup();

    const marker = await screen.findByRole('button', { name: 'Log: handling checkout' });
    expect(marker.style.left).toBe('40%');
    await user.click(marker);

    expect(await screen.findByText('+200ms')).toBeInTheDocument();
  });

  it("opens a log marker's record in context on the Logs page", async () => {
    await renderTrace(TRACE, { project: '2' });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Log: handling checkout' }));

    expect(await screen.findByRole('link', { name: 'Open in Logs →' })).toHaveAttribute(
      'href',
      '/logs?environment=prod&context=log-1&at=2026-07-01T00:00:00.200Z',
    );
  });

  describe('time axis', () => {
    function tickLabels(): string[] {
      const axis = document.querySelector('[data-time-axis]')!;
      return [...axis.querySelectorAll('[data-tick]')].map((tick) => tick.textContent!.trim());
    }

    it('marks the waterfall in even steps from the trace start', async () => {
      await renderTrace();

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(['0', '100ms', '200ms', '300ms', '400ms']);
    });

    it('places each tick at its share of the trace duration', async () => {
      await renderTrace();

      await screen.findByText('SELECT * FROM orders');
      const lefts = [...document.querySelectorAll<HTMLElement>('[data-time-axis] [data-tick]')].map(
        (tick) => tick.style.left,
      );
      expect(lefts).toEqual(['0%', '20%', '40%', '60%', '80%']);
    });

    it('keeps to at most five ticks and leaves no label at the very end', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          { ...TRACE.transactions[0], end_ts: '2026-07-01T00:00:01.000Z', duration_ms: 1000 },
          TRACE.transactions[1],
        ],
      };
      await renderTrace(trace);

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(['0', '200ms', '400ms', '600ms', '800ms']);
    });

    it('steps in whole seconds for a long trace', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          { ...TRACE.transactions[0], end_ts: '2026-07-01T00:00:09.000Z', duration_ms: 9000 },
          TRACE.transactions[1],
        ],
      };
      await renderTrace(trace);

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(['0', '2s', '4s', '6s', '8s']);
    });
    it('steps in minutes for a trace longer than a few minutes', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          { ...TRACE.transactions[0], end_ts: '2026-07-01T00:12:00.000Z', duration_ms: 720_000 },
          TRACE.transactions[1],
        ],
      };
      await renderTrace(trace);

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(['0', '5m', '10m']);
    });

    it('marks only the start of a trace that took no measurable time', async () => {
      const at = '2026-07-01T00:00:00.000Z';
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [{ ...TRACE.transactions[0], start_ts: at, end_ts: at, duration_ms: 0 }],
        spans: [],
        errors: [],
        logs: [],
      };
      await renderTrace(trace);

      await screen.findAllByText('/checkout');
      expect(tickLabels()).toEqual(['0']);
    });

    it('labels fractional seconds without trailing zeros', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          { ...TRACE.transactions[0], end_ts: '2026-07-01T00:00:02.400Z', duration_ms: 2400 },
          TRACE.transactions[1],
        ],
      };
      await renderTrace(trace);

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(['0', '500ms', '1s', '1.5s', '2s']);
    });

    it.each([
      [20_000, ['0', '5s', '10s', '15s']],
      [40_000, ['0', '10s', '20s', '30s']],
      [60_000, ['0', '15s', '30s', '45s']],
      [100_000, ['0', '30s', '1m', '1.5m']],
      [480_000, ['0', '2m', '4m', '6m']],
      [2_400_000, ['0', '10m', '20m', '30m']],
      [3_600_000, ['0', '15m', '30m', '45m']],
      [7_200_000, ['0', '30m', '1h', '1.5h']],
      [28_800_000, ['0', '2h', '4h', '6h']],
      [43_200_000, ['0', '6h']],
      [172_800_000, ['0', '12h', '24h', '36h']],
      [604_800_000, ['0', '48h', '96h', '144h']],
    ])('picks a round step for a %i ms trace', async (durationMs, labels) => {
      const start = Date.parse(TRACE.transactions[0].start_ts);
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          {
            ...TRACE.transactions[0],
            end_ts: new Date(start + durationMs).toISOString(),
            duration_ms: durationMs,
          },
          TRACE.transactions[1],
        ],
      };
      await renderTrace(trace);

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(labels);
    });

    it('steps in hours for a trace that ran for hours', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          { ...TRACE.transactions[0], end_ts: '2026-07-01T03:00:00.000Z', duration_ms: 10_800_000 },
          TRACE.transactions[1],
        ],
      };
      await renderTrace(trace);

      await screen.findByText('SELECT * FROM orders');
      expect(tickLabels()).toEqual(['0', '1h', '2h']);
    });
  });

  describe('error markers', () => {
    function unlinkedLane(): HTMLElement | null {
      return screen.queryByRole('region', { name: /^Errors not linked to a span/ });
    }

    it('places a marker at the time the error happened, not at the end of its span', async () => {
      const view = await renderTrace();

      await screen.findByRole('treegrid', { name: 'Spans' });
      const row = view.fixture.componentInstance.rows().find((r) => r.key === 'be-root')!;
      expect(row.errorMarkers.map((marker) => marker.leftPct)).toEqual([50]);
      expect(row.errorMarkers[0].markerLeft).toBe(
        'clamp(0px, calc(50% - 0.5rem / 2), calc(100% - 0.5rem))',
      );
      expect(
        spanRow(/^Transaction GET \/api\/checkout/).querySelectorAll('[data-error-marker]'),
      ).toHaveLength(1);
    });

    it('keeps a marker at the very end of the window inside the timeline', async () => {
      const view = await renderTrace({
        ...TRACE,
        errors: [{ ...TRACE.errors[0], timestamp: '2026-07-01T00:00:00.500Z' }],
      });

      await screen.findByRole('treegrid', { name: 'Spans' });
      const row = view.fixture.componentInstance.rows().find((r) => r.key === 'be-root')!;
      expect(row.errorMarkers.map((marker) => marker.leftPct)).toEqual([100]);
      expect(row.errorMarkers[0].markerLeft).toBe(
        'clamp(0px, calc(100% - 0.5rem / 2), calc(100% - 0.5rem))',
      );
    });

    it('names each error on a span with its message and time for screen readers', async () => {
      await renderTrace();

      expect(await screen.findByRole('row', { name: /IllegalStateException/ })).toBe(
        spanRow(/^Transaction GET \/api\/checkout/),
      );
      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveAccessibleName(
        expect.stringContaining(
          '1 error: IllegalStateException: order 4711 has no customer at +250ms',
        ),
      );
    });

    it('titles a span row’s marker with the error alone', async () => {
      await renderTrace();

      await screen.findByRole('treegrid', { name: 'Spans' });
      expect(
        spanRow(/^Transaction GET \/api\/checkout/).querySelector('[data-error-marker]'),
      ).toHaveAttribute('title', 'IllegalStateException: order 4711 has no customer at +250ms');
    });

    it('names every error on a span with more than one', async () => {
      await renderTrace({
        ...TRACE,
        errors: [
          TRACE.errors[0],
          {
            ...TRACE.errors[0],
            id: 'evt-2',
            timestamp: '2026-07-01T00:00:00.150Z',
            exception_type: 'TimeoutError',
            message: null,
          },
        ],
      });

      await screen.findByRole('treegrid', { name: 'Spans' });
      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveAccessibleName(
        expect.stringContaining(
          '2 errors: IllegalStateException: order 4711 has no customer at +250ms; TimeoutError at +150ms',
        ),
      );
    });

    it('draws no lane for unlinked errors when every error has a received span', async () => {
      await renderTrace();

      await screen.findByRole('treegrid', { name: 'Spans' });
      expect(unlinkedLane()).not.toBeInTheDocument();
    });

    it('puts an error with no span in its own lane instead of on the root span', async () => {
      const view = await renderTrace(
        {
          ...TRACE,
          errors: [{ ...TRACE.errors[0], span_id: null, message: null, exception_type: null }],
        },
        { project: '2', has_errors: 'true' },
      );

      const lane = await screen.findByRole('region', { name: 'Errors not linked to a span (1)' });
      const link = within(lane).getByRole('link', { name: 'Error at +250ms' });
      expect(link).toHaveAttribute('href', '/issues/7?project=2');
      expect(view.fixture.componentInstance.unlinkedErrors()[0].hitAreaLeft).toBe(
        'clamp(0px, calc(50% - 1.5rem / 2), calc(100% - 1.5rem))',
      );
      for (const row of within(screen.getByRole('treegrid')).getAllByRole('row')) {
        expect(row).not.toHaveAccessibleName(expect.stringContaining('error'));
        expect(row.querySelector('[data-error-marker]')).toBeNull();
      }
    });

    it('names the span an unlinked error points at when that span wasn’t received', async () => {
      await renderTrace({
        ...TRACE,
        errors: [
          {
            ...TRACE.errors[0],
            id: 'evt-late',
            span_id: 'gone',
            timestamp: '2026-07-01T00:00:00.400Z',
          },
          {
            ...TRACE.errors[0],
            id: 'evt-early',
            span_id: null,
            timestamp: '2026-07-01T00:00:00.100Z',
          },
        ],
      });

      const lane = await screen.findByRole('region', { name: 'Errors not linked to a span (2)' });
      expect(
        within(lane)
          .getAllByRole('link')
          .map((link) => link.getAttribute('aria-label')),
      ).toEqual([
        'IllegalStateException: order 4711 has no customer at +100ms',
        'IllegalStateException: order 4711 has no customer at +400ms, on span gone, which wasn’t received',
      ]);
    });

    it('moves through the unlinked errors with the arrow keys from a single tab stop', async () => {
      await renderTrace({
        ...TRACE,
        errors: [
          { ...TRACE.errors[0], id: 'evt-a', span_id: null, timestamp: '2026-07-01T00:00:00.100Z' },
          { ...TRACE.errors[0], id: 'evt-b', span_id: null, timestamp: '2026-07-01T00:00:00.200Z' },
          { ...TRACE.errors[0], id: 'evt-c', span_id: null, timestamp: '2026-07-01T00:00:00.300Z' },
        ],
      });
      const user = userEvent.setup();

      const lane = await screen.findByRole('region', { name: /^Errors not linked to a span/ });
      const [first, second, third] = within(lane).getAllByRole('link');
      expect([first, second, third].map((link) => link.tabIndex)).toEqual([0, -1, -1]);
      spanRow(/^Transaction \/checkout/).focus();
      await user.tab();
      expect(first).toHaveFocus();

      await user.keyboard('{ArrowRight}');
      expect(second).toHaveFocus();
      await user.keyboard('{End}');
      expect(third).toHaveFocus();
      await user.keyboard('{ArrowRight}');
      expect(third).toHaveFocus();
      await user.keyboard('{ArrowLeft}');
      expect(second).toHaveFocus();
      await user.keyboard('{Home}');
      expect(first).toHaveFocus();
      await user.keyboard('{ArrowLeft}');
      expect(first).toHaveFocus();
      await user.keyboard('{ArrowRight}');
      expect([first, second, third].map((link) => link.tabIndex)).toEqual([-1, 0, -1]);
    });

    it('ignores modified arrow keys and leaves other keys to the browser in the lane', async () => {
      await renderTrace({
        ...TRACE,
        errors: [
          { ...TRACE.errors[0], id: 'evt-a', span_id: null },
          { ...TRACE.errors[0], id: 'evt-b', span_id: null, timestamp: '2026-07-01T00:00:00.300Z' },
        ],
      });
      const user = userEvent.setup();
      const lane = await screen.findByRole('region', { name: /^Errors not linked to a span/ });
      const [first, second] = within(lane).getAllByRole('link');
      first.focus();

      for (const modifier of ['Alt', 'Control', 'Meta', 'Shift']) {
        await user.keyboard(`{${modifier}>}{ArrowRight}{/${modifier}}`);
        expect(first).toHaveFocus();
      }
      await user.tab();
      expect(first).not.toHaveFocus();
      expect([first, second].map((link) => link.tabIndex)).toEqual([0, -1]);
    });

    it('keeps one unlinked error in the tab order when the lane shrinks', async () => {
      await renderTrace(
        {
          ...TRACE,
          spans: [...TRACE.spans, RESOURCE_SPAN],
          errors: [
            {
              ...TRACE.errors[0],
              id: 'evt-a',
              span_id: null,
              timestamp: '2026-07-01T00:00:00.100Z',
            },
            { ...TRACE.errors[0], id: 'evt-b', span_id: 'fe-res' },
            {
              ...TRACE.errors[0],
              id: 'evt-c',
              span_id: 'fe-res',
              timestamp: '2026-07-01T00:00:00.300Z',
            },
          ],
        },
        { span: 'fe-fetch' },
      );
      const user = userEvent.setup();
      const lane = await screen.findByRole('region', { name: 'Errors not on a shown span (3)' });
      within(lane).getAllByRole('link')[0].focus();
      await user.keyboard('{End}');

      await user.click(screen.getByRole('switch', { name: /resource/i }));

      const remaining = await screen.findByRole('region', {
        name: 'Errors not linked to a span (1)',
      });
      expect(within(remaining).getByRole('link').tabIndex).toBe(0);
    });

    it('lists an error on a hidden resource span in the lane until resource spans are shown', async () => {
      await renderTrace(
        {
          ...TRACE,
          spans: [...TRACE.spans, RESOURCE_SPAN],
          errors: [{ ...TRACE.errors[0], span_id: 'fe-res' }],
        },
        { span: 'fe-fetch' },
      );
      const user = userEvent.setup();

      const lane = await screen.findByRole('region', { name: 'Errors not on a shown span (1)' });
      expect(within(lane).getByRole('link')).toHaveAccessibleName(
        'IllegalStateException: order 4711 has no customer at +250ms, on resource span fe-res, hidden with resource spans',
      );

      await user.click(screen.getByRole('switch', { name: /resource/i }));

      expect(await screen.findByRole('row', { name: /IllegalStateException/ })).toBe(
        spanRow(/\/assets\/main\.js/),
      );
      expect(screen.queryByRole('region', { name: /^Errors not/ })).not.toBeInTheDocument();
    });
  });

  describe('the waterfall as a tree', () => {
    async function renderTree(queryParams: Params = {}, trace: TraceDetail = NO_ERRORS) {
      await renderTrace(trace, queryParams);
      await screen.findByRole('treegrid', { name: 'Spans' });
      return userEvent.setup();
    }

    it('exposes each span as a row at its depth, with its expanded state', async () => {
      await renderTree();

      const rows = within(screen.getByRole('treegrid', { name: 'Spans' })).getAllByRole('row');
      expect(rows.map((row) => row.getAttribute('aria-level'))).toEqual(['1', '2', '3', '4']);
      expect(spanRow(/^Transaction \/checkout/)).toHaveAttribute('aria-expanded', 'true');
      expect(spanRow(/SELECT \* FROM orders/)).not.toHaveAttribute('aria-expanded');
    });

    it('names the errors on a span in words', async () => {
      await renderTree({}, TRACE);

      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveAccessibleName(
        expect.stringContaining('1 error'),
      );
      expect(spanRow(/SELECT \* FROM orders/)).not.toHaveAccessibleName(
        expect.stringContaining('error'),
      );
    });

    it('puts one row in the tab order and moves through the rows with the arrow keys', async () => {
      const user = await renderTree();
      const root = spanRow(/^Transaction \/checkout/);
      expect(
        within(screen.getByRole('treegrid'))
          .getAllByRole('row')
          .filter((row) => row.tabIndex === 0),
      ).toEqual([root]);

      root.focus();
      await user.keyboard('{ArrowDown}');
      expect(spanRow(/^GET \/api\/checkout/)).toHaveFocus();
      await user.keyboard('{End}');
      expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus();
      await user.keyboard('{Home}');
      expect(root).toHaveFocus();
      expect(root.tabIndex).toBe(0);
    });

    it('moves the open details with the focused row, replacing the history entry', async () => {
      const user = await renderTree({ span: 'fe-root' });
      await screen.findByRole('complementary', { name: '/checkout' });
      const location = TestBed.inject(Location);
      const go = vi.spyOn(location, 'go');
      const replaceState = vi.spyOn(location, 'replaceState');

      spanRow(/^Transaction \/checkout/).focus();
      await user.keyboard('{ArrowDown}');

      expect(await screen.findByRole('complementary', { name: 'GET /api/checkout' })).toBeVisible();
      expect(spanRow(/^GET \/api\/checkout/)).toHaveAttribute('aria-selected', 'true');
      await waitFor(() => expect(location.path()).toBe('/?span=fe-fetch'));
      expect(go).not.toHaveBeenCalled();
      expect(replaceState).toHaveBeenCalledWith('/?span=fe-fetch', '', expect.anything());
      await user.keyboard('{End}');
      expect(
        await screen.findByRole('complementary', { name: 'SELECT * FROM orders' }),
      ).toBeVisible();
    });

    it('opens no details while moving through the rows with the details closed', async () => {
      const user = await renderTree();

      spanRow(/^Transaction \/checkout/).focus();
      await user.keyboard('{ArrowDown}{ArrowDown}');

      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus();
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent(/^$/);
    });

    it('announces the details once as they open, not again as the selection moves', async () => {
      const user = await renderTree({ span: 'fe-root' });
      const status = screen.getByRole('status');
      await waitFor(() => expect(status).toHaveTextContent('Details: /checkout'));

      spanRow(/^Transaction \/checkout/).focus();
      await user.keyboard('{ArrowDown}');
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      expect(status).toHaveTextContent('Details: /checkout');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(status).toHaveTextContent(/^$/));
    });

    it('keeps the announcement region on the page while the trace loads', async () => {
      const response = held();
      server.use(
        http.get(`${BASE}/traces/:id`, () => response.answer(() => HttpResponse.json(NO_ERRORS))),
        http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
      );
      await render(TraceDetailPage, {
        providers: [provideHttpClient(), provideRouter([])],
        ...startAt({ span: 'be-db' }, [{ path: '', children: [] }]),
        inputs: { traceId: 'trace-abc' },
      });
      await response.requested;
      const status = screen.getByText('', { selector: 'p[role="status"]' });
      expect(status).toHaveTextContent(/^$/);

      response.release();

      await waitFor(() => expect(status).toHaveTextContent('Details: SELECT * FROM orders'));
    });

    it('announces the details when they open', async () => {
      const user = await renderTree();

      spanRow(/SELECT \* FROM orders/).focus();
      await user.keyboard('{Enter}');

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('Details: SELECT * FROM orders'),
      );
    });

    it('lists the arrow keys as arrows among the shortcuts', async () => {
      const user = await renderTree();

      await user.keyboard('?');

      const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      const keyOf = (action: string) =>
        within(dialog).getByText(action).parentElement!.querySelector('kbd')!.textContent;
      expect(keyOf('Next span')).toBe('↓');
      expect(keyOf('Previous span')).toBe('↑');
      expect(keyOf('Expand, or go to the first child span')).toBe('→');
      expect(keyOf('Collapse, or go to the parent span')).toBe('←');
    });

    it('focuses the first row when a trace without errors opens', async () => {
      await renderTree();

      await waitFor(() => expect(spanRow(/^Transaction \/checkout/)).toHaveFocus());
    });

    it('focuses the first row when the trace opens with focus on the main area', async () => {
      const main = document.createElement('main');
      main.tabIndex = -1;
      document.body.append(main);
      main.focus();
      try {
        await renderTree();

        await waitFor(() => expect(spanRow(/^Transaction \/checkout/)).toHaveFocus());
      } finally {
        main.remove();
      }
    });

    it('focuses the first row when the span in the link was not received', async () => {
      await renderTree({ span: 'no-such-span' });

      await waitFor(() => expect(spanRow(/^Transaction \/checkout/)).toHaveFocus());
    });

    it('leaves focus where it is when it was on the page before the trace loaded', async () => {
      const outside = document.createElement('button');
      document.body.append(outside);
      outside.focus();
      try {
        await renderTree();

        expect(outside).toHaveFocus();
      } finally {
        outside.remove();
      }
    });

    it('collapses and expands with the left and right arrows', async () => {
      const user = await renderTree();
      const fetch = spanRow(/^GET \/api\/checkout/);

      fetch.focus();
      await user.keyboard('{ArrowLeft}');
      expect(fetch).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('SELECT * FROM orders')).not.toBeInTheDocument();
      expect(fetch).toHaveFocus();

      await user.keyboard('{ArrowLeft}');
      expect(spanRow(/^Transaction \/checkout/)).toHaveFocus();

      await user.keyboard('{ArrowDown}{ArrowRight}');
      expect(fetch).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('SELECT * FROM orders')).toBeInTheDocument();

      await user.keyboard('{ArrowRight}');
      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus();
    });

    it('collapses a span from its chevron', async () => {
      const user = await renderTree();
      const fetch = spanRow(/^GET \/api\/checkout/);

      await user.click(fetch.querySelector('ng-icon')!);

      expect(fetch).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('SELECT * FROM orders')).not.toBeInTheDocument();
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });

    it('opens the span details with Enter and closes them with Escape, back on the row', async () => {
      const user = await renderTree({ project: '2' });
      const router = TestBed.inject(Router);
      const db = spanRow(/SELECT \* FROM orders/);

      db.focus();
      await user.keyboard('{Enter}');
      const aside = await screen.findByRole('complementary', { name: 'SELECT * FROM orders' });
      expect(aside).toBeInTheDocument();
      await waitFor(() => expect(router.url).toBe('/?project=2&span=be-db'));
      expect(db).toHaveAttribute('aria-selected', 'true');

      within(aside).getByRole('button', { name: 'Close' }).focus();
      await user.keyboard('{Escape}');

      await waitFor(() => expect(router.url).toBe('/?project=2'));
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      await waitFor(() => expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus());
    });

    it('closes the details with Escape when nothing has focus', async () => {
      const user = await renderTree({ span: 'be-db' });
      await screen.findByRole('complementary');
      (document.activeElement as HTMLElement | null)?.blur();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
      await waitFor(() => expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus());
    });

    it('returns focus to the nearest shown parent when the open span is folded away', async () => {
      const user = await renderTree({ span: 'be-db' });
      await screen.findByRole('complementary');
      const fetch = spanRow(/^GET \/api\/checkout/);

      fetch.focus();
      await user.keyboard('{ArrowLeft}');
      expect(screen.getByRole('complementary')).toBeInTheDocument();
      within(screen.getByRole('complementary')).getByRole('button', { name: 'Close' }).focus();
      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
      await waitFor(() => expect(fetch).toHaveFocus());
    });

    it('returns focus to the row when the details are closed with their button', async () => {
      const user = await renderTree({ span: 'be-db' });

      await user.click(
        within(await screen.findByRole('complementary')).getByRole('button', { name: 'Close' }),
      );

      await waitFor(() => expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus());
    });

    it('says whether the logs are shown on their toggle', async () => {
      const user = await renderTree();
      const toggle = screen.getByRole('button', { name: /Logs \(1\)/ });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');

      await user.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(
        screen.queryByRole('button', { name: 'Log: handling checkout' }),
      ).not.toBeInTheDocument();
    });

    it('lists the waterfall shortcuts on ?', async () => {
      const user = await renderTree();

      await user.keyboard('?');

      const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      expect(within(dialog).getByText('Collapse, or go to the parent span')).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Span waterfall' })).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Help' })).toBeInTheDocument();
      expect(within(dialog).getByText('Show these shortcuts')).toBeInTheDocument();
      const open = within(dialog).getByText('Open the span details').parentElement!;
      expect(within(open).getByText('Enter')).toBeInTheDocument();
      expect(within(open).getByText('Space')).toBeInTheDocument();
    });

    function tabStops(): HTMLElement[] {
      return within(screen.getByRole('treegrid'))
        .getAllByRole('row')
        .filter((row) => row.tabIndex === 0);
    }

    it('moves the tab stop with the focused row', async () => {
      const user = await renderTree();

      spanRow(/^Transaction \/checkout/).focus();
      await user.keyboard('{ArrowDown}');

      expect(tabStops()).toEqual([spanRow(/^GET \/api\/checkout/)]);
    });

    it('makes the open span the tab stop', async () => {
      await renderTree({ span: 'be-db' });

      expect(tabStops()).toEqual([spanRow(/SELECT \* FROM orders/)]);
    });

    it('falls back to the first row as tab stop when the focused row is hidden', async () => {
      await renderTrace({ ...NO_ERRORS, spans: [...TRACE.spans, RESOURCE_SPAN] });
      const user = userEvent.setup();
      await screen.findByRole('treegrid');
      await user.click(screen.getByRole('switch', { name: /resource/i }));
      spanRow(/\/assets\/main\.js/).focus();

      await user.click(screen.getByRole('switch', { name: /resource/i }));

      await waitFor(() => expect(screen.queryByText('/assets/main.js')).not.toBeInTheDocument());
      expect(tabStops()).toEqual([spanRow(/^Transaction \/checkout/)]);
    });

    it('leaves keys held with a modifier, and unbound keys, to the browser', async () => {
      const user = await renderTree({ span: 'be-db' });
      await screen.findByRole('complementary');
      const fetch = spanRow(/^GET \/api\/checkout/);

      fetch.focus();
      await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
      await user.keyboard('{Control>}{End}{/Control}');
      await user.keyboard('{Meta>}{ArrowDown}{/Meta}');
      expect(fetch).toHaveAttribute('aria-expanded', 'true');
      expect(fetch).toHaveFocus();

      fetch.blur();
      await user.keyboard('{Control>}{Escape}{/Control}{Meta>}?{/Meta}x');
      await TestBed.inject(Router).navigateByUrl(TestBed.inject(Router).url);
      expect(TestBed.inject(Router).url).toBe('/?span=be-db');
      expect(screen.getByRole('complementary')).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();
    });

    it('leaves Escape pressed outside the page to whatever has focus there', async () => {
      const user = await renderTree({ span: 'be-db' });
      await screen.findByRole('complementary');
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      outside.focus();

      await user.keyboard('{Escape}');

      outside.remove();
      await TestBed.inject(Router).navigateByUrl(TestBed.inject(Router).url);
      expect(TestBed.inject(Router).url).toBe('/?span=be-db');
      expect(screen.getByRole('complementary')).toBeInTheDocument();
    });

    it('orders root spans by start and keeps a collapsed span’s later siblings', async () => {
      const lateRoot = {
        ...TRACE.transactions[0],
        id: 'txn-late',
        span_id: 'late-root',
        name: '/late',
        start_ts: '2026-07-01T00:00:00.400Z',
        end_ts: '2026-07-01T00:00:00.450Z',
      };
      const sibling = {
        ...TRACE.spans[0],
        id: 'span-sibling',
        span_id: 'fe-sibling',
        description: 'render cart',
        op: 'ui.render',
        start_ts: '2026-07-01T00:00:00.330Z',
        end_ts: '2026-07-01T00:00:00.340Z',
      };
      await renderTrace({
        ...TRACE,
        transactions: [lateRoot, ...TRACE.transactions],
        spans: [...TRACE.spans, sibling],
      });
      const user = userEvent.setup();
      await screen.findByRole('treegrid');
      const names = () =>
        within(screen.getByRole('treegrid'))
          .getAllByRole('row')
          .map((row) => row.getAttribute('data-span-id'));
      expect(names()).toEqual([
        'fe-root',
        'fe-fetch',
        'be-root',
        'be-db',
        'fe-sibling',
        'late-root',
      ]);

      spanRow(/^GET \/api\/checkout/).focus();
      await user.keyboard('{ArrowLeft}');

      expect(names()).toEqual(['fe-root', 'fe-fetch', 'fe-sibling', 'late-root']);
    });
  });
  describe('the way from the trace to its errors', () => {
    const TWO_ERRORS: TraceDetail = {
      ...TRACE,
      errors: [
        TRACE.errors[0],
        {
          ...TRACE.errors[0],
          id: 'evt-2',
          issue_id: 8,
          span_id: 'be-db',
          message: null,
          exception_type: 'QueryTimeoutException',
        },
      ],
    };

    function selectedSpan(): string | null {
      return new URL(TestBed.inject(Router).url, 'http://outpost').searchParams.get('span');
    }

    it('focuses the error span it opens on', async () => {
      await renderTrace(TWO_ERRORS);

      await waitFor(() => expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus());
    });

    it('opens on the first span with an error when the link names no span', async () => {
      await renderTrace(TRACE, { project: '2' });

      expect(
        await screen.findByRole('complementary', { name: 'GET /api/checkout' }),
      ).toBeInTheDocument();
      await waitFor(() => expect(TestBed.inject(Router).url).toBe('/?project=2&span=be-root'));
      expect(selectedRows()).toEqual([spanRow(/^Transaction GET \/api\/checkout/)]);
    });

    it('keeps the span the link names', async () => {
      await renderTrace(TRACE, { span: 'fe-fetch' });

      expect(
        await screen.findByRole('complementary', { name: 'GET /api/checkout' }),
      ).toBeInTheDocument();
      expect(selectedRows()).toEqual([spanRow(/^GET \/api\/checkout/)]);
    });

    it('selects nothing in a trace without errors', async () => {
      await renderTrace(NO_ERRORS);

      await screen.findByRole('treegrid', { name: 'Spans' });
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(selectedSpan()).toBeNull();
    });

    it('stays closed once the error span’s panel is closed', async () => {
      await renderTrace(TRACE);
      const user = userEvent.setup();

      await user.click(
        within(await screen.findByRole('complementary')).getByRole('button', { name: 'Close' }),
      );

      await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
      expect(selectedSpan()).toBeNull();
    });

    it('goes to the span with the error from the header badge', async () => {
      await renderTrace(TRACE, { span: 'be-db' });
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'SELECT * FROM orders' });

      await user.click(screen.getByRole('button', { name: '1 error' }));

      expect(
        await screen.findByRole('complementary', { name: 'GET /api/checkout' }),
      ).toBeInTheDocument();
      expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus();
    });

    it('lists several errors in a menu from the header badge', async () => {
      await renderTrace(TWO_ERRORS);
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      await user.click(screen.getByRole('button', { name: /^2 errors/ }));
      const items = await screen.findAllByRole('menuitem');
      expect(items.map((item) => item.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
        'IllegalStateException GET /api/checkout',
        'QueryTimeoutException SELECT * FROM orders',
      ]);
      await user.click(items[1]);

      expect(
        await screen.findByRole('complementary', { name: 'SELECT * FROM orders' }),
      ).toBeInTheDocument();
      expect(selectedSpan()).toBe('be-db');
      await waitFor(() => expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus());
    });

    it('moves focus and selection to the next span with an error on e, wrapping round', async () => {
      await renderTrace(TWO_ERRORS);
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      await user.keyboard('e');
      await waitFor(() => expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus());
      expect(selectedSpan()).toBe('be-db');

      await user.keyboard('e');
      await waitFor(() => expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus());
      expect(selectedSpan()).toBe('be-root');
    });

    it('goes on from the focused row on e, not the open one', async () => {
      await renderTrace(TWO_ERRORS, { span: 'be-db' });
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'SELECT * FROM orders' });

      spanRow(/^Transaction \/checkout/).focus();
      await user.keyboard('e');

      await waitFor(() => expect(spanRow(/^Transaction GET \/api\/checkout/)).toHaveFocus());
      expect(selectedSpan()).toBe('be-root');
    });

    it('expands a collapsed parent to reach the error on e', async () => {
      await renderTrace(TWO_ERRORS);
      const user = userEvent.setup();
      await screen.findByRole('complementary');
      const call = spanRow(/^Transaction GET \/api\/checkout/);
      call.focus();
      await user.keyboard('{ArrowLeft}');
      expect(screen.queryByText('SELECT * FROM orders')).not.toBeInTheDocument();

      await user.keyboard('e');

      await waitFor(() => expect(spanRow(/SELECT \* FROM orders/)).toHaveFocus());
      expect(call).toHaveAttribute('aria-expanded', 'true');
    });

    it('ignores e in a trace without errors', async () => {
      await renderTrace(NO_ERRORS);
      const user = userEvent.setup();
      await screen.findByRole('treegrid', { name: 'Spans' });

      await user.keyboard('e');

      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(selectedSpan()).toBeNull();
    });

    it('lists the next-error key among the waterfall shortcuts', async () => {
      await renderTrace(TRACE);
      const user = userEvent.setup();
      await screen.findByRole('treegrid', { name: 'Spans' });

      await user.keyboard('?');

      const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      const nextError = within(dialog).getByText(
        'Go to the next span with an error',
      ).parentElement!;
      expect(within(nextError).getByText('e')).toBeInTheDocument();
    });

    it('links each Issue in the trace to its event under Related', async () => {
      await renderTrace(TWO_ERRORS, { project: '2', has_errors: 'true' });

      const related = await screen.findByRole('navigation', { name: 'Related' });
      const issues = within(related).getAllByRole('link', { name: /^Issue/ });
      expect(issues.map((link) => link.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
        'Issue IllegalStateException →',
        'Issue QueryTimeoutException →',
      ]);
      expect(issues.map((link) => link.getAttribute('href'))).toEqual([
        '/issues/7?project=2&event=evt-1',
        '/issues/8?project=2&event=evt-2',
      ]);
    });

    it('opens on the earliest error, wherever it sits in the waterfall', async () => {
      await renderTrace({
        ...TWO_ERRORS,
        errors: [
          TWO_ERRORS.errors[0],
          { ...TWO_ERRORS.errors[1], timestamp: '2026-07-01T00:00:00.130Z' },
        ],
      });

      expect(
        await screen.findByRole('complementary', { name: 'SELECT * FROM orders' }),
      ).toBeInTheDocument();
    });

    it('reveals a hidden resource span to open on the error received on it', async () => {
      await renderTrace({
        ...TRACE,
        spans: [...TRACE.spans, RESOURCE_SPAN],
        errors: [{ ...TRACE.errors[0], span_id: 'fe-res' }],
      });

      expect(
        await screen.findByRole('complementary', { name: '/assets/main.js' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: /Hide resource spans/ })).not.toBeChecked();
    });

    it('goes to a hidden resource span with an error on e', async () => {
      await renderTrace(
        {
          ...TWO_ERRORS,
          spans: [...TRACE.spans, RESOURCE_SPAN],
          errors: [TRACE.errors[0], { ...TWO_ERRORS.errors[1], span_id: 'fe-res' }],
        },
        { span: 'be-root' },
      );
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });
      expect(screen.queryByText('/assets/main.js')).not.toBeInTheDocument();

      await user.keyboard('e');

      await waitFor(() => expect(spanRow(/\/assets\/main\.js/)).toHaveFocus());
      expect(selectedSpan()).toBe('fe-res');
    });

    it('counts errors that no received span carries, without a way to them', async () => {
      await renderTrace({ ...TRACE, transactions: [], spans: [] });

      const badge = await screen.findByText('1 error');
      expect(badge.tagName).toBe('SPAN');
      expect(screen.queryByRole('button', { name: /error/ })).not.toBeInTheDocument();
      const related = screen.getByRole('navigation', { name: 'Related' });
      expect(within(related).getByRole('link', { name: /^Issue/ })).toHaveAttribute(
        'href',
        '/issues/7?event=evt-1',
      );
    });

    it('leaves e to the open error menu', async () => {
      await renderTrace(TWO_ERRORS);
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });
      await user.click(screen.getByRole('button', { name: /^2 errors/ }));
      await screen.findAllByRole('menuitem');

      await user.keyboard('e');

      expect(selectedSpan()).toBe('be-root');
      expect(screen.getAllByRole('menuitem')).toHaveLength(2);
    });

    it('lists an Issue with several errors in the trace once', async () => {
      await renderTrace({
        ...TWO_ERRORS,
        errors: [TRACE.errors[0], { ...TRACE.errors[0], id: 'evt-3', span_id: 'be-db' }],
      });

      const related = await screen.findByRole('navigation', { name: 'Related' });
      const links = within(related).getAllByRole('link', { name: /^Issue/ });
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAttribute('href', '/issues/7?event=evt-1');
    });

    it('names an Issue by its id when its error has no type or message', async () => {
      await renderTrace({
        ...TRACE,
        errors: [{ ...TRACE.errors[0], exception_type: null, message: null }],
      });

      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).getByRole('link', { name: /^Issue/ })).toHaveTextContent(
        /^Issue\s*#7\s*→$/,
      );
    });

    it('opens on the first error without adding a history entry', async () => {
      const response = held();
      server.use(
        http.get(`${BASE}/traces/:id`, () => response.answer(() => HttpResponse.json(TRACE))),
        http.get(`${BASE}/projects`, () => HttpResponse.json(PROJECTS)),
      );
      await render(TraceDetailPage, {
        providers: [provideHttpClient(), provideRouter([])],
        ...startAt({}, [{ path: '', children: [] }]),
        inputs: { traceId: 'trace-abc' },
      });
      const location = TestBed.inject(Location);
      const go = vi.spyOn(location, 'go');
      const replaceState = vi.spyOn(location, 'replaceState');

      response.release();
      await response.answered;

      await waitFor(() =>
        expect(replaceState).toHaveBeenCalledWith('/?span=be-root', '', expect.anything()),
      );
      expect(go).not.toHaveBeenCalled();
    });

    it('names a span in the menu by the transaction drawn for it', async () => {
      await renderTrace({
        ...TWO_ERRORS,
        spans: [
          ...TRACE.spans,
          { ...TRACE.spans[1], id: 'span-dup', span_id: 'be-root', description: 'dup span' },
        ],
      });
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      await user.click(screen.getByRole('button', { name: /^2 errors/ }));

      expect((await screen.findAllByRole('menuitem'))[0]).toHaveTextContent(
        'IllegalStateException GET /api/checkout',
      );
    });

    it('opens on no span for an error that names none', async () => {
      await renderTrace({ ...TRACE, errors: [{ ...TRACE.errors[0], span_id: null }] });

      await screen.findByRole('treegrid', { name: 'Spans' });
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(selectedSpan()).toBeNull();
      expect(screen.getByText('1 error').tagName).toBe('SPAN');
    });

    it('goes to the first error on e when the open span was not received', async () => {
      await renderTrace(TWO_ERRORS, { span: 'missing' });
      const user = userEvent.setup();
      await screen.findByRole('treegrid', { name: 'Spans' });

      await user.keyboard('e');

      expect(
        await screen.findByRole('complementary', { name: 'GET /api/checkout' }),
      ).toBeInTheDocument();
      expect(selectedSpan()).toBe('be-root');
    });

    it('goes to the error received next in time on e', async () => {
      await renderTrace(
        {
          ...TRACE,
          errors: [
            {
              ...TRACE.errors[0],
              id: 'evt-a',
              span_id: 'fe-fetch',
              timestamp: '2026-07-01T00:00:00.060Z',
            },
            {
              ...TRACE.errors[0],
              id: 'evt-b',
              span_id: 'be-root',
              timestamp: '2026-07-01T00:00:00.110Z',
            },
            {
              ...TRACE.errors[0],
              id: 'evt-c',
              span_id: 'be-db',
              timestamp: '2026-07-01T00:00:00.130Z',
            },
          ],
        },
        { span: 'be-root' },
      );
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      await user.keyboard('e');

      await waitFor(() => expect(selectedSpan()).toBe('be-db'));
    });

    it('skips the open span’s later errors on e', async () => {
      await renderTrace({
        ...TRACE,
        errors: [
          { ...TRACE.errors[0], id: 'evt-1', timestamp: '2026-07-01T00:00:00.250Z' },
          { ...TRACE.errors[0], id: 'evt-3', timestamp: '2026-07-01T00:00:00.255Z' },
          {
            ...TRACE.errors[0],
            id: 'evt-2',
            span_id: 'be-db',
            timestamp: '2026-07-01T00:00:00.270Z',
          },
        ],
      });
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      await user.keyboard('e');

      await waitFor(() => expect(selectedSpan()).toBe('be-db'));
    });

    it('leaves Escape and unbound keys to their own job in a trace with errors', async () => {
      await renderTrace(TRACE, { span: 'fe-fetch' });
      const user = userEvent.setup();
      await screen.findByRole('complementary', { name: 'GET /api/checkout' });

      await user.keyboard('x');
      expect(selectedSpan()).toBe('fe-fetch');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
      expect(selectedSpan()).toBeNull();
    });

    it('ignores e while the trace is not found', async () => {
      await renderTrace('notfound', { span: 'x' });
      const user = userEvent.setup();
      await screen.findByText('Trace not found.');

      await user.keyboard('e');

      expect(TestBed.inject(Router).url).toBe('/?span=x');
      expect(screen.getByText('Trace not found.')).toBeInTheDocument();
    });
  });

  describe('links in the span’s Data', () => {
    async function renderData(data: Record<string, unknown>, queryParams: Params = {}) {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [TRACE.transactions[0], { ...TRACE.transactions[1], data }],
      };
      await renderTrace(trace, { span: 'be-root', ...queryParams });
      return within(await screen.findByRole('complementary'));
    }

    it('links the release to its Release page, scoped to the span’s project', async () => {
      const panel = await renderData({ release: 'be@1.0.0' }, { environment: 'prod' });

      expect(panel.getByRole('link', { name: 'be@1.0.0' })).toHaveAttribute(
        'href',
        '/releases?environment=prod&project=2&release=be@1.0.0',
      );
    });

    it('links the transaction to the Traces list filtered to its name', async () => {
      const panel = await renderData({ transaction: 'GET /api/checkout' }, { project: '2' });

      expect(panel.getByRole('link', { name: 'GET /api/checkout' })).toHaveAttribute(
        'href',
        '/traces?project=2&name=GET%20%2Fapi%2Fcheckout',
      );
    });

    it('links an event_id to its Issue event when it is an error in this trace', async () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [
          TRACE.transactions[0],
          { ...TRACE.transactions[1], data: { event_id: 'ABCDEF0123456789ABCDEF0123456789' } },
        ],
        errors: [{ ...TRACE.errors[0], id: 'abcdef01-2345-6789-abcd-ef0123456789' }],
      };
      await renderTrace(trace, { span: 'be-root' });

      const panel = within(await screen.findByRole('complementary'));
      expect(panel.getByRole('link', { name: 'ABCDEF0123456789ABCDEF0123456789' })).toHaveAttribute(
        'href',
        '/issues/7?event=abcdef01-2345-6789-abcd-ef0123456789',
      );
    });

    it('leaves an event_id that is no error in this trace, and other keys, as text', async () => {
      const panel = await renderData({ event_id: 'f00d', 'http.method': 'GET' });

      expect(panel.getByText('f00d').tagName).toBe('SPAN');
      expect(panel.getByText('GET').tagName).toBe('SPAN');
      expect(panel.queryByRole('link', { name: 'f00d' })).not.toBeInTheDocument();
    });

    function dataKeys(panel: ReturnType<typeof within>): string[] {
      const grid = panel.getByRole('heading', { name: 'Data' }).nextElementSibling!;
      return [...grid.children]
        .filter((_, index) => index % 2 === 0)
        .map((cell) => cell.textContent!.trim());
    }

    it('lifts the keys of a nested data object into the list', async () => {
      const panel = await renderData({ data: { 'http.status_code': 200 } });

      expect(dataKeys(panel)).toEqual(['http.status_code']);
      expect(panel.getByText('200')).toBeInTheDocument();
    });

    it('shows epoch timestamps as local times, with the raw value in their title', async () => {
      const panel = await renderData({
        start_timestamp: 1782864000.25,
        timestamp: '1782864000500',
        other_timestamp: 1782864000,
      });

      expect(panel.getByText('Jul 1, 2026, 05:30:00.250')).toHaveAttribute(
        'title',
        '1782864000.25',
      );
      expect(panel.getByText('Jul 1, 2026, 05:30:00.500')).toHaveAttribute(
        'title',
        '1782864000500',
      );
      expect(panel.getByText('1782864000')).not.toHaveAttribute('title');
    });

    it('reads epoch seconds from 2001 on and epoch milliseconds from 1973 on', async () => {
      const panel = await renderData({ timestamp: 1e9, start_timestamp: 1e11 });

      expect(panel.getByText('Sep 9, 2001, 07:16:40.000')).toHaveAttribute('title', '1000000000');
      expect(panel.getByText('Mar 3, 1973, 15:16:40.000')).toHaveAttribute('title', '100000000000');
    });

    it('leaves a timestamp below epoch seconds from 2001 as it is', async () => {
      const panel = await renderData({ timestamp: 'yesterday', start_timestamp: 999999999 });

      expect(panel.getByText('yesterday')).not.toHaveAttribute('title');
      expect(panel.getByText('999999999')).not.toHaveAttribute('title');
    });

    it('leaves a timestamp finer than milliseconds as it is', async () => {
      const panel = await renderData({ timestamp: 1e14 });

      expect(panel.getByText('100000000000000')).not.toHaveAttribute('title');
    });

    it('shows a scalar data value as it is', async () => {
      const panel = await renderData({ data: 'raw' });

      expect(dataKeys(panel)).toEqual(['data']);
      expect(panel.getByText('raw')).toBeInTheDocument();
    });

    it('leaves out a data array, hidden keys, spans, nulls and objects', async () => {
      const panel = await renderData({
        data: [1],
        'sentry.origin': 'auto',
        spans: 3,
        gone: null,
        obj: { a: 1 },
        kept: 'v',
      });

      expect(dataKeys(panel)).toEqual(['kept']);
    });
  });
});
