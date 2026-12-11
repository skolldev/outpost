import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Params } from '@angular/router';
import { http, HttpResponse } from 'msw/http';

import {
  fakeGlobalFilters,
  FakeGlobalFilters,
  provideGlobalFilters,
} from '../../../mocks/global-filters';
import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import { LogPage, LogRecord } from '../../core/models';
import { BASE, BILLING, LOG, page, SHOP } from '../../../mocks/logs-page';
import { logContext } from './log-context-view';

const AT = new Date(2026, 6, 1, 13, 24, 7, 412);
const iso = (offsetMs: number) => new Date(AT.getTime() + offsetMs).toISOString();
const TARGET: LogRecord = { ...LOG, id: 'target', timestamp: AT.toISOString(), body: 'the target' };
const record = (id: string, offsetMs: number, extra: Partial<LogRecord> = {}): LogRecord => ({
  ...LOG,
  id,
  timestamp: iso(offsetMs),
  body: id,
  trace_id: `trace-of-${id}`,
  ...extra,
});

interface Seen {
  scope: string;
  order: string | null;
  from: string | null;
  to: string | null;
  cursor: string | null;
  level: string[];
  query: string | null;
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
        level: params.getAll('level'),
        query: params.get('query'),
      });
      const asc = params.get('order') === 'asc';
      if (params.has('cursor'))
        return HttpResponse.json((asc ? more.newer : more.older) ?? page([]));
      return HttpResponse.json(asc ? newer : older);
    }),
  );
  return seen;
}

function serveProjects(...projects: (typeof SHOP)[]): void {
  server.use(http.get(`${BASE}/projects`, () => HttpResponse.json(projects)));
}

interface Setup {
  filters?: FakeGlobalFilters;
  id?: string;
  at?: string;
  pad?: number;
  back?: string;
  levels?: string[];
  query?: string;
  pageParams?: Params;
}

function open(setup: Setup = {}) {
  const filters = setup.filters ?? fakeGlobalFilters({ project: [1], environments: ['prod'] });
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideGlobalFilters(filters)],
  });
  const inputs = {
    id: signal(setup.id ?? 'target'),
    at: signal(setup.at ?? AT.toISOString()),
    pad: signal<number | undefined>(setup.pad),
    back: signal(setup.back ?? ''),
    levels: signal(setup.levels ?? []),
    query: signal(setup.query ?? ''),
    pageParams: signal<Params>(setup.pageParams ?? {}),
  };
  const context = TestBed.runInInjectionContext(() =>
    logContext({ ...inputs, host: document.body }),
  );
  return { context, filters, ...inputs };
}

async function settle(assertion: () => void): Promise<void> {
  await vi.waitFor(() => {
    TestBed.tick();
    assertion();
  });
}

const bodies = (rows: LogRecord[]) => rows.map((row) => row.body);

