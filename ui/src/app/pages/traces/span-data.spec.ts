import { describe, expect, it } from 'vitest';

import { TRACE } from '../../../mocks/trace-detail';
import { spanData } from './span-data';
import { traceWaterfall, WaterfallRow } from './trace-waterfall';

function rowWith(data: Record<string, unknown>, kind: 'span' | 'transaction' = 'transaction') {
  const trace =
    kind === 'transaction'
      ? { ...TRACE, transactions: [TRACE.transactions[0], { ...TRACE.transactions[1], data }] }
      : { ...TRACE, spans: [TRACE.spans[0], { ...TRACE.spans[1], data }] };
  const key = kind === 'transaction' ? 'be-root' : 'be-db';
  return traceWaterfall(trace, { showResources: false }).rows.find((row) => row.key === key)!;
}

function entries(row: WaterfallRow, errors = TRACE.errors) {
  return spanData(row, errors);
}

describe('spanData', () => {
  it('lists a span’s scalar attributes as text', () => {
    expect(entries(rowWith({ 'http.method': 'GET', retries: 2, cached: false }, 'span'))).toEqual([
      { key: 'http.method', value: 'GET', epochMs: null, link: null },
      { key: 'retries', value: '2', epochMs: null, link: null },
      { key: 'cached', value: 'false', epochMs: null, link: null },
    ]);
  });

  it('lifts the keys of a nested data object into the list', () => {
    expect(entries(rowWith({ data: { 'http.status_code': 200 } })).map((e) => e.key)).toEqual([
      'http.status_code',
    ]);
  });

  it('keeps a scalar data value under its own key', () => {
    expect(entries(rowWith({ data: 'raw' })).map((e) => [e.key, e.value])).toEqual([
      ['data', 'raw'],
    ]);
  });

  it('leaves out a data array, hidden keys, spans, nulls and objects', () => {
    const row = rowWith({
      data: [1],
      'sentry.op': 'http.client',
      'sentry.origin': 'auto',
      'network.protocol.name': 'http',
      ...Object.fromEntries(
        [
          'fetch_start',
          'worker_start',
          'redirect_start',
          'redirect_end',
          'connect_start',
          'connection_end',
          'request_start',
          'response_start',
          'response_end',
          'domain_lookup_start',
          'domain_lookup_end',
          'secure_connection_start',
        ].map((key) => [`http.request.${key}`, 12]),
      ),
      spans: 3,
      gone: null,
      obj: { a: 1 },
      kept: 'v',
    });

    expect(entries(row).map((entry) => entry.key)).toEqual(['kept']);
  });

  describe('timestamps', () => {
    const epochOf = (value: unknown) =>
      entries(rowWith({ timestamp: value })).map(({ value: text, epochMs }) => [text, epochMs])[0];

    it.each([
      [1782864000.25, 1782864000250],
      ['1782864000500', 1782864000500],
      [1e9, 1e12],
      [1e11, 1e11],
    ])('reads %s as an instant', (value, epochMs) => {
      expect(epochOf(value)).toEqual([String(value), epochMs]);
    });

    it.each([['yesterday'], [999_999_999], [1e14]])('leaves %s as text', (value) => {
      expect(epochOf(value)).toEqual([String(value), null]);
    });

    it('reads only timestamp and start_timestamp as instants', () => {
      const row = rowWith({ start_timestamp: 1782864000, other_timestamp: 1782864000 });

      expect(entries(row).map(({ key, epochMs }) => [key, epochMs])).toEqual([
        ['start_timestamp', 1782864000000],
        ['other_timestamp', null],
      ]);
    });
  });

  describe('links', () => {
    it('tags a release with the row’s Project', () => {
      expect(entries(rowWith({ release: 'be@1.0.0' }))[0].link).toEqual({
        kind: 'release',
        projectId: 2,
        version: 'be@1.0.0',
      });
    });

    it('tags a transaction with its name', () => {
      expect(entries(rowWith({ transaction: 'GET /api/checkout' }))[0].link).toEqual({
        kind: 'transaction',
        name: 'GET /api/checkout',
      });
    });

    it('tags an event_id that is an error in this trace with its Issue, ignoring dashes and case', () => {
      const error = { ...TRACE.errors[0], id: 'abcdef01-2345-6789-abcd-ef0123456789' };
      const row = rowWith({ event_id: 'ABCDEF0123456789ABCDEF0123456789' });

      expect(entries(row, [error])[0].link).toEqual({
        kind: 'event',
        issueId: 7,
        eventId: 'abcdef01-2345-6789-abcd-ef0123456789',
      });
    });

    it('leaves an event_id that is no error in this trace unlinked', () => {
      expect(entries(rowWith({ event_id: 'f00d' }))[0].link).toBeNull();
    });
  });
});
