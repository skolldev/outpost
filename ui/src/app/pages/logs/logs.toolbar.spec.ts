import { screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import { LogRecord } from '../../core/models';
import { LEVEL_COLOR } from '../../shared/level-badge';
import {
  BASE,
  SHOP,
  BILLING,
  LOG,
  page,
  liveStatus,
  countStatus,
  timeline,
  renderLogs,
  SECOND,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('Project column', () => {
    const BILLING_LOG: LogRecord = { ...SECOND, project_id: 2 };

    function columnHeaders(): string[] {
      return within(document.querySelector<HTMLElement>('table[hlmTable]')!)
        .getAllByRole('columnheader')
        .map((header) => header.textContent?.trim() ?? '');
    }

    it('names each record’s Project while several Projects are in view', async () => {
      server.use(
        http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP, BILLING])),
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, BILLING_LOG]))),
      );
      await renderLogs();
      const user = userEvent.setup();

      await waitFor(() =>
        expect(columnHeaders()).toEqual(['Time', 'Level', 'Project', 'Environment', 'Body']),
      );
      expect(
        within(screen.getByText('payment declined').closest('tr')!).getByText('Billing'),
      ).toBeInTheDocument();
      expect(
        within(screen.getByText('checkout failed for user').closest('tr')!).getByText('Shop'),
      ).toBeInTheDocument();

      await user.click(screen.getByText('payment declined'));
      expect(document.getElementById('log-detail-log-2')!.querySelector('td')).toHaveAttribute(
        'colspan',
        '5',
      );
    });

    it('leaves the Project out when one Project is selected', async () => {
      server.use(
        http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP, BILLING])),
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      );
      await renderLogs({ filters: fakeGlobalFilters({ project: [1] }) });
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      expect(columnHeaders()).toEqual(['Time', 'Level', 'Environment', 'Body']);
      await user.click(screen.getByText('checkout failed for user'));
      expect(document.getElementById('log-detail-log-1')!.querySelector('td')).toHaveAttribute(
        'colspan',
        '4',
      );
    });

    it('leaves the Project out when the Installation has only one', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(columnHeaders()).not.toContain('Project');
    });
  });

  describe('toolbar', () => {
    it('marks the selected levels pressed inside a labelled group', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const error = within(levels).getByRole('button', { name: 'error' });
      expect(error).toHaveAttribute('aria-pressed', 'false');

      await user.click(error);

      await waitFor(() => expect(error).toHaveAttribute('aria-pressed', 'true'));
      expect(within(levels).getByRole('button', { name: 'warn' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('toggles each level with 1 to 6 and shows every level again with 0', async () => {
      const seen: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          seen.push(new URL(request.url).searchParams.getAll('level'));
          return HttpResponse.json(page([LOG]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const pressed = () =>
        within(levels)
          .getAllByRole('button', { pressed: true })
          .map((button) => button.textContent?.trim());

      await user.keyboard('123456');
      await waitFor(() =>
        expect(pressed()).toEqual(['trace', 'debug', 'info', 'warn', 'error', 'fatal']),
      );
      await waitFor(() =>
        expect(seen.at(-1)).toEqual(['trace', 'debug', 'info', 'warn', 'error', 'fatal']),
      );

      await user.keyboard('5');
      await waitFor(() => expect(pressed()).toEqual(['trace', 'debug', 'info', 'warn', 'fatal']));

      await user.keyboard('0');
      await waitFor(() => expect(seen.at(-1)).toEqual([]));
      expect(pressed()).toEqual(['All']);
    });

    it('presses All while no level is picked, and clicking it shows every level again', async () => {
      const seen: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          seen.push(new URL(request.url).searchParams.getAll('level'));
          return HttpResponse.json(page([LOG]));
        }),
      );
      await renderLogs({ queryParams: { level: ['warn', 'error'] } });
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const all = within(levels).getByRole('button', { name: 'All' });
      expect(all).toHaveAttribute('aria-pressed', 'false');
      expect(all).toHaveAttribute('aria-keyshortcuts', '0');
      expect(all).toHaveAttribute('title', 'All levels (0)');

      await user.click(all);

      await waitFor(() => expect(all).toHaveAttribute('aria-pressed', 'true'));
      await waitFor(() => expect(seen.at(-1)).toEqual([]));
      expect(within(levels).getAllByRole('button', { pressed: true })).toEqual([all]);
    });

    it('keys each level toggle with the colour its level has in the volume chart', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });

      const swatches = Object.fromEntries(
        ['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((level) => [
          level,
          within(levels)
            .getByRole('button', { name: level })
            .querySelector('[data-level-swatch]')!
            .getAttribute('style'),
        ]),
      );

      expect(swatches).toEqual({
        trace: expect.stringContaining(LEVEL_COLOR.trace),
        debug: expect.stringContaining(LEVEL_COLOR.debug),
        info: expect.stringContaining(LEVEL_COLOR.info),
        warn: expect.stringContaining(LEVEL_COLOR.warn),
        error: expect.stringContaining(LEVEL_COLOR.error),
        fatal: expect.stringContaining(LEVEL_COLOR.fatal),
      });
    });

    it('dims the levels left out of a level filter, and none while every level shows', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const levels = screen.getByRole('group', { name: 'Level' });
      const dimmed = () =>
        within(levels)
          .getAllByRole('button')
          .filter((button) => button.classList.contains('text-muted-foreground'))
          .map((button) => button.textContent?.trim());
      expect(dimmed()).toEqual([]);

      await user.click(within(levels).getByRole('button', { name: 'error' }));

      await waitFor(() => expect(dimmed()).toEqual(['trace', 'debug', 'info', 'warn', 'fatal']));
      expect(
        within(levels).getByRole('button', { name: 'warn' }).querySelector('[data-level-swatch]'),
      ).toHaveClass('opacity-35');
    });

    it('names each level’s key on its toggle', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      const error = within(screen.getByRole('group', { name: 'Level' })).getByRole('button', {
        name: 'error',
      });
      expect(error).toHaveAttribute('aria-keyshortcuts', '5');
      expect(error).toHaveAttribute('title', 'error (5)');
    });

    it('leaves digits typed into the search box alone', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.type(screen.getByRole('searchbox', { name: 'Search log body' }), '500');

      expect(
        within(screen.getByRole('group', { name: 'Level' })).getAllByRole('button', {
          pressed: true,
        }),
      ).toEqual([screen.getByRole('button', { name: 'All' })]);
    });

    it('reads out the total the volume chart counted, though only one page is loaded', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            ...timeline(),
            buckets: [
              { start: '2026-07-01T00:10:00.000Z', counts: { error: 31, info: 2000 } },
              { start: '2026-07-01T00:20:00.000Z', counts: { warn: 400 } },
            ],
          }),
        ),
      );
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(countStatus()).toHaveAttribute('role', 'status');
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2,431 log records$/));
    });

    it('says one log record in the singular', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            ...timeline(),
            buckets: [{ start: '2026-07-01T00:10:00.000Z', counts: { error: 1 } }],
          }),
        ),
      );
      await renderLogs();

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^1 log record$/));
    });

    it('counts only the chart buckets inside the selected time window', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            ...timeline(),
            buckets: [
              { start: '2026-07-01T00:09:00.000Z', counts: { info: 50 } },
              { start: '2026-07-01T00:10:00.000Z', counts: { error: 2, info: 5 } },
              { start: '2026-07-01T00:11:00.000Z', counts: { info: 4 } },
              { start: '2026-07-01T00:12:00.000Z', counts: { info: 100 } },
            ],
          }),
        ),
      );
      await renderLogs({
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:12:00.000Z' },
      });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^11 log records$/));
    });

    it('counts every chart bucket from the start of a window with an open end', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))));
      await renderLogs({ queryParams: { window: '2026-07-01T00:10:00.000Z..' } });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
    });

    it('marks the count open-ended when the time window ends between chart buckets', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:10:30.000Z' },
      });
      await screen.findByText('payment declined');

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2\+ log records$/));
    });

    it('falls back to counting the loaded records when the chart fails to load', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
        http.get(`${BASE}/logs/timeline`, () => new HttpResponse(null, { status: 500 })),
      );
      await renderLogs();

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^1 log record$/));
    });

    it('shows no count while the list loads after the chart failed', async () => {
      const list = held();
      const chartFailed = held();
      server.use(
        http.get(`${BASE}/logs`, () => list.answer(() => HttpResponse.json(page([LOG])))),
        http.get(`${BASE}/logs/timeline`, () => {
          chartFailed.release();
          return chartFailed.answer(() => new HttpResponse(null, { status: 500 }));
        }),
      );
      await renderLogs();
      await list.requested;
      await chartFailed.answered;

      expect(countStatus()).toHaveTextContent(/^$/);
      list.release();

      await list.answered;
      expect(countStatus()).toHaveTextContent(/^1 log record$/);
    });

    it('counts a window that starts exactly where the chart starts', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-07-01T00:00:00.000Z..2026-07-01T00:12:00.000Z' },
      });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
    });

    it('marks the count open-ended when the time window starts before the chart', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-06-30T23:58:00.000Z..2026-07-01T00:12:00.000Z' },
      });
      await screen.findByText('payment declined');

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2\+ log records$/));
    });

    it('counts a window on a weekly chart, whose grid is not aligned to the epoch', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'c-2'))),
        http.get(`${BASE}/logs/timeline`, () =>
          HttpResponse.json({
            from: '2026-06-29T00:00:00.000Z',
            to: '2026-07-10T00:00:00.000Z',
            bucket_seconds: 604800,
            buckets: [
              { start: '2026-06-29T00:00:00.000Z', counts: { info: 40 } },
              { start: '2026-07-06T00:00:00.000Z', counts: { info: 2 } },
            ],
          }),
        ),
      );
      await renderLogs({
        queryParams: { window: '2026-06-29T00:00:00.000Z..2026-07-06T00:00:00.000Z' },
      });

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^40 log records$/));
    });

    it('shows no count while the chart reloads for new filters, then the new total', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'c-2'))));
      await renderLogs();
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
      const reloaded = held();
      server.use(
        http.get(`${BASE}/logs/timeline`, () =>
          reloaded.answer(() =>
            HttpResponse.json({
              ...timeline(),
              buckets: [{ start: '2026-07-01T00:10:00.000Z', counts: { error: 2 } }],
            }),
          ),
        ),
      );

      await userEvent.setup().click(screen.getByRole('button', { name: /^error/ }));

      await reloaded.requested;
      await waitFor(() => expect(liveStatus().textContent?.trim()).toBe(''));
      await waitFor(() => expect(countStatus().textContent?.trim()).toBe(''));
      reloaded.release();
      await reloaded.answered;
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^2 log records$/));
    });

    it('shows no count while the first page of a trace’s records loads', async () => {
      const first = held();
      server.use(
        http.get(`${BASE}/logs`, () => first.answer(() => HttpResponse.json(page([LOG])))),
      );
      await renderLogs({ queryParams: { trace_id: 'trace-abc' } });

      await first.requested;
      expect(liveStatus().textContent?.trim()).toBe('');
      first.release();
      await first.answered;
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^1 log record$/));
    });

    it('marks the count open-ended when the time window doesn’t line up with the chart', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND], 'c-2'))));
      await renderLogs({
        queryParams: { window: '2026-07-01T00:10:30.000Z..2026-07-01T00:12:00.000Z' },
      });
      await screen.findByText('payment declined');

      expect(countStatus()).toHaveTextContent(/^2\+ log records$/);
    });

    it('keeps the count at zero when nothing matches', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json({ ...timeline(), buckets: [] })),
      );
      await renderLogs({ queryParams: { query: 'nothing like this' } });
      await screen.findByRole('heading', { name: /No log records/ });

      expect(countStatus()).toHaveTextContent(/^0 log records$/);
    });

    it('counts a trace’s records, which have no chart, open-ended while more can load', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.has('cursor')
            ? HttpResponse.json(page([{ ...LOG, id: 'log-3', body: 'third' }]))
            : HttpResponse.json(page([LOG, SECOND], 'cursor-2')),
        ),
      );
      await renderLogs({ queryParams: { trace_id: 'trace-abc' } });
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      expect(countStatus()).toHaveTextContent(/^2\+ log records$/);

      await user.click(screen.getByRole('button', { name: 'Load more' }));

      await waitFor(() => expect(countStatus()).toHaveTextContent(/^3 log records$/));
    });

    it('ends the list without a range phrase when the range is all time', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ filters: fakeGlobalFilters({ range: 'all' }) });
      await screen.findByText('checkout failed for user');

      expect(screen.getByText('No older log records.').textContent).toBe('No older log records.');
    });

    it('says the list ended within the search and filters when they are set', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ queryParams: { query: 'checkout', level: 'error' } });

      expect(
        await screen.findByText(
          'No older log records match “checkout” and the current filters in the last 14 days.',
        ),
      ).toBeInTheDocument();
    });

    it('marks the end of the list only once no older page remains', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG], 'cursor-2'))));
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(screen.queryByText(/^No older log records/)).not.toBeInTheDocument();
    });

    it('names the Environment Names and the time window the list ended in', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({
        filters: fakeGlobalFilters({ environments: ['prod', 'staging'] }),
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
      });

      expect(
        await screen.findByText(
          'No older log records in prod, staging in the selected time window.',
        ),
      ).toBeInTheDocument();
    });
  });

  describe('the selected window’s badge', () => {
    function local(day: number, h: number, m: number, sec: number, ms = 0): string {
      return new Date(2026, 6, day, h, m, sec, ms).toISOString();
    }

    async function badgeFor(from: string, to: string): Promise<string> {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs({ queryParams: { window: `${from}..${to}` } });
      await screen.findByText('Log volume by level');
      const badge = await screen.findByRole('button', {
        name: 'Clear the selected time window',
      });
      return badge.textContent!.replace(/\s+/g, ' ').replace('✕', '').trim();
    }

    it('shows seconds, and the date once', async () => {
      expect(await badgeFor(local(1, 13, 24, 7), local(1, 13, 25, 7))).toBe(
        'Jul 1, 13:24:07 – 13:25:07',
      );
    });

    it('shows milliseconds when the window is under a minute', async () => {
      expect(await badgeFor(local(1, 13, 24, 7, 412), local(1, 13, 24, 7, 413))).toBe(
        'Jul 1, 13:24:07.412 – 13:24:07.413',
      );
    });

    it('names both dates when the window crosses midnight', async () => {
      expect(await badgeFor(local(1, 23, 59, 0), local(2, 0, 10, 0))).toBe(
        'Jul 1, 23:59:00 – Jul 2, 00:10:00',
      );
    });
  });
});
