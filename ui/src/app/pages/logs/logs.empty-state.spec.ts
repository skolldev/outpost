import { screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { LogTimeline } from '../../core/models';
import {
  BASE,
  LOG,
  page,
  rowToggle,
  announcer,
  resultAnnouncer,
  TIMELINE_FROM,
  timeline,
  brush,
  renderLogs,
  SECOND,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('empty state', () => {
    function emptyTimeline(): LogTimeline {
      return { ...timeline(), buckets: [{ start: TIMELINE_FROM, counts: { error: 0 } }] };
    }

    function noLogs(chart: LogTimeline = emptyTimeline()): void {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(chart)),
      );
    }

    const SETUP =
      /Not sending log records yet\? Call.* with Sentry's Angular SDK 11, set.* and add.* in Spring Boot, or send them from an OpenTelemetry exporter\./;

    it('explains how log records arrive when no filter is set', async () => {
      noLogs();
      await renderLogs();

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(screen.getByText('Sentry.logger')).toHaveClass('whitespace-nowrap');
      expect(screen.getByText('logs.enabled: true')).toHaveClass('whitespace-nowrap');
      expect(screen.getByText('sentry-logback')).toHaveClass('whitespace-nowrap');
      expect(screen.queryByText(/Search finds text/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Clear/ })).not.toBeInTheDocument();
    });

    it('sends members to an admin for the setup snippets', async () => {
      noLogs();
      await renderLogs({ role: 'member' });

      expect(
        await screen.findByText('An admin can find setup snippets in Settings → Projects.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Settings → Projects' })).not.toBeInTheDocument();
    });

    it('links admins to the setup snippets in Settings → Projects', async () => {
      noLogs();
      await renderLogs({ role: 'admin' });

      expect(await screen.findByRole('link', { name: 'Settings → Projects' })).toHaveAttribute(
        'href',
        '/settings/projects',
      );
      expect(screen.queryByText(/An admin can find/)).not.toBeInTheDocument();
    });

    it('keeps the volume chart and its dotted baseline when a filter leaves the range without records', async () => {
      noLogs();
      const { container } = await renderLogs({ queryParams: { level: 'error' } });
      await screen.findByRole('heading', { name: /^No log records/ });

      expect(await screen.findByText('Log volume by level')).toBeInTheDocument();
      expect(container.querySelectorAll('[data-empty-run]')).toHaveLength(1);
    });

    it('hides the volume chart when the range holds no log records', async () => {
      noLogs();
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      expect(screen.queryByText('Log volume by level')).not.toBeInTheDocument();
    });

    it('keeps the volume chart when the range holds log records', async () => {
      noLogs(timeline());
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      expect(await screen.findByText('Log volume by level')).toBeInTheDocument();
    });

    it('keeps the volume chart when only some buckets or levels are empty', async () => {
      noLogs({
        ...timeline(),
        buckets: [
          { start: TIMELINE_FROM, counts: { error: 0, info: 3 } },
          { start: '2026-07-01T00:10:00.000Z', counts: { error: 0 } },
        ],
      });
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      expect(await screen.findByText('Log volume by level')).toBeInTheDocument();
    });

    it('names a search that matched nothing, says how search matches, and clears it', async () => {
      const queries: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          queries.push(new URL(request.url).searchParams.get('query'));
          return HttpResponse.json(page([]));
        }),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(emptyTimeline())),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.type(screen.getByPlaceholderText('Search log body…'), 'chekout');

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match “chekout” in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Search finds text anywhere in the log body, ignoring case.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
      expect(queries.at(-1)).toBe('chekout');

      await user.click(screen.getByRole('button', { name: 'Clear search' }));

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(queries.at(-1)).toBeNull();
      expect(screen.getByPlaceholderText('Search log body…')).toHaveValue('');
    });

    describe('focus after an empty-state button', () => {
      function emptyWhen(narrowed: (params: URLSearchParams) => boolean): void {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) =>
            HttpResponse.json(
              page(narrowed(new URL(request.url).searchParams) ? [] : [LOG, SECOND]),
            ),
          ),
          http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
        );
      }

      async function press(name: string): Promise<void> {
        await userEvent.setup().click(await screen.findByRole('button', { name }));
      }

      it('moves to the first row once Clear search brings records back', async () => {
        emptyWhen((params) => params.has('query'));
        await renderLogs({ queryParams: { query: 'chekout' } });

        await press('Clear search');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Clear filters brings records back', async () => {
        emptyWhen((params) => params.has('level'));
        await renderLogs({ queryParams: { level: 'error' } });

        await press('Clear filters');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Show all environments brings records back', async () => {
        emptyWhen((params) => params.has('environment'));
        await renderLogs({ filters: fakeGlobalFilters({ environments: ['prod'] }) });

        await press('Show all environments');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Clear time window brings records back', async () => {
        emptyWhen((params) => params.has('to'));
        await renderLogs({
          queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:20:00.000Z' },
        });

        await press('Clear time window');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves to the first row once Widen brings records back', async () => {
        emptyWhen((params) => params.get('from') === '2026-06-17T00:00:00.000Z');
        const filters = fakeGlobalFilters({ from: '2026-06-17T00:00:00.000Z' });
        filters.setRange.mockImplementation((key) => {
          filters.range.set(key);
          filters.from.set('2026-06-01T00:00:00.000Z');
        });
        await renderLogs({ filters });

        await press('Widen to last 30 days');

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });

      it('moves focus only once, not on every later load', async () => {
        const answered: string[] = [];
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            answered.push(params.get('from') ?? '');
            return HttpResponse.json(page(params.has('query') ? [] : [LOG, SECOND]));
          }),
          http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
        );
        const filters = fakeGlobalFilters({ from: '2026-06-17T00:00:00.000Z' });
        await renderLogs({ filters, queryParams: { query: 'chekout' } });
        await press('Clear search');
        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
        (document.activeElement as HTMLElement).blur();
        const network = watchNetwork();

        filters.from.set('2026-06-01T00:00:00.000Z');

        await waitFor(() => expect(answered).toContain('2026-06-01T00:00:00.000Z'));
        await network.idle();
        expect(document.body).toHaveFocus();
      });

      it('forgets the focus move once a press leaves the list empty', async () => {
        let widened = false;
        let later = false;
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const from = new URL(request.url).searchParams.get('from');
            if (from === '2026-06-01T00:00:00.000Z') widened = true;
            if (from === '2026-05-01T00:00:00.000Z') later = true;
            return HttpResponse.json(page(later ? [LOG] : []));
          }),
          http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
        );
        const filters = fakeGlobalFilters({ from: '2026-06-17T00:00:00.000Z' });
        filters.setRange.mockImplementation((key) => {
          filters.range.set(key);
          filters.from.set('2026-06-01T00:00:00.000Z');
        });
        await renderLogs({ filters });
        await press('Widen to last 30 days');
        await waitFor(() => expect(widened).toBe(true));
        await screen.findByRole('heading', { name: /^No log records in the last 30 days/ });
        (document.activeElement as HTMLElement).blur();
        const network = watchNetwork();

        filters.from.set('2026-05-01T00:00:00.000Z');

        await screen.findByText('checkout failed for user');
        await network.idle();
        expect(document.body).toHaveFocus();
      });

      it('moves to the search box when the list stays empty', async () => {
        emptyWhen((params) => params.has('level'));
        await renderLogs({ queryParams: { query: 'chekout', level: 'error' } });

        await press('Clear search');

        await screen.findByRole('heading', { name: /^No log records match the current filters/ });
        await waitFor(() =>
          expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveFocus(),
        );
      });
    });

    it('announces a search that matched nothing, and each change to it', async () => {
      server.use(
        http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(emptyTimeline())),
      );
      await renderLogs();
      const user = userEvent.setup();
      await waitFor(() =>
        expect(resultAnnouncer()).toHaveTextContent('No log records in the last 14 days.'),
      );

      await user.type(screen.getByPlaceholderText('Search log body…'), 'chekout');

      await waitFor(() =>
        expect(resultAnnouncer()).toHaveTextContent(
          'No log records match “chekout” in the last 14 days.',
        ),
      );
    });

    it('announces a search that matched nothing even while a copy is being reported', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          HttpResponse.json(page(new URL(request.url).searchParams.has('query') ? [] : [LOG])),
        ),
      );
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));
      await waitFor(() => expect(announcer()).toHaveTextContent('Copied the log record as JSON.'));

      await user.type(screen.getByPlaceholderText('Search log body…'), 'zz');

      await waitFor(() =>
        expect(resultAnnouncer()).toHaveTextContent(
          'No log records match “zz” in the last 14 days.',
        ),
      );
    });

    it('names a search and the other filters together when both are set', async () => {
      noLogs();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.click(screen.getByRole('button', { name: 'warn' }));
      await user.type(screen.getByPlaceholderText('Search log body…'), 'timeout');

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match “timeout” and the current filters in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
      expect(
        screen.queryByText('Filter values match exactly, including case.'),
      ).not.toBeInTheDocument();
    });

    it('treats a level alone as a filter that matched nothing', async () => {
      noLogs();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.click(screen.getByRole('button', { name: 'fatal' }));

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match the current filters in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
    });

    it('names the selected environments and offers to show them all', async () => {
      noLogs();
      const filters = fakeGlobalFilters({ environments: ['prod', 'staging'] });
      await renderLogs({ filters });
      const user = userEvent.setup();

      expect(
        await screen.findByRole('heading', {
          name: 'No log records in prod, staging in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Show all environments' }));

      expect(filters.setEnvironments).toHaveBeenCalledWith([]);
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Show all environments' }),
      ).not.toBeInTheDocument();
    });

    it('treats a search of only spaces as no search, as the server does', async () => {
      const queries: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          queries.push(new URL(request.url).searchParams.get('query'));
          return HttpResponse.json(page([]));
        }),
        http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(emptyTimeline())),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await user.type(screen.getByPlaceholderText('Search log body…'), '   ');

      await waitFor(() => expect(queries.at(-1)).toBe('   '));
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(screen.queryByText(/Search finds text/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
    });

    it('offers the next wider time range and switches to it', async () => {
      noLogs();
      const filters = fakeGlobalFilters({ range: '7d' });
      await renderLogs({ filters });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 7 days.' });

      await user.click(screen.getByRole('button', { name: 'Widen to last 14 days' }));

      expect(filters.setRange).toHaveBeenCalledWith('14d');
      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Widen to last 30 days' })).toBeInTheDocument();
    });

    it('offers all time after the longest fixed range', async () => {
      noLogs();
      await renderLogs({ filters: fakeGlobalFilters({ range: '30d' }) });

      expect(await screen.findByRole('button', { name: 'Widen to all time' })).toBeInTheDocument();
    });

    it('offers nothing wider when the range is already all time', async () => {
      noLogs();
      await renderLogs({ filters: fakeGlobalFilters({ range: 'all' }) });

      expect(await screen.findByRole('heading', { name: 'No log records.' })).toBeInTheDocument();
      expect(screen.getByText(SETUP)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Widen/ })).not.toBeInTheDocument();
    });

    it('names a selected time window that holds nothing and clears it', async () => {
      const windows: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          windows.push(new URL(request.url).searchParams.get('to'));
          return HttpResponse.json(page([]));
        }),
      );
      const { container } = await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });

      await brush(container, 100);

      expect(
        await screen.findByRole('heading', { name: 'No log records in the selected time window.' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(SETUP)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Widen/ })).not.toBeInTheDocument();
      expect(windows.at(-1)).toBe('2026-07-01T00:11:00.000Z');

      await user.click(screen.getByRole('button', { name: 'Clear time window' }));

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      expect(windows.at(-1)).toBeNull();
      expect(screen.getByRole('button', { name: 'Widen to last 30 days' })).toBeInTheDocument();
    });
  });
});
