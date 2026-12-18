import { within } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import {
  BASE,
  LOG,
  page,
  renderLogs,
  traceError,
  traceWith,
  answerTrace,
  expandAndFindRelated,
  hrefParams,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('the Related line of an expanded record', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    });

    it('opens the trace with the record’s span selected', async () => {
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?span=span-1',
      );
    });

    it('opens the trace without a span when the record names none', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, span_id: null }]))),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc',
      );
    });

    it('says only log records arrived instead of linking a trace Outpost does not have', async () => {
      answerTrace(404);
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(
        await within(related).findByText('Only log records arrived for this trace.'),
      ).toBeInTheDocument();
      expect(within(related).queryByRole('link', { name: 'Trace →' })).not.toBeInTheDocument();
    });

    it('links the trace only once Outpost says it has it', async () => {
      const lookup = held();
      server.use(
        http.get(`${BASE}/traces/:id`, () => lookup.answer(() => HttpResponse.json(traceWith([])))),
      );
      await renderLogs();

      const related = await expandAndFindRelated();
      await lookup.requested;
      expect(within(related).queryByRole('link', { name: 'Trace →' })).not.toBeInTheDocument();
      lookup.release();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toBeInTheDocument();
    });

    it('still links the trace when looking it up fails', async () => {
      server.use(http.get(`${BASE}/traces/:id`, () => new HttpResponse(null, { status: 500 })));
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toBeInTheDocument();
      expect(within(related).queryByText(/Only log records arrived/)).not.toBeInTheDocument();
    });

    it('lists all the trace’s logs, dropping the level and search filters', async () => {
      await renderLogs({ queryParams: { level: 'error', q: 'checkout' } });

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Logs in this trace →' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc&range=all',
      );
    });

    it('lists the trace’s logs from every Project, Environment and time', async () => {
      await renderLogs({
        filters: fakeGlobalFilters({ project: [1], environments: ['prod'], range: '24h' }),
      });

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Logs in this trace →' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc&range=all',
      );
      expect(await within(related).findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?project=1&environment=prod&range=24h&span=span-1',
      );
    });

    it('opens the record’s context across every Project in its Environment Name', async () => {
      await renderLogs({ filters: fakeGlobalFilters({ project: [1, 2] }) });

      const related = await expandAndFindRelated();

      const params = hrefParams(within(related).getByRole('link', { name: 'Context ±30 sec →' }));
      expect(params.getAll('project')).toEqual([]);
      expect(params.getAll('environment')).toEqual(['prod']);
      expect(params.get('context')).toBe('log-1');
      expect(params.get('at')).toBe('2026-07-01T00:00:00Z');
    });

    it('carries the view it was opened from into the context, so leaving can return to it', async () => {
      await renderLogs({
        queryParams: { level: 'error', query: 'checkout', attr: 'user.id=7' },
        filters: fakeGlobalFilters({ project: [1, 2], range: '7d' }),
      });

      const related = await expandAndFindRelated();

      const params = hrefParams(within(related).getByRole('link', { name: 'Context ±30 sec →' }));
      expect(params.getAll('project')).toEqual([]);
      expect(params.get('context')).toBe('log-1');
      expect(params.get('back')).toBe(
        'project=1&project=2&range=7d&level=error&attr=user.id%3D7&query=checkout',
      );
    });

    it('carries a selected window into the context, to restore it on leaving', async () => {
      const window = '2026-07-01T00:00:00.000Z..2026-07-01T01:00:00.000Z';
      await renderLogs({ queryParams: { window } });

      const related = await expandAndFindRelated();

      expect(
        hrefParams(within(related).getByRole('link', { name: 'Context ±30 sec →' })).get('back'),
      ).toBe(new URLSearchParams({ window }).toString());
    });

    it('opens the Release in its Project', async () => {
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(within(related).getByRole('link', { name: 'Release shop@1.0.0 →' })).toHaveAttribute(
        'href',
        '/releases/release?project=1&release=shop@1.0.0',
      );
    });

    it('links each Issue with an error in the same trace once, marking the record’s own span', async () => {
      answerTrace(
        traceWith([
          traceError({ id: 'e1', issue_id: 7, span_id: 'span-9' }),
          traceError({
            id: 'e2',
            issue_id: 9,
            span_id: 'span-2',
            exception_type: null,
            message: 'timed out',
          }),
          traceError({ id: 'e3', issue_id: 7, span_id: 'span-1' }),
        ]),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      const issues = await within(related).findAllByRole('link', { name: /^Issue / });
      expect(issues.map((link) => link.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
        'Issue IllegalStateException (same span) →',
        'Issue timed out →',
      ]);
      expect(issues.map((link) => link.getAttribute('href'))).toEqual(['/issues/7', '/issues/9']);
    });

    it.each([
      ['the first', ['span-1', 'span-9']],
      ['a later', ['span-9', 'span-1']],
    ])('marks an Issue as the same span when %s of its errors is on it', async (_, spans) => {
      answerTrace(
        traceWith(
          spans.map((spanId, n) => traceError({ id: `e${n}`, issue_id: 7, span_id: spanId })),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: /^Issue / })).toHaveAccessibleName(
        'Issue IllegalStateException (same span) →',
      );
    });

    it('marks no Issue as the same span when the record names no span', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, span_id: null }]))),
      );
      answerTrace(traceWith([traceError({ span_id: null })]));
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: /^Issue / })).toHaveAccessibleName(
        'Issue IllegalStateException →',
      );
    });

    it.each([2, 3])('leaves nothing to the trace with %i Issues', async (count) => {
      answerTrace(
        traceWith(
          Array.from({ length: count }, (_, n) =>
            traceError({ id: `e${n}`, issue_id: n, span_id: null, exception_type: `Error${n}` }),
          ),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findAllByRole('link', { name: /^Issue / })).toHaveLength(count);
      expect(
        within(related).queryByRole('link', { name: /more in the trace/ }),
      ).not.toBeInTheDocument();
    });

    it('names an Issue by its number when its error carries no type or message', async () => {
      answerTrace(
        traceWith([
          traceError({ issue_id: 42, span_id: null, exception_type: null, message: null }),
        ]),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: /^Issue / })).toHaveAccessibleName(
        'Issue #42 →',
      );
    });

    it('offers no Release link for a record without one', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, release: null }]))),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findByRole('link', { name: 'Trace →' })).toBeInTheDocument();
      expect(within(related).queryByRole('link', { name: /^Release/ })).not.toBeInTheDocument();
    });

    it('links three Issues and leaves the rest to the trace', async () => {
      answerTrace(
        traceWith(
          [1, 2, 3, 4, 5].map((n) =>
            traceError({ id: `e${n}`, issue_id: n, span_id: null, exception_type: `Error${n}` }),
          ),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(await within(related).findAllByRole('link', { name: /^Issue / })).toHaveLength(3);
      expect(within(related).getByRole('link', { name: '+2 more in the trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?span=span-1',
      );
    });

    it('offers only the context and the Release for a record outside any trace', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(page([{ ...LOG, trace_id: null, span_id: null }])),
        ),
      );
      await renderLogs();

      const related = await expandAndFindRelated();

      expect(
        within(related)
          .getAllByRole('link')
          .map((link) => link.textContent?.replace(/\s+/g, ' ').trim()),
      ).toEqual(['Context ±30 sec →', 'Release shop@1.0.0 →']);
    });
  });
});
