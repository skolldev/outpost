import { describe, expect, it } from 'vitest';

import { LogRecord, TraceDetail, TraceError, TraceSpan, TraceTransaction } from '../../core/models';
import { NO_ERRORS, RESOURCE_SPAN, TRACE } from '../../../mocks/trace-detail';
import { traceWaterfall } from './trace-waterfall';

const START = Date.parse('2026-07-01T00:00:00.000Z');

function at(offsetMs: number): string {
  return new Date(START + offsetMs).toISOString();
}

function lastingMs(durationMs: number): TraceDetail {
  return {
    ...NO_ERRORS,
    logs: [],
    transactions: [
      { ...TRACE.transactions[0], end_ts: at(durationMs), duration_ms: durationMs },
      TRACE.transactions[1],
    ],
  };
}

function errorAt(offsetMs: number, overrides: Partial<TraceError> = {}): TraceError {
  return { ...TRACE.errors[0], timestamp: at(offsetMs), ...overrides };
}

function logAt(offsetMs: number, overrides: Partial<LogRecord> = {}): LogRecord {
  return { ...TRACE.logs[0], id: `log-${offsetMs}`, timestamp: at(offsetMs), ...overrides };
}

function waterfall(trace: TraceDetail, showResources = false) {
  return traceWaterfall(trace, { showResources });
}

