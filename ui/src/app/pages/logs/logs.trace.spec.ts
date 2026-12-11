import { screen, waitFor, within } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { LogPage, LogRecord } from '../../core/models';
import { BASE, LOG, page, renderLogs, setUpLogsPage } from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('a trace’s log records', () => {
    const EARLY: LogRecord = { ...LOG, id: 'early', body: 'early record' };
    const MIDDLE: LogRecord = { ...LOG, id: 'middle', body: 'middle record' };
    const LATE: LogRecord = { ...LOG, id: 'late', body: 'late record' };

    function answerTrace(whole: LogPage, filtered: LogPage | 500): URLSearchParams[] {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          requests.push(params);
          if ([...params.keys()].join() === 'trace_id') return HttpResponse.json(whole);
          return filtered === 500
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json(filtered);
        }),
      );
      return requests;
    }

    function coverageNote(): HTMLElement | null {
      return document.querySelector<HTMLElement>('[data-trace-coverage]');
    }

    it('hides the chart and asks for no volume while a trace is filtered', async () => {
      answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY, MIDDLE, LATE]));
      const network = watchNetwork();
      await renderLogs({
        filters: fakeGlobalFilters({ range: 'all' }),
        queryParams: { trace_id: 'trace-abc' },
      });

      expect(await screen.findByText('late record')).toBeInTheDocument();
      await network.idle();
      expect(network.paths).not.toContain('/logs/timeline');
      expect(screen.queryByText('Log volume by level')).not.toBeInTheDocument();
    });

    it('says how many of the trace’s records the filters leave out, and links all of them', async () => {
      const requests = answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY, LATE]));
      await renderLogs({
        filters: fakeGlobalFilters({ project: [1], range: '24h' }),
        queryParams: { trace_id: 'trace-abc', level: 'error' },
      });

      const note = await waitFor(() => {
        const found = coverageNote();
        if (!found) throw new Error('no coverage note');
        return found;
      });
      expect(note.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        '2 of this trace’s 3 log records match your filters. Show all 3',
      );
      expect(within(note).getByRole('link', { name: 'Show all 3' })).toHaveAttribute(
        'href',
        '/logs?trace_id=trace-abc&range=all',
      );
      expect(requests.some((params) => [...params.keys()].join() === 'trace_id')).toBe(true);
    });

    it('says nothing about left-out records when the filters keep the whole trace', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY, MIDDLE, LATE]));
      await renderLogs({ queryParams: { trace_id: 'trace-abc' } });

      expect(await screen.findByText('late record')).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('says nothing about left-out records while more filtered records are still to load', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE]), page([EARLY], 'more'));
      await renderLogs({ queryParams: { trace_id: 'trace-abc', level: 'error' } });

      expect(await screen.findByText('early record')).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('says nothing about left-out records when the trace has more than one page', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE], 'more'), page([EARLY]));
      await renderLogs({ queryParams: { trace_id: 'trace-abc', level: 'error' } });

      expect(await screen.findByText('early record')).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('says nothing about left-out records when the list fails', async () => {
      const network = watchNetwork();
      answerTrace(page([EARLY, MIDDLE, LATE]), 500);
      await renderLogs({ queryParams: { trace_id: 'trace-abc', level: 'error' } });

      expect(
        await screen.findByRole('heading', { name: 'Couldn’t load log records.' }),
      ).toBeInTheDocument();
      await network.idle();
      expect(coverageNote()).toBeNull();
    });

    it('asks for the whole trace only while a trace is filtered', async () => {
      const network = watchNetwork();
      const requests = answerTrace(page([LOG]), page([LOG]));
      await renderLogs();

      expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
      await network.idle();
      expect(requests.some((params) => params.has('trace_id'))).toBe(false);
    });
  });
});
