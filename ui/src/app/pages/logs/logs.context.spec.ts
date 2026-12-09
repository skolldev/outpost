import { TestBed } from '@angular/core/testing';
import { Params, Router } from '@angular/router';
import { fireEvent, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { LogPage, LogRecord } from '../../core/models';
import {
  BASE,
  SHOP,
  BILLING,
  LOG,
  page,
  FakeEventSource,
  rowToggle,
  shortcutGroups,
  followedLinks,
  timeline,
  renderLogs,
  hrefParams,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('context around a target record', () => {
    const AT = new Date(2026, 6, 1, 13, 24, 7, 412);
    const iso = (offsetMs: number) => new Date(AT.getTime() + offsetMs).toISOString();
    const TARGET: LogRecord = {
      ...LOG,
      id: 'target',
      timestamp: AT.toISOString(),
      body: 'the target',
    };
    const record = (id: string, offsetMs: number, extra: Partial<LogRecord> = {}): LogRecord => ({
      ...LOG,
      id,
      timestamp: iso(offsetMs),
      body: id,
      trace_id: `trace-of-${id}`,
      ...extra,
    });

    interface Seen {
      scope?: string;
      order: string | null;
      from: string | null;
      to: string | null;
      cursor: string | null;
      filters: string[];
    }

    function answerContext(
      newer: LogPage,
      older: LogPage,
      more: { newer?: LogPage; older?: LogPage } = {},
    ): Seen[] {
      const seen: Seen[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({
            scope: `${params.getAll('project').join()}/${params.getAll('environment').join()}`,
            order: params.get('order'),
            from: params.get('from'),
            to: params.get('to'),
            cursor: params.get('cursor'),
            filters: ['level', 'query', 'attr', 'trace_id', 'release'].filter((key) =>
              params.has(key),
            ),
          });
          const asc = params.get('order') === 'asc';
          if (params.has('cursor'))
            return HttpResponse.json((asc ? more.newer : more.older) ?? page([]));
          return HttpResponse.json(asc ? newer : older);
        }),
      );
      return seen;
    }

    async function renderContext(extra: Params = {}) {
      return renderLogs({
        queryParams: { context: 'target', at: AT.toISOString(), ...extra },
        filters: fakeGlobalFilters({ project: [1], environments: ['prod'] }),
      });
    }

    function bodies(): string[] {
      return within(screen.getByRole('table'))
        .getAllByRole('row')
        .map((row) => row.querySelectorAll('td'))
        .filter((cells) => cells.length === 4)
        .map((cells) => cells[3].querySelector('[data-log-body]')?.textContent?.trim() ?? '');
    }

    it('loads both sides of the target with the page filters off', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ attr: 'user.id=1', trace_id: 'other', release: 'shop@1' });

      await screen.findByRole('navigation', { name: 'Related' });
      expect(seen).toContainEqual({
        scope: '1/prod',
        order: null,
        from: iso(-30_000),
        to: iso(1),
        cursor: null,
        filters: [],
      });
      expect(seen).toContainEqual({
        scope: '1/prod',
        order: 'asc',
        from: iso(1),
        to: iso(30_000),
        cursor: null,
        filters: [],
      });
    });

    it('narrows both sides of the target by its own level and search', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'error', query: 'boom' });

      await screen.findByRole('navigation', { name: 'Related' });
      expect(seen.map(({ order, filters }) => [order, filters])).toEqual(
        expect.arrayContaining([
          [null, ['level', 'query']],
          ['asc', ['level', 'query']],
        ]),
      );
    });

    it('carries its level and search into the wider context and the full list', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'error', query: 'boom' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      for (const name of ['Widen to ±2 min', 'Open in full list']) {
        const params = hrefParams(within(bar).getByRole('link', { name }));
        expect(params.getAll('level')).toEqual(['error']);
        expect(params.get('query')).toBe('boom');
      }
    });

    it('says when its level or search filter hides the target record', async () => {
      answerContext(page([]), page([record('older-1', -1000)]));
      await renderContext({ level: 'error' });

      expect(
        await screen.findByText('Your level or search filter hides the target record.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
    });

    it('widens to the padding the URL names', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ pad: '120' });

      await screen.findByRole('navigation', { name: 'Related' });
      expect(seen.map(({ from, to }) => [from, to])).toEqual(
        expect.arrayContaining([
          [iso(-120_000), iso(1)],
          [iso(1), iso(120_000)],
        ]),
      );
    });

    it('shows newer records above the target and older below, the target current and expanded', async () => {
      answerContext(
        page([record('newer-1', 1000), record('newer-2', 2000)]),
        page([TARGET, record('older-1', -1000)]),
      );
      await renderContext();

      await screen.findByText('newer-2');
      expect(bodies()).toEqual(['newer-2', 'newer-1', 'the target', 'older-1']);
      const current = screen
        .getAllByRole('row')
        .filter((row) => row.getAttribute('aria-current') === 'true');
      expect(current).toHaveLength(1);
      expect(current[0]).toHaveTextContent('the target');
      const related = await screen.findByRole('navigation', { name: 'Related' });
      expect(within(related).queryByRole('link', { name: /^Context/ })).not.toBeInTheDocument();
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
    });

    it('says it is a context view and offers to widen it, open the window in the full list or leave', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('±30 sec around Jul 1, 13:24:07.412');
      const at = AT.toISOString();
      expect(within(bar).getByRole('link', { name: 'Widen to ±2 min' })).toHaveAttribute(
        'href',
        `/logs?project=1&environment=prod&context=target&at=${at}&pad=120`,
      );
      expect(within(bar).getByRole('link', { name: 'Widen to ±10 min' })).toHaveAttribute(
        'href',
        `/logs?project=1&environment=prod&context=target&at=${at}&pad=600`,
      );
      expect(within(bar).getByRole('link', { name: 'Open in full list' })).toHaveAttribute(
        'href',
        `/logs?project=1&environment=prod&window=${iso(-30_000)}..${iso(30_000)}`,
      );
      expect(within(bar).getByRole('link', { name: 'Leave context' })).toHaveAttribute(
        'href',
        '/logs?project=1&environment=prod',
      );
    });

    it('names the Environment Name it shows', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(await within(bar).findByText('in prod')).toBeInTheDocument();
    });

    it('says when a context link names no Environment Name', async () => {
      answerContext(page([]), page([TARGET]));
      await renderLogs({ queryParams: { context: 'target', at: AT.toISOString() } });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('in all environments');
    });

    it('offers no Project scope with a single Project', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      const bar = await screen.findByRole('region', { name: 'Context' });
      await screen.findByRole('navigation', { name: 'Related' });
      expect(within(bar).queryByRole('group', { name: 'Projects' })).not.toBeInTheDocument();
    });

    describe('across several Projects', () => {
      beforeEach(() => {
        server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP, BILLING])));
      });

      it('shows every Project and narrows to the target’s Project in one click', async () => {
        const seen = answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        const filters = fakeGlobalFilters({ environments: ['prod'] });
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters,
        });

        const scope = await screen.findByRole('group', { name: 'Projects' });
        const all = within(scope).getByRole('button', { name: 'All projects' });
        const only = await within(scope).findByRole('button', { name: 'Billing only' });
        expect(all).toHaveAttribute('aria-pressed', 'true');
        expect(only).toHaveAttribute('aria-pressed', 'false');
        expect(seen[0].scope).toBe('/prod');

        await userEvent.setup().click(only);

        expect(filters.setProjects).toHaveBeenCalledWith([2]);
        expect(only).toHaveAttribute('aria-pressed', 'true');
        expect(all).toHaveAttribute('aria-pressed', 'false');
        await waitFor(() => expect(seen.at(-1)?.scope).toBe('2/prod'));
      });

      it('keeps the Project scope when a level filter hides the target', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            if (params.get('order') === 'asc') return HttpResponse.json(page([]));
            return HttpResponse.json(
              page(
                params.has('level')
                  ? [record('shop-warn', -1000, { project_id: 1, level: 'warn' })]
                  : [{ ...TARGET, project_id: 2 }],
              ),
            );
          }),
        );
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ environments: ['prod'] }),
        });
        const scope = await screen.findByRole('group', { name: 'Projects' });
        await within(scope).findByRole('button', { name: 'Billing only' });

        await userEvent.setup().click(screen.getByRole('button', { name: 'warn' }));

        await screen.findByText('Your level or search filter hides the target record.');
        const kept = screen.getByRole('group', { name: 'Projects' });
        expect(within(kept).getByRole('button', { name: 'Billing only' })).toBeInTheDocument();
        expect(within(kept).queryByRole('button', { name: 'Shop only' })).not.toBeInTheDocument();
      });

      it('falls back to the single selected Project while the target is not among the records', async () => {
        answerContext(page([]), page([]));
        await renderContext();

        await screen.findByText('The target record isn’t in this window any more.');
        expect(
          within(screen.getByRole('group', { name: 'Projects' })).getByRole('button', {
            name: 'Shop only',
          }),
        ).toHaveAttribute('aria-pressed', 'true');
      });

      it('offers no Project scope while neither the target nor a single Project names one', async () => {
        answerContext(page([]), page([]));
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ environments: ['prod'] }),
        });

        await screen.findByText('The target record isn’t in this window any more.');
        expect(screen.queryByRole('group', { name: 'Projects' })).not.toBeInTheDocument();
      });

      it('presses neither scope for a selection of several Projects', async () => {
        answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ project: [2, 1], environments: ['prod'] }),
        });

        const scope = await screen.findByRole('group', { name: 'Projects' });
        expect(await within(scope).findByRole('button', { name: 'Billing only' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
        expect(within(scope).getByRole('button', { name: 'All projects' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
      });

      it('presses neither scope when another single Project is picked', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const shown = !params.has('project') && params.get('order') !== 'asc';
            return HttpResponse.json(page(shown ? [{ ...TARGET, project_id: 2 }] : []));
          }),
        );
        const filters = fakeGlobalFilters({ environments: ['prod'] });
        await renderLogs({ queryParams: { context: 'target', at: AT.toISOString() }, filters });
        const scope = await screen.findByRole('group', { name: 'Projects' });
        await within(scope).findByRole('button', { name: 'Billing only' });

        filters.setProjects([1]);

        await screen.findByText('The target record isn’t in this window any more.');
        expect(within(scope).getByRole('button', { name: 'Billing only' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
        expect(within(scope).getByRole('button', { name: 'All projects' })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
      });

      it('forgets the earlier target’s Project when another context opens', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const first = params.get('from') === iso(-30_000) && params.get('order') !== 'asc';
            return HttpResponse.json(page(first ? [{ ...TARGET, project_id: 2 }] : []));
          }),
        );
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters: fakeGlobalFilters({ environments: ['prod'] }),
        });
        const scope = await screen.findByRole('group', { name: 'Projects' });
        await within(scope).findByRole('button', { name: 'Billing only' });

        await TestBed.inject(Router).navigateByUrl(
          `/?context=other&at=${encodeURIComponent(iso(3_600_000))}`,
        );

        await screen.findByText('The target record isn’t in this window any more.');
        expect(screen.queryByRole('group', { name: 'Projects' })).not.toBeInTheDocument();
      });

      it('widens back to every Project', async () => {
        answerContext(page([]), page([TARGET]));
        const filters = fakeGlobalFilters({ project: [1], environments: ['prod'] });
        await renderLogs({
          queryParams: { context: 'target', at: AT.toISOString() },
          filters,
        });

        const scope = await screen.findByRole('group', { name: 'Projects' });
        expect(within(scope).getByRole('button', { name: 'Shop only' })).toHaveAttribute(
          'aria-pressed',
          'true',
        );

        await userEvent.setup().click(within(scope).getByRole('button', { name: 'All projects' }));

        expect(filters.setProjects).toHaveBeenCalledWith([]);
      });
    });

    it('leaves to the view it was opened from, and keeps it while widening', async () => {
      answerContext(page([record('newer-1', 1000)]), page([TARGET]));
      const back = 'project=1&project=2&range=7d&level=error&query=checkout';
      await renderContext({ back });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(within(bar).getByRole('link', { name: 'Leave context' })).toHaveAttribute(
        'href',
        `/logs?${back}`,
      );
      expect(
        hrefParams(within(bar).getByRole('link', { name: 'Widen to ±2 min' })).get('back'),
      ).toBe(back);
      expect(
        hrefParams(within(bar).getByRole('link', { name: 'Open in full list' })).has('back'),
      ).toBe(false);

      await userEvent.setup().click(await screen.findByText('newer-1'));
      expect(
        hrefParams(await screen.findByRole('link', { name: 'Context ±30 sec →' })).get('back'),
      ).toBe(back);
    });

    it('never leaves into another context, whatever a hand-edited back names', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ back: 'level=error&context=other&at=2026-07-01T00:00:00Z&pad=600' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(within(bar).getByRole('link', { name: 'Leave context' })).toHaveAttribute(
        'href',
        '/logs?level=error',
      );
    });

    it('offers no wider context at ±10 min', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ pad: '600' });

      const bar = await screen.findByRole('region', { name: 'Context' });
      expect(bar).toHaveTextContent('±10 min around');
      expect(within(bar).queryByRole('link', { name: /^Widen/ })).not.toBeInTheDocument();

      const followed = followedLinks();
      await userEvent.setup().keyboard(']?');
      const dialog = await screen.findByRole('dialog');
      expect(followed).toEqual([]);
      expect(within(dialog).queryByText('Widen the context')).not.toBeInTheDocument();
      expect(within(dialog).getByText('Leave context')).toBeInTheDocument();
    });

    it('widens the context to the next padding with ] and leaves it with Escape', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ back: 'range=7d&level=error' });
      const bar = await screen.findByRole('region', { name: 'Context' });
      const widen = within(bar).getByRole('link', { name: 'Widen to ±2 min' });
      const leave = within(bar).getByRole('link', { name: 'Leave context' });
      const followed = followedLinks();

      await userEvent.setup().keyboard(']{Escape}');

      expect(followed).toEqual([widen.getAttribute('href'), '/logs?range=7d&level=error']);
      expect(widen).toHaveAttribute('aria-keyshortcuts', ']');
      expect(within(bar).getByRole('link', { name: 'Widen to ±10 min' })).not.toHaveAttribute(
        'aria-keyshortcuts',
      );
      expect(leave).toHaveAttribute('aria-keyshortcuts', 'Escape');
      expect(leave).toHaveAttribute('title', 'Leave context (Esc)');
    });

    describe('focus after leaving', () => {
      async function leave(how: (bar: HTMLElement) => Promise<void>): Promise<void> {
        const bar = await screen.findByRole('region', { name: 'Context' });
        await how(bar);
        await waitFor(() =>
          expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument(),
        );
      }

      it('returns to the target’s row after a click on ✕', async () => {
        answerContext(page([]), page([record('older-1', -1000), TARGET]));
        await renderContext();

        await leave((bar) =>
          userEvent.setup().click(within(bar).getByRole('link', { name: 'Leave context' })),
        );

        await waitFor(() => expect(rowToggle('the target')).toHaveFocus());
      });

      it('returns to the target’s row after Enter on ✕', async () => {
        answerContext(page([]), page([record('older-1', -1000), TARGET]));
        await renderContext();

        await leave(async (bar) => {
          within(bar).getByRole('link', { name: 'Leave context' }).focus();
          await userEvent.setup().keyboard('{Enter}');
        });

        await waitFor(() => expect(rowToggle('the target')).toHaveFocus());
      });

      it('leaves focus on the row it was on after Escape', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            if (params.get('order') === 'asc') return HttpResponse.json(page([]));
            const fullList = params.get('to') === null;
            return HttpResponse.json(
              page([
                ...(fullList ? [record('full-list-only', 5000)] : []),
                record('older-1', -1000),
                TARGET,
              ]),
            );
          }),
        );
        await renderContext();
        await screen.findByText('older-1');

        await leave(async () => {
          rowToggle('older-1').focus();
          await userEvent.setup().keyboard('{Escape}');
        });

        await screen.findByText('full-list-only');
        expect(rowToggle('older-1')).toHaveFocus();
      });

      it.each(['Control', 'Meta', 'Shift', 'Alt'])(
        'ignores a %s-click on ✕, which leaves the context in place',
        async (modifier) => {
          answerContext(page([]), page([record('older-1', -1000), TARGET]));
          await renderContext();
          const bar = await screen.findByRole('region', { name: 'Context' });
          const user = userEvent.setup();

          await user.keyboard(`{${modifier}>}`);
          await user.click(within(bar).getByRole('link', { name: 'Leave context' }));
          await user.keyboard(`{/${modifier}}`);
          (document.activeElement as HTMLElement).blur();
          const network = watchNetwork();
          await TestBed.inject(Router).navigateByUrl('/logs');

          await waitFor(() =>
            expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument(),
          );
          await screen.findByText('older-1');
          await network.idle();
          expect(document.body).toHaveFocus();
        },
      );

      it('returns to the target’s row after Open in full list', async () => {
        answerContext(page([]), page([record('older-1', -1000), TARGET]));
        await renderContext();

        await leave((bar) =>
          userEvent.setup().click(within(bar).getByRole('link', { name: 'Open in full list' })),
        );

        await waitFor(() => expect(rowToggle('the target')).toHaveFocus());
      });

      it('falls back to the first row when the list no longer holds the target', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const inContext = params.get('to') !== null;
            return HttpResponse.json(
              page(inContext ? (params.get('order') === 'asc' ? [] : [TARGET]) : [LOG]),
            );
          }),
        );
        await renderContext();

        await leave((bar) =>
          userEvent.setup().click(within(bar).getByRole('link', { name: 'Leave context' })),
        );

        await waitFor(() => expect(rowToggle('checkout failed for user')).toHaveFocus());
      });
    });

    it('closes the shortcuts help on Escape without leaving the context', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });
      const user = userEvent.setup();
      await user.keyboard('?');
      await screen.findByRole('dialog');
      const followed = followedLinks();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(followed).toEqual([]);
    });

    it('keeps the level toggles and search but drops field filters, the chart and live tail', async () => {
      let timelines = 0;
      server.use(
        http.get(`${BASE}/logs/timeline`, () => {
          timelines++;
          return HttpResponse.json(timeline());
        }),
      );
      answerContext(page([]), page([TARGET]));
      await renderContext();

      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.queryByRole('switch', { name: 'Live tail' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add filter' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'error' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Search log body…')).toBeInTheDocument();
      expect(timelines).toBe(0);
    });

    it('loads newer records from the top and older ones from the bottom', async () => {
      const seen = answerContext(
        page([record('newer-1', 1000)], 'newer-cursor'),
        page([TARGET], 'older-cursor'),
        {
          newer: page([record('newer-2', 2000)]),
          older: page([record('older-1', -1000)]),
        },
      );
      await renderContext();
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Load newer' }));
      await screen.findByText('newer-2');
      await user.click(screen.getByRole('button', { name: 'Load older' }));
      await screen.findByText('older-1');

      expect(
        seen.filter((request) => request.cursor).map(({ order, cursor }) => [order, cursor]),
      ).toEqual([
        ['asc', 'newer-cursor'],
        [null, 'older-cursor'],
      ]);
      expect(bodies()).toEqual(['newer-2', 'newer-1', 'the target', 'older-1']);
      expect(
        screen.queryByRole('button', { name: /^Load (newer|older)$/ }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('No older log records within ±30 sec.')).toBeInTheDocument();
    });

    it('marks the other records of the target’s trace', async () => {
      answerContext(
        page([record('same-trace', 1000, { trace_id: TARGET.trace_id })]),
        page([TARGET, record('other-trace', -1000)]),
      );
      await renderContext();

      await screen.findByText('same-trace');
      const marked = screen
        .getAllByText('Same trace as the target')
        .map((mark) => mark.closest('tr'));
      expect(marked).toHaveLength(1);
      expect(marked[0]).toHaveTextContent('same-trace');
    });

    it('says when the target is not among the records received in the window, once they are in', async () => {
      const older = held();
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.get('order') === 'asc'
            ? HttpResponse.json(page([]))
            : older.answer(() => HttpResponse.json(page([record('older-1', -1000)]))),
        ),
      );
      await renderContext();

      await older.requested;
      await screen.findByRole('region', { name: 'Context' });
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
      older.release();
      await older.answered;

      expect(
        await screen.findByText('The target record isn’t in this window any more.'),
      ).toBeInTheDocument();
    });

    function contextUrl(extra: Record<string, string> = {}): string {
      const params = new URLSearchParams({ context: 'target', at: AT.toISOString(), ...extra });
      return `/?${params.toString()}`;
    }

    it('switches live tail off when a context opens', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderLogs({ filters: fakeGlobalFilters({ project: [1], environments: ['prod'] }) });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('switch', { name: 'Live tail' }));

      await TestBed.inject(Router).navigateByUrl(contextUrl());

      await screen.findByRole('navigation', { name: 'Related' });
      expect(FakeEventSource.instances.every((source) => source.closed)).toBe(true);
      expect(seen).toContainEqual(expect.objectContaining({ order: null, to: iso(1) }));
      expect(
        screen.queryByText('The target record isn’t in this window any more.'),
      ).not.toBeInTheDocument();
    });

    it('switches live tail off when a link opens a context with live tail on', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderLogs({
        queryParams: { live: 'true', context: 'target', at: AT.toISOString() },
      });

      await waitFor(() => expect(TestBed.inject(Router).url).not.toContain('live='));
      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.queryByRole('switch', { name: 'Live tail' })).not.toBeInTheDocument();
      expect(FakeEventSource.instances.every((source) => source.closed)).toBe(true);
      expect(seen).toContainEqual(expect.objectContaining({ order: null, to: iso(1) }));
    });

    it('offers no field filters, since the context view takes only levels and search', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();

      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.getByText('trace-abc')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Filter logs by/ })).not.toBeInTheDocument();
    });

    it('lists only the keys that work in the context view', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      expect(shortcutGroups(dialog)).toEqual(['Logs', 'Levels', 'Context', 'Help']);
      expect(within(dialog).getByText('Next log record')).toBeInTheDocument();
      expect(within(dialog).getByText('Search')).toBeInTheDocument();
      expect(within(dialog).queryByText('Live tail')).not.toBeInTheDocument();
      expect(within(dialog).getByText('Widen the context')).toBeInTheDocument();
      expect(within(dialog).getByText('Leave context')).toBeInTheDocument();
      expect(within(dialog).queryByText('Add filter')).not.toBeInTheDocument();
    });

    it('opens no Add filter on f, since context view takes no filters', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });
      expect(screen.getByRole('searchbox', { name: 'Search log body' })).toBeInTheDocument();

      await userEvent.setup().keyboard('f');

      expect(screen.queryByRole('dialog', { name: 'Add filter' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add filter' })).not.toBeInTheDocument();
    });

    it('focuses its search box on /', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      await userEvent.setup().keyboard('/');

      expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveFocus();
    });

    it('toggles levels with the level keys', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext({ level: 'warn' });
      await screen.findByRole('navigation', { name: 'Related' });
      const router = TestBed.inject(Router);

      await userEvent.setup().keyboard('5');

      await waitFor(() =>
        expect(new URL(router.url, 'http://x').searchParams.getAll('level')).toEqual([
          'warn',
          'error',
        ]),
      );
    });

    it('ignores the live tail key, since the context view is a fixed window', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      expect(fireEvent.keyDown(document, { key: 'l' })).toBe(true);
      await userEvent.setup().keyboard('l');

      expect(TestBed.inject(Router).url).not.toContain('live=');
      expect(FakeEventSource.instances).toHaveLength(0);
    });

    it('turns live tail on with the same key once back in the full list', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });
      const router = TestBed.inject(Router);
      await router.navigate([], {
        queryParams: { context: null, at: null },
        queryParamsHandling: 'merge',
      });
      await screen.findByRole('switch', { name: 'Live tail' });

      await userEvent.setup().keyboard('l');

      await waitFor(() => expect(router.url).toContain('live=true'));
      expect(FakeEventSource.instances).toHaveLength(1);
    });

    it('keeps the rows the reader opened or closed when the context widens', async () => {
      answerContext(page([]), page([TARGET, record('older-1', -1000)]));
      await renderContext();
      const user = userEvent.setup();
      await screen.findByRole('navigation', { name: 'Related' });

      await user.click(screen.getAllByText('the target')[0]);
      await user.click(screen.getByText('older-1'));
      await TestBed.inject(Router).navigateByUrl(contextUrl({ pad: '120' }));

      await screen.findByRole('region', { name: 'Context' });
      await waitFor(() =>
        expect(screen.getByRole('region', { name: 'Context' })).toHaveTextContent('±2 min'),
      );
      const related = screen.getAllByRole('navigation', { name: 'Related' });
      expect(related).toHaveLength(1);
      expect(related[0].closest('td')).toHaveTextContent('older-1');
    });

    it('keeps the target open when the window leaves the context for the full list', async () => {
      answerContext(page([]), page([TARGET]));
      await renderContext();
      await screen.findByRole('navigation', { name: 'Related' });

      await TestBed.inject(Router).navigateByUrl(`/?window=${iso(-30_000)}..${iso(30_000)}`);

      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument(),
      );
      expect(await screen.findByRole('navigation', { name: 'Related' })).toBeInTheDocument();
    });

    it('reports newer records that failed to load, and loads them on Try again', async () => {
      let newerCalls = 0;
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          if (new URL(request.url).searchParams.get('order') !== 'asc') {
            return HttpResponse.json(page([TARGET]));
          }
          return newerCalls++ === 0
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json(page([record('newer-1', 1000)]));
        }),
      );
      await renderContext();
      const user = userEvent.setup();

      expect(await screen.findByText('Couldn’t load newer records.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('newer-1')).toBeInTheDocument();
      expect(screen.queryByText('Couldn’t load newer records.')).not.toBeInTheDocument();
    });

    describe('scrolling to the target', () => {
      const realScroll = Element.prototype.scrollIntoView;
      let scrolled: Element[];

      beforeEach(() => {
        scrolled = [];
        Element.prototype.scrollIntoView = function (this: Element) {
          scrolled.push(this);
        };
      });

      afterEach(() => {
        Element.prototype.scrollIntoView = realScroll;
      });

      it('waits for the newer records, which land above the target', async () => {
        const newer = held();
        server.use(
          http.get(`${BASE}/logs`, ({ request }) =>
            new URL(request.url).searchParams.get('order') === 'asc'
              ? newer.answer(() => HttpResponse.json(page([record('newer-1', 1000)])))
              : HttpResponse.json(page([TARGET])),
          ),
        );
        await renderContext();

        await screen.findByRole('navigation', { name: 'Related' });
        await newer.requested;
        expect(scrolled).toEqual([]);
        newer.release();
        await newer.answered;

        await waitFor(() => expect(scrolled).toHaveLength(1));
        expect(scrolled[0]).toHaveAttribute('aria-current', 'true');
      });

      it('scrolls again when the context widens', async () => {
        answerContext(page([]), page([TARGET]));
        await renderContext();
        await waitFor(() => expect(scrolled).toHaveLength(1));

        await TestBed.inject(Router).navigateByUrl(contextUrl({ pad: '120' }));

        await waitFor(() => expect(scrolled).toHaveLength(2));
      });
    });

    it('says the target is gone, not that nothing matches, when the window holds no records', async () => {
      answerContext(page([]), page([]));
      await renderContext();

      expect(
        await screen.findByText('The target record isn’t in this window any more.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /^No log records/ })).not.toBeInTheDocument();
    });

    it('shows the full list when the target time cannot be read', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      await renderContext({ at: 'yesterday' });

      await screen.findByText('the target');
      expect(screen.queryByRole('region', { name: 'Context' })).not.toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Live tail' })).toBeInTheDocument();
      expect(seen.every((request) => request.order === null && request.to === null)).toBe(true);
    });
  });
});