describe('traceWaterfall', () => {
  describe('rows', () => {
    it('hangs each span off its parent, depth first, children in start order', () => {
      const late: TraceSpan = {
        ...TRACE.spans[0],
        id: 'span-late',
        span_id: 'fe-late',
        description: 'render cart',
        start_ts: at(330),
        end_ts: at(340),
      };
      const early: TraceSpan = { ...late, id: 'span-early', span_id: 'fe-early', start_ts: at(10) };
      const lateRoot: TraceTransaction = {
        ...TRACE.transactions[0],
        id: 'txn-late',
        span_id: 'late-root',
        start_ts: at(400),
        end_ts: at(450),
      };

      const rows = waterfall({
        ...TRACE,
        transactions: [lateRoot, ...TRACE.transactions],
        spans: [late, ...TRACE.spans, early],
      }).rows;

      expect(rows.map((row) => [row.key, row.depth, row.parentKey])).toEqual([
        ['fe-root', 0, null],
        ['fe-early', 1, 'fe-root'],
        ['fe-fetch', 1, 'fe-root'],
        ['be-root', 2, 'fe-fetch'],
        ['be-db', 3, 'be-root'],
        ['fe-late', 1, 'fe-root'],
        ['late-root', 0, null],
      ]);
    });

    it('draws a span that shares its id with a transaction once, as the transaction', () => {
      const duplicate: TraceSpan = { ...TRACE.spans[1], id: 'span-dup', span_id: 'be-root' };

      const rows = waterfall({ ...TRACE, spans: [...TRACE.spans, duplicate] }).rows;

      expect(rows.filter((row) => row.key === 'be-root').map((row) => row.kind)).toEqual([
        'transaction',
      ]);
    });

    it('titles a span by its description, else its op, else its id', () => {
      const bare: TraceSpan = { ...TRACE.spans[1], description: null, op: null, span_id: 'bare' };
      const opOnly: TraceSpan = { ...bare, id: 'op-only', span_id: 'op-only', op: 'db' };

      const titles = waterfall({ ...TRACE, spans: [bare, opOnly] }).rows.map((row) => row.title);

      expect(titles).toEqual(['/checkout', 'GET /api/checkout', 'bare', 'db']);
    });

    it('places each bar at its share of the window, at least half a percent wide', () => {
      const instant: TraceSpan = {
        ...TRACE.spans[1],
        span_id: 'instant',
        start_ts: at(400),
        end_ts: at(400),
      };

      const rows = waterfall({ ...NO_ERRORS, spans: [...TRACE.spans, instant] }).rows;
      const bar = (key: string) => {
        const row = rows.find((candidate) => candidate.key === key)!;
        return [row.offsetMs, row.durationMs, row.leftPct, row.widthPct, row.endPct];
      };

      expect(bar('be-db')).toEqual([120, 160, 24, 32, 56]);
      expect(bar('instant')).toEqual([400, 0, 80, 0.5, 80.5]);
    });

    it('hides resource spans unless asked to show them', () => {
      const trace = { ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN] };

      expect(waterfall(trace).rows.map((row) => row.key)).not.toContain('fe-res');
      expect(waterfall(trace, true).rows.map((row) => row.key)).toContain('fe-res');
    });
  });

  describe('the window', () => {
    it('runs from the first to the last span', () => {
      expect(waterfall(NO_ERRORS).window).toEqual({ start: START, total: 500 });
    });

    it('widens to an error or log record outside the spans', () => {
      const trace: TraceDetail = {
        ...TRACE,
        errors: [{ ...TRACE.errors[0], timestamp: at(900) }],
        logs: [{ ...TRACE.logs[0], timestamp: at(-100) }],
      };

      expect(waterfall(trace).window).toEqual({ start: START - 100, total: 1000 });
    });

    it('lasts one millisecond when everything happened at one instant', () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [],
        spans: [],
        logs: [],
        errors: [{ ...TRACE.errors[0], timestamp: at(0) }],
      };

      expect(waterfall(trace).window).toEqual({ start: START, total: 1 });
    });
  });

  describe('the time axis', () => {
    const labels = (trace: TraceDetail) => waterfall(trace).axis.map((tick) => tick.text);

    it('marks the window in even steps from its start, each at its share', () => {
      expect(waterfall(NO_ERRORS).axis).toEqual([
        { left: 0, text: '0' },
        { left: 20, text: '100ms' },
        { left: 40, text: '200ms' },
        { left: 60, text: '300ms' },
        { left: 80, text: '400ms' },
      ]);
    });

    it('marks only the start of a trace that took no measurable time', () => {
      const trace: TraceDetail = {
        ...NO_ERRORS,
        transactions: [{ ...TRACE.transactions[0], end_ts: at(0), duration_ms: 0 }],
        spans: [],
        logs: [],
      };

      expect(labels(trace)).toEqual(['0']);
    });

    it.each([
      [1_000, ['0', '200ms', '400ms', '600ms', '800ms']],
      [2_400, ['0', '500ms', '1s', '1.5s', '2s']],
      [9_000, ['0', '2s', '4s', '6s', '8s']],
      [20_000, ['0', '5s', '10s', '15s']],
      [40_000, ['0', '10s', '20s', '30s']],
      [60_000, ['0', '15s', '30s', '45s']],
      [100_000, ['0', '30s', '1m', '1.5m']],
      [480_000, ['0', '2m', '4m', '6m']],
      [720_000, ['0', '5m', '10m']],
      [2_400_000, ['0', '10m', '20m', '30m']],
      [3_600_000, ['0', '15m', '30m', '45m']],
      [7_200_000, ['0', '30m', '1h', '1.5h']],
      [10_800_000, ['0', '1h', '2h']],
      [28_800_000, ['0', '2h', '4h', '6h']],
      [43_200_000, ['0', '6h']],
      [172_800_000, ['0', '12h', '24h', '36h']],
      [604_800_000, ['0', '48h', '96h', '144h']],
    ])('picks a round step for a %i ms trace, at most five ticks', (durationMs, expected) => {
      expect(labels(lastingMs(durationMs))).toEqual(expected);
    });
  });

  describe('error markers on a row', () => {
    const markersOn = (trace: TraceDetail, key: string) =>
      waterfall(trace).rows.find((row) => row.key === key)!;

    it('sits at the time the error happened, named with its time from the start', () => {
      const row = markersOn(TRACE, 'be-root');

      expect(row.errorMarkers).toEqual([
        {
          error: TRACE.errors[0],
          leftPct: 50,
          offsetMs: 250,
          label: 'IllegalStateException: order 4711 has no customer at +250ms',
        },
      ]);
      expect(row.errorSummary).toBe(
        '1 error: IllegalStateException: order 4711 has no customer at +250ms',
      );
    });

    it('stays inside the window at its very end', () => {
      const row = markersOn({ ...TRACE, errors: [errorAt(500)] }, 'be-root');

      expect(row.errorMarkers.map((marker) => marker.leftPct)).toEqual([100]);
    });

    it('names every error on a span with more than one, the type alone without a message', () => {
      const timeout = errorAt(150, { id: 'evt-2', exception_type: 'TimeoutError', message: null });

      const row = markersOn({ ...TRACE, errors: [TRACE.errors[0], timeout] }, 'be-root');

      expect(row.errorSummary).toBe(
        '2 errors: IllegalStateException: order 4711 has no customer at +250ms; TimeoutError at +150ms',
      );
    });
  });

  describe('log record markers', () => {
    const markers = (logs: LogRecord[]) => waterfall({ ...NO_ERRORS, logs }).logMarkers;

    it('gathers records close in time into one marker, coloured by the most severe', () => {
      const result = markers([
        logAt(200, { body: 'first' }),
        logAt(204, { body: 'second', level: 'error' }),
        logAt(400, { body: 'later' }),
      ]);

      expect(
        result.map(({ label, leftPct, level, nearEnd }) => [label, leftPct, level, nearEnd]),
      ).toEqual([
        ['2 log records from +200ms to +204ms', 40, 'error', false],
        ['Log: later', 80, 'info', false],
      ]);
      expect(result[0].entries.map((entry) => [entry.body, entry.offsetMs])).toEqual([
        ['first', 200],
        ['second', 204],
      ]);
    });

    it('names a group at one moment by that moment', () => {
      const result = markers([logAt(200), logAt(200, { id: 'log-again' })]);

      expect(result.map((marker) => marker.label)).toEqual(['2 log records at +200ms']);
    });

    it('keeps records exactly the clustering distance apart as two markers', () => {
      const trace: TraceDetail = { ...lastingMs(1000), logs: [logAt(200), logAt(215)] };

      expect(waterfall(trace).logMarkers).toHaveLength(2);
    });

    it('flips a marker near the end of the window to sit inside it', () => {
      const result = markers([logAt(494), logAt(500), logAt(0)]);

      expect(result.map(({ leftPct, nearEnd }) => [leftPct, nearEnd])).toEqual([
        [0, false],
        [98.8, true],
      ]);
      expect(markers([logAt(475)])[0].nearEnd).toBe(false);
    });

    it('spreads records over a trace with no transactions or spans', () => {
      const trace: TraceDetail = {
        ...TRACE,
        transactions: [],
        spans: [],
        logs: [logAt(0), logAt(1000)],
        errors: [errorAt(500)],
      };

      expect(waterfall(trace).logMarkers.map((marker) => marker.leftPct)).toEqual([0, 100]);
    });
  });

  describe('errors without a shown span', () => {
    it('leave the rows for their own lane, earliest first, saying why', () => {
      const trace: TraceDetail = {
        ...TRACE,
        errors: [
          errorAt(400, { id: 'evt-late', span_id: 'gone' }),
          errorAt(100, { id: 'evt-early', span_id: null, exception_type: null, message: null }),
        ],
      };

      const result = waterfall(trace);

      expect(result.unlinkedErrors.map(({ label, leftPct }) => [label, leftPct])).toEqual([
        ['Error at +100ms', 20],
        [
          'IllegalStateException: order 4711 has no customer at +400ms, on span gone, which wasn’t received',
          80,
        ],
      ]);
      expect(result.unlinkedErrorsTitle).toBe('Errors not linked to a span');
      expect(result.rows.every((row) => row.errorMarkers.length === 0)).toBe(true);
    });

    it('stay in the lane while their resource span is hidden, and move onto it once shown', () => {
      const trace: TraceDetail = {
        ...TRACE,
        spans: [...TRACE.spans, RESOURCE_SPAN],
        errors: [errorAt(250, { span_id: 'fe-res' })],
      };

      const hidden = waterfall(trace);
      const shown = waterfall(trace, true);

      expect(hidden.unlinkedErrors.map((marker) => marker.label)).toEqual([
        'IllegalStateException: order 4711 has no customer at +250ms, on resource span fe-res, hidden with resource spans',
      ]);
      expect(hidden.unlinkedErrorsTitle).toBe('Errors not on a shown span');
      expect(shown.unlinkedErrors).toEqual([]);
      expect(shown.rows.find((row) => row.key === 'fe-res')!.errorMarkers).toHaveLength(1);
    });
  });

  describe('locate', () => {
    it('tells a shown span from a hidden resource span and one never received', () => {
      const trace = { ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN] };

      expect(['be-db', 'be-root', 'fe-res', 'gone'].map(waterfall(trace).locate)).toEqual([
        'shown',
        'shown',
        'hidden-resource',
        'not-received',
      ]);
      expect(waterfall(trace, true).locate('fe-res')).toBe('shown');
    });
  });

  describe('the summary, which matches the Traces list', () => {
    const WINDOW_TITLE =
      'Window: from the first to the last transaction, span, error or log record received for this trace.';

    it('reports the root transaction’s received duration and the spans received', () => {
      expect(waterfall(TRACE).summary).toEqual({
        durationLabel: '500ms',
        durationTitle: 'Duration received for the root transaction, /checkout.',
        spanCountLabel: '2 spans',
        environmentNames: ['prod'],
        projectIds: [1, 2],
        resourceSpanCount: 0,
      });
    });

    it('labels the root and the window when telemetry outside the root widens it', () => {
      const summary = waterfall({ ...TRACE, logs: [...TRACE.logs, logAt(1700)] }).summary;

      expect(summary.durationLabel).toBe('500ms root · 1.70s window');
      expect(summary.durationTitle).toBe(
        `Duration received for the root transaction, /checkout. ${WINDOW_TITLE}`,
      );
    });

    it('reports only the window when no transaction was received', () => {
      const summary = waterfall({ ...TRACE, transactions: [], spans: [TRACE.spans[0]] }).summary;

      expect([summary.durationLabel, summary.durationTitle, summary.spanCountLabel]).toEqual([
        '270ms window',
        WINDOW_TITLE,
        '1 span',
      ]);
    });

    it('counts hidden resource spans, leaving out one drawn as its transaction', () => {
      const asTransaction = { ...RESOURCE_SPAN, id: 'span-dup', span_id: 'be-root' };
      const trace = { ...TRACE, spans: [...TRACE.spans, RESOURCE_SPAN, asTransaction] };

      expect(waterfall(trace).summary.spanCountLabel).toBe('4 spans (1 hidden)');
      expect(waterfall(trace, true).summary.spanCountLabel).toBe('4 spans');
      expect(waterfall(trace).summary.resourceSpanCount).toBe(2);
    });

    const transaction = (
      id: string,
      startTs: string,
      durationMs: number,
      parentSpanId: string | null = null,
    ): TraceTransaction => ({
      ...TRACE.transactions[0],
      id,
      span_id: `${id}-span`,
      parent_span_id: parentSpanId,
      name: id,
      start_ts: startTs,
      duration_ms: durationMs,
    });

    describe.each([
      {
        rule: 'a parentless transaction before an earlier child',
        root: transaction('root', '2026-07-01T00:00:00.000Z', 300),
        other: transaction('child', '2026-06-30T23:59:59.000Z', 400, 'elsewhere'),
      },
      {
        rule: 'the earliest of two parentless transactions',
        root: transaction('root', '2026-07-01T00:00:00.000Z', 300),
        other: transaction('a-later', '2026-07-01T00:00:00.100Z', 400),
      },
      {
        rule: 'the lower id when two start together',
        root: transaction('a-root', '2026-07-01T00:00:00.000Z', 300),
        other: transaction('z-twin', '2026-07-01T00:00:00.000Z', 400),
      },
      {
        rule: 'the lower id when two start on the same whole second',
        root: transaction('a-root', '2026-07-01T00:00:00Z', 300),
        other: transaction('z-twin', '2026-07-01T00:00:00Z', 400),
      },
      {
        rule: 'the earlier microsecond within one millisecond',
        root: transaction('z-root', '2026-07-01T00:00:00.000100Z', 300),
        other: transaction('a-later', '2026-07-01T00:00:00.000900Z', 400),
      },
      {
        rule: 'a sub-millisecond start before a later millisecond',
        root: transaction('z-root', '2026-07-01T00:00:00.000900Z', 300),
        other: transaction('a-later', '2026-07-01T00:00:00.100000Z', 400),
      },
      {
        rule: 'the earlier start across a second boundary',
        root: transaction('z-root', '2026-07-01T00:00:00.900Z', 300),
        other: transaction('a-later', '2026-07-01T00:00:01.100Z', 400),
      },
    ])('takes as root $rule, as the list does', ({ root, other }) => {
      it.each([
        ['root first', [root, other]],
        ['root last', [other, root]],
      ])('with the %s', (_, transactions) => {
        const summary = waterfall({ ...TRACE, transactions }).summary;

        expect(summary.durationTitle).toMatch(
          new RegExp(`^Duration received for the root transaction, ${root.name}\\.`),
        );
        expect(summary.durationLabel).toMatch(/^300ms/);
      });
    });
  });

  describe('the way to the errors', () => {
    const errorsOn = (...spans: [string | null, number][]): TraceDetail => ({
      ...TRACE,
      spans: [...TRACE.spans, RESOURCE_SPAN],
      errors: spans.map(([spanId, offset], index) =>
        errorAt(offset, { id: `evt-${index}`, span_id: spanId }),
      ),
    });

    it('lists errors on received spans in time order, named by the row drawn for them', () => {
      const trace = errorsOn(
        ['be-db', 130],
        [null, 50],
        ['fe-res', 20],
        ['be-root', 110],
        ['gone', 5],
      );

      expect(
        waterfall(trace).errorTargets.map(({ spanKey, spanTitle }) => [spanKey, spanTitle]),
      ).toEqual([
        ['fe-res', '/assets/main.js'],
        ['be-root', 'GET /api/checkout'],
        ['be-db', 'SELECT * FROM orders'],
      ]);
    });

    it('names an error’s span after the first of several spans sharing its id, as the row does', () => {
      const first: TraceSpan = {
        ...TRACE.spans[1],
        id: 'span-a',
        span_id: 'shared',
        description: 'first',
      };
      const second: TraceSpan = { ...first, id: 'span-b', description: 'second' };
      const trace = {
        ...TRACE,
        spans: [first, second],
        errors: [errorAt(250, { span_id: 'shared' })],
      };

      const result = waterfall(trace);

      expect(result.errorTargets.map((target) => target.spanTitle)).toEqual(['first']);
      expect(result.rows.find((row) => row.key === 'shared')!.title).toBe('first');
    });

    it.each([
      ['the error next in time', 'be-root', 'be-db'],
      ['round to the first after the last', 'be-db', 'fe-fetch'],
      ['to the first from a span not received', 'gone', 'fe-fetch'],
      ['to the first with nothing open', null, 'fe-fetch'],
    ])('goes on to %s', (_, current, next) => {
      const trace = errorsOn(['fe-fetch', 60], ['be-root', 110], ['be-db', 130]);

      expect(waterfall(trace).nextErrorSpan(current)).toBe(next);
    });

    it('skips the open span’s later errors', () => {
      const trace = errorsOn(['be-root', 250], ['be-root', 255], ['be-db', 270]);

      expect(waterfall(trace).nextErrorSpan('be-root')).toBe('be-db');
    });

    it('stays on the only span with errors', () => {
      const trace = errorsOn(['be-root', 250], ['be-root', 255]);

      expect(waterfall(trace).nextErrorSpan('be-root')).toBe('be-root');
    });

    it('goes nowhere in a trace without errors', () => {
      expect(waterfall(NO_ERRORS).nextErrorSpan(null)).toBeNull();
    });
  });

  describe('folding', () => {
    const sibling: TraceSpan = {
      ...TRACE.spans[0],
      id: 'span-sibling',
      span_id: 'fe-sibling',
      start_ts: at(330),
      end_ts: at(340),
    };
    const tree = waterfall({ ...NO_ERRORS, spans: [...TRACE.spans, sibling] });
    const keys = (rows: readonly { key: string }[]) => rows.map((row) => row.key);

    it('folds away a collapsed span’s descendants and keeps its later siblings', () => {
      expect(keys(tree.visible(new Set(['fe-fetch'])))).toEqual([
        'fe-root',
        'fe-fetch',
        'fe-sibling',
      ]);
      expect(keys(tree.visible(new Set(['be-root', 'fe-root'])))).toEqual(['fe-root']);
      expect(keys(tree.visible(new Set()))).toEqual(keys(tree.rows));
    });

    it('lists a span’s ancestors nearest first', () => {
      expect(tree.ancestorsOf('be-db')).toEqual(['be-root', 'fe-fetch', 'fe-root']);
      expect(tree.ancestorsOf('fe-root')).toEqual([]);
      expect(tree.ancestorsOf('gone')).toEqual([]);
    });
  });
});