describe('logContext', () => {
  beforeEach(() => {
    serveProjects(SHOP);
    answerContext(page([]), page([]));
  });

  describe('the window around the target', () => {
    it('loads ±30 sec on both sides of the target, older up to just past it and newer from there', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      const { context } = open();

      await settle(() => expect(context.rows()).toEqual([TARGET]));
      expect(seen).toEqual(
        expect.arrayContaining([
          {
            scope: '1/prod',
            order: null,
            from: iso(-30_000),
            to: iso(1),
            cursor: null,
            level: [],
            query: null,
          },
          {
            scope: '1/prod',
            order: 'asc',
            from: iso(1),
            to: iso(30_000),
            cursor: null,
            level: [],
            query: null,
          },
        ]),
      );
      expect(seen).toHaveLength(2);
    });

    it('describes the target, its padding and time', () => {
      answerContext(page([]), page([TARGET]));
      const { context } = open();

      expect(context.target()).toEqual({
        id: 'target',
        at: AT.toISOString(),
        atMs: AT.getTime(),
        padding: { seconds: 30, label: '±30 sec' },
        wider: [
          { seconds: 120, label: '±2 min' },
          { seconds: 600, label: '±10 min' },
        ],
        from: iso(-30_000),
        boundary: iso(1),
        to: iso(30_000),
      });
      expect(context.label()).toBe('±30 sec around Jul 1, 13:24:07.412');
    });

    it('narrows both sides by its level and search', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      const { context } = open({ levels: ['error'], query: 'boom' });

      await settle(() => expect(context.rows()).toEqual([TARGET]));
      expect(seen.map(({ order, level, query }) => [order, level, query])).toEqual(
        expect.arrayContaining([
          [null, ['error'], 'boom'],
          ['asc', ['error'], 'boom'],
        ]),
      );
    });

    it.each([
      [120, '±2 min', 120_000, [600]],
      [600, '±10 min', 600_000, []],
      [45, '±30 sec', 30_000, [120, 600]],
      [undefined, '±30 sec', 30_000, [120, 600]],
    ])(
      'widens to the padding pad=%s names, up the ladder from there',
      async (pad, label, padMs, wider) => {
        const seen = answerContext(page([]), page([TARGET]));
        const { context } = open({ pad });

        expect(context.target()?.padding.label).toBe(label);
        expect(context.target()?.wider.map((padding) => padding.seconds)).toEqual(wider);
        await settle(() => expect(seen).toHaveLength(2));
        expect(seen.map(({ from, to }) => [from, to])).toEqual(
          expect.arrayContaining([
            [iso(-padMs), iso(1)],
            [iso(1), iso(padMs)],
          ]),
        );
      },
    );

    it('loads the wider window when the padding changes', async () => {
      const seen = answerContext(page([]), page([TARGET]));
      const { context, pad } = open();
      await settle(() => expect(seen).toHaveLength(2));

      pad.set(120);

      await settle(() => expect(seen).toHaveLength(4));
      expect(seen.slice(2).map(({ from }) => from)).toEqual(
        expect.arrayContaining([iso(-120_000), iso(1)]),
      );
      expect(context.label()).toMatch(/^±2 min around/);
    });

    it.each([
      ['an unreadable time', { at: 'yesterday' }],
      ['no target id', { id: '' }],
    ])('is no context, and loads nothing, for %s', async (_, setup: Setup) => {
      const seen = answerContext(page([]), page([TARGET]));
      const { context } = open(setup);
      TestBed.tick();

      expect(context.target()).toBeNull();
      expect(context.label()).toBeNull();
      expect(context.widenings()).toEqual([]);
      expect(context.fullListLink()).toBeNull();
      expect(context.endOfResults()).toBeNull();
      expect(context.shortcuts()).toBeNull();
      expect(context.missingNotice()).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(seen).toEqual([]);
    });
  });

  describe('its records', () => {
    it('puts the newer records above the target, newest first, and the older below', async () => {
      answerContext(
        page([record('newer-1', 1000), record('newer-2', 2000)]),
        page([TARGET, record('older-1', -1000)]),
      );
      const { context } = open();

      await settle(() =>
        expect(bodies(context.rows())).toEqual(['newer-2', 'newer-1', 'the target', 'older-1']),
      );
    });

    it('loads further newer and older pages behind their own cursors', async () => {
      const seen = answerContext(
        page([record('newer-1', 1000)], 'newer-cursor'),
        page([TARGET], 'older-cursor'),
        { newer: page([record('newer-2', 2000)]), older: page([record('older-1', -1000)]) },
      );
      const { context } = open();
      await settle(() => expect(context.newer.nextCursor()).toBe('newer-cursor'));
      await settle(() => expect(context.older.nextCursor()).toBe('older-cursor'));

      context.newer.loadMore();
      await settle(() => expect(bodies(context.rows())[0]).toBe('newer-2'));
      context.older.loadMore();

      await settle(() =>
        expect(bodies(context.rows())).toEqual(['newer-2', 'newer-1', 'the target', 'older-1']),
      );
      expect(
        seen.filter((request) => request.cursor).map(({ order, cursor }) => [order, cursor]),
      ).toEqual([
        ['asc', 'newer-cursor'],
        [null, 'older-cursor'],
      ]);
      expect(context.newer.nextCursor()).toBeNull();
      expect(context.older.nextCursor()).toBeNull();
      expect(bodies(context.newer.rows())).toEqual(['newer-1', 'newer-2']);
      expect(bodies(context.older.rows())).toEqual(['the target', 'older-1']);
    });

    it('keeps the last view’s rows once the target goes', async () => {
      answerContext(page([record('newer-1', 1000)]), page([TARGET]));
      const { context, id } = open();
      await settle(() => expect(context.rows()).toHaveLength(2));

      id.set('');
      TestBed.tick();

      expect(context.target()).toBeNull();
      expect(bodies(context.rows())).toEqual(['newer-1', 'the target']);
      expect(bodies(context.older.rows())).toEqual(['the target']);
    });

    it('reports newer records that failed to load, and loads them on retry', async () => {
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
      const { context } = open();
      await settle(() => expect(context.newer.failed()).toBe(true));

      context.newer.retry();

      await settle(() => expect(bodies(context.rows())).toEqual(['newer-1', 'the target']));
      expect(context.newer.failed()).toBe(false);
    });

    it('marks the other records of the target’s trace, in either direction', async () => {
      answerContext(
        page([record('same-newer', 1000, { trace_id: TARGET.trace_id })]),
        page([
          TARGET,
          record('same-older', -1000, { trace_id: TARGET.trace_id }),
          record('other-trace', -2000),
        ]),
      );
      const { context } = open();

      await settle(() => expect(context.rows()).toHaveLength(4));
      expect([...context.sameTraceIds()]).toEqual(['same-newer', 'same-older']);
    });

    it('marks no trace while the target is not among the records', async () => {
      answerContext(page([record('newer-1', 1000, { trace_id: TARGET.trace_id })]), page([]));
      const { context } = open();

      await settle(() => expect(context.rows()).toHaveLength(1));
      expect(context.sameTraceIds().size).toBe(0);
    });

    it('marks no trace for a target without one', async () => {
      answerContext(
        page([record('newer-1', 1000, { trace_id: null })]),
        page([{ ...TARGET, trace_id: null }]),
      );
      const { context } = open();

      await settle(() => expect(context.rows()).toHaveLength(2));
      expect(context.sameTraceIds().size).toBe(0);
    });

    it('says no older records lie within its padding', () => {
      answerContext(page([]), page([TARGET]));

      expect(open({ pad: 120 }).context.endOfResults()).toBe('No older log records within ±2 min.');
    });
  });

  describe('a missing target', () => {
    it('says nothing until the older records are in, then that the target is gone', async () => {
      const older = held();
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.get('order') === 'asc'
            ? HttpResponse.json(page([]))
            : older.answer(() => HttpResponse.json(page([record('older-1', -1000)]))),
        ),
      );
      const { context } = open();

      await older.requested;
      TestBed.tick();
      expect(context.missingNotice()).toBeNull();
      older.release();
      await older.answered;

      await settle(() =>
        expect(context.missingNotice()).toBe('The target record isn’t in this window any more.'),
      );
    });

    it.each([[{ levels: ['error'] }], [{ query: 'boom' }]])(
      'blames its level or search filter for hiding the target (%o)',
      async (setup: Setup) => {
        answerContext(page([]), page([record('older-1', -1000)]));
        const { context } = open(setup);

        await settle(() =>
          expect(context.missingNotice()).toBe(
            'Your level or search filter hides the target record.',
          ),
        );
      },
    );

    it('does not blame a search of only spaces', async () => {
      answerContext(page([]), page([]));
      const { context } = open({ query: '  ' });

      await settle(() =>
        expect(context.missingNotice()).toBe('The target record isn’t in this window any more.'),
      );
    });

    it('says nothing while the target is there', async () => {
      answerContext(page([]), page([record('older-1', -1000), TARGET]));
      const { context } = open();

      await settle(() => expect(context.rows()).toHaveLength(2));
      expect(context.missingNotice()).toBeNull();
    });

    it('says nothing about the target when the older records failed to load', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.get('order') === 'asc'
            ? HttpResponse.json(page([]))
            : new HttpResponse(null, { status: 500 }),
        ),
      );
      const { context } = open();

      await settle(() => expect(context.older.failed()).toBe(true));
      expect(context.missingNotice()).toBeNull();
    });
  });

  describe('links', () => {
    it('widens to each wider padding, keeping its level, search and back', () => {
      answerContext(page([]), page([TARGET]));
      const back = 'project=1&range=7d';
      const { context } = open({ levels: ['error'], query: 'boom', back });

      expect(context.widenings()).toEqual([
        {
          label: '±2 min',
          params: {
            project: ['1'],
            environment: ['prod'],
            range: null,
            level: ['error'],
            query: 'boom',
            context: 'target',
            at: AT.toISOString(),
            pad: 120,
            back,
          },
        },
        expect.objectContaining({
          label: '±10 min',
          params: expect.objectContaining({ pad: 600 }),
        }),
      ]);
    });

    it('widens without a back or search when it has none', () => {
      answerContext(page([]), page([TARGET]));
      const { context } = open({ pad: 120 });

      expect(context.widenings()).toEqual([
        {
          label: '±10 min',
          params: expect.objectContaining({ back: undefined, query: undefined, pad: 600 }),
        },
      ]);
    });

    it('opens its window in the full list with its level and search, but no back', () => {
      answerContext(page([]), page([TARGET]));
      const { context } = open({ levels: ['error'], query: 'boom', back: 'range=7d' });

      expect(context.fullListLink()).toEqual({
        project: ['1'],
        environment: ['prod'],
        range: null,
        level: ['error'],
        query: 'boom',
        window: `${iso(-30_000)}..${iso(30_000)}`,
      });
    });

    it('leaves to the view it was opened from', () => {
      answerContext(page([]), page([TARGET]));
      const { context } = open({ back: 'project=1&project=2&range=7d&level=error&query=checkout' });

      expect(context.leaveLink()).toEqual({
        project: ['1', '2'],
        range: '7d',
        level: 'error',
        query: 'checkout',
      });
      expect(context.backForLinks()).toBe(
        'project=1&project=2&range=7d&level=error&query=checkout',
      );
    });

    it('never leaves into another context, whatever a hand-edited back names', () => {
      answerContext(page([]), page([TARGET]));
      const { context } = open({
        back: 'level=error&context=other&at=2026-07-01T00:00:00Z&pad=600',
      });

      expect(context.leaveLink()).toEqual({ level: 'error' });
    });

    it('leaves to the global filters without a back', () => {
      answerContext(page([]), page([TARGET]));
      const { context } = open();

      expect(context.leaveLink()).toEqual({ project: ['1'], environment: ['prod'], range: null });
      expect(context.backForLinks()).toBeNull();
    });

    it('outside a context, sends the page’s own view as the back of a context link', () => {
      const { context } = open({
        id: '',
        query: 'boom',
        pageParams: { level: ['error'], trace_id: 'abc' },
      });

      expect(context.backForLinks()).toBe(
        'project=1&environment=prod&level=error&trace_id=abc&query=boom',
      );
    });

    it('outside a context, sends no back for an unfiltered view', () => {
      const { context } = open({ id: '', filters: fakeGlobalFilters({ range: '14d' }) });

      expect(context.backForLinks()).toBeNull();
    });
  });

  describe('its scope', () => {
    it('names the Environment Name it shows', () => {
      expect(open().context.scopeLabel()).toBe('in prod');
    });

    it('says when it names no Environment Name', () => {
      expect(open({ filters: fakeGlobalFilters() }).context.scopeLabel()).toBe(
        'in all environments',
      );
    });

    it('offers no Project scope with a single Project', async () => {
      answerContext(page([]), page([{ ...TARGET, project_id: 1 }]));
      const { context } = open();

      await settle(() => expect(context.rows()).toHaveLength(1));
      expect(context.project()).toBeNull();
    });

    describe('across several Projects', () => {
      beforeEach(() => serveProjects(SHOP, BILLING));

      it('names the target’s Project, every Project pressed', async () => {
        answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        const { context } = open({ filters: fakeGlobalFilters({ environments: ['prod'] }) });

        await settle(() =>
          expect(context.project()).toEqual({ id: 2, name: 'Billing', pressed: 'all' }),
        );
      });

      it('presses only the target’s Project once picked', async () => {
        answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        const { context } = open({ filters: fakeGlobalFilters({ project: [2] }) });

        await settle(() =>
          expect(context.project()).toEqual({ id: 2, name: 'Billing', pressed: 'only' }),
        );
      });

      it('presses neither scope for a selection of several Projects', async () => {
        answerContext(page([]), page([{ ...TARGET, project_id: 2 }]));
        const { context } = open({ filters: fakeGlobalFilters({ project: [2, 1] }) });

        await settle(() =>
          expect(context.project()).toEqual({ id: 2, name: 'Billing', pressed: null }),
        );
      });

      it('presses neither scope when another single Project is picked, keeping the target’s', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const shown = !params.has('project') && params.get('order') !== 'asc';
            return HttpResponse.json(page(shown ? [{ ...TARGET, project_id: 2 }] : []));
          }),
        );
        const { context, filters } = open({ filters: fakeGlobalFilters() });
        await settle(() => expect(context.project()?.id).toBe(2));

        filters.setProjects([1]);

        await settle(() => expect(context.missingNotice()).not.toBeNull());
        expect(context.project()).toEqual({ id: 2, name: 'Billing', pressed: null });
      });

      it('keeps the target’s Project when a level filter hides the target', async () => {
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
        const { context, levels } = open({ filters: fakeGlobalFilters() });
        await settle(() => expect(context.project()?.id).toBe(2));

        levels.set(['warn']);

        await settle(() => expect(context.missingNotice()).not.toBeNull());
        expect(context.project()?.name).toBe('Billing');
      });

      it('falls back to the single selected Project while the target is not among the records', async () => {
        answerContext(page([]), page([]));
        const { context } = open();

        await settle(() => expect(context.missingNotice()).not.toBeNull());
        expect(context.project()).toEqual({ id: 1, name: 'Shop', pressed: 'only' });
      });

      it('offers no Project scope while neither the target nor a single Project names one', async () => {
        answerContext(page([]), page([]));
        const { context } = open({ filters: fakeGlobalFilters({ project: [1, 2] }) });

        await settle(() => expect(context.missingNotice()).not.toBeNull());
        expect(context.project()).toBeNull();
      });

      it('forgets the earlier target’s Project when another context opens', async () => {
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            const params = new URL(request.url).searchParams;
            const first = params.get('from') === iso(-30_000) && params.get('order') !== 'asc';
            return HttpResponse.json(page(first ? [{ ...TARGET, project_id: 2 }] : []));
          }),
        );
        const { context, id, at } = open({ filters: fakeGlobalFilters() });
        await settle(() => expect(context.project()?.id).toBe(2));

        id.set('other');
        at.set(iso(3_600_000));

        await settle(() => expect(context.missingNotice()).not.toBeNull());
        expect(context.project()).toBeNull();
      });

      it('offers no Project scope outside a context', () => {
        const { context } = open({ id: '' });

        expect(context.project()).toBeNull();
      });
    });
  });

  describe('its shortcuts', () => {
    it('widens and leaves while a wider padding remains', () => {
      expect(open().context.shortcuts()).toEqual({
        title: 'Context',
        shortcuts: [
          { keys: [']'], action: 'Widen the context' },
          { keys: ['Escape'], action: 'Leave context' },
        ],
      });
    });

    it('only leaves at the widest padding', () => {
      expect(open({ pad: 600 }).context.shortcuts()).toEqual({
        title: 'Context',
        shortcuts: [{ keys: ['Escape'], action: 'Leave context' }],
      });
    });
  });
});
