import { describe, expect, it } from 'vitest';
import type { LogRecord } from '../tui-api.js';
import { logRecords, NO_RECORDS, RECORDS_KEPT, type LogRecordsAction } from './log-records.js';

function record(id: string, size = 10): LogRecord {
  return {
    id,
    project_id: 1,
    environment: 'production',
    release: null,
    timestamp: '2026-03-04T12:00:00Z',
    trace_id: null,
    level: 'warn',
    body: id,
    attributes: {},
    size,
  };
}

const named = (ids: string) => [...ids].map((id) => record(id));
const numbered = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => record(`${from + i}`));
const connected = (ids: string, hasMore = false): LogRecordsAction => ({
  type: 'connected',
  oldestFirst: named(ids),
  hasMore,
});
const arrived = (ids: string): LogRecordsAction => ({ type: 'arrived', records: named(ids) });
const moved = (by: number): LogRecordsAction => ({ type: 'moved', by });

function after(...actions: LogRecordsAction[]) {
  return actions.reduce(logRecords, NO_RECORDS);
}

function shown(...actions: LogRecordsAction[]): string {
  return after(...actions)
    .records.map(({ id }) => id)
    .join('');
}

describe('where recent Log Records and the live tail meet', () => {
  it('shows a record that both of them carry once', () => {
    expect(shown(connected('abc'), arrived('cd'), arrived('de'))).toBe('abcde');
  });

  it('fills in what was missed while disconnected', () => {
    expect(shown(connected('abc'), connected('bcde', true), arrived('ef'))).toBe('abcdef');
  });

  it('starts over when more was missed than can be filled in', () => {
    expect(shown(connected('abc'), connected('xyz', true))).toBe('xyz');
    expect(shown(connected('abc'), connected('xyz'))).toBe('abcxyz');
  });

  it('starts over although one held record is dated later than the missed ones', () => {
    expect(shown(connected('abF'), connected('xyzF', true))).toBe('xyzF');
    expect(after(connected('abF'), moved(-1), connected('xyzF', true))).toMatchObject({
      missedSome: true,
    });
  });

  it('does not bring back older records in place of newer ones when they are large', () => {
    const large = ['a', 'b', 'c', 'd'].map((id) => record(id, 4_000_000));
    const page: LogRecordsAction = { type: 'connected', oldestFirst: large, hasMore: false };

    expect(shown(page)).toBe('cd');
    expect(shown(page, page)).toBe('cd');
  });
});

describe('pausing', () => {
  it('holds the records on screen and counts the new ones', () => {
    const paused = after(connected('abc'), moved(-1), arrived('de'), arrived('ef'));

    expect(paused.records.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(paused).toMatchObject({ paused: true, selected: 1, arrived: 3 });
  });

  it('resumes at the bottom with everything that arrived', () => {
    const back = after(connected('abc'), moved(-1), arrived('de'), moved(1));

    expect(back.records.map(({ id }) => id).join('')).toBe('abcde');
    expect(back).toMatchObject({ paused: false, selected: 4, arrived: 0 });
    expect(shown(connected('abc'), moved(-2), arrived('de'), { type: 'resumed' })).toBe('abcde');
  });

  it('does not join records across a gap', () => {
    const paused = [connected('abc'), moved(-1), arrived('d'), connected('xyz', true)];

    expect(shown(...paused)).toBe('abc');
    expect(after(...paused)).toMatchObject({ arrived: 4, missedSome: true });
    expect(shown(...paused, moved(1))).toBe('xyz');
  });

  it('holds while a record is open, and only then when it was the last one', () => {
    const open = [connected('abc'), { type: 'held' }, arrived('d')] as const;

    expect(after(...open)).toMatchObject({ paused: true, selected: 2, arrived: 1 });
    expect(shown(...open, { type: 'released' })).toBe('abcd');
    expect(
      after(connected('abc'), moved(-1), { type: 'held' }, { type: 'released' }),
    ).toMatchObject({ paused: true, selected: 1 });
  });

  it('has nothing to hold without records', () => {
    expect(after(moved(-1), { type: 'held' }, arrived('a'))).toMatchObject({ paused: false });
  });
});

describe('what is kept', () => {
  const many = (from: number, count: number): LogRecordsAction => ({
    type: 'arrived',
    records: numbered(from, count),
  });

  it('is the newest records, live and paused', () => {
    const live = after(many(0, RECORDS_KEPT + 7));
    expect(live.records).toHaveLength(RECORDS_KEPT);
    expect(live.records[0]?.id).toBe('7');

    const paused = [many(0, 5), moved(-1), many(5, RECORDS_KEPT), many(1_000, 10)];
    const held = after(...paused);
    expect(held.waiting).toHaveLength(RECORDS_KEPT);
    expect(held).toMatchObject({ arrived: RECORDS_KEPT + 10, missedSome: false });
    expect(after(...paused, { type: 'resumed' }).records[0]?.id).toBe('15');
  });

  it('is fewer of them when they are large', () => {
    const large = ['a', 'b', 'c'].map((id) => record(id, 5_000_000));

    expect(after({ type: 'arrived', records: large }).records.map(({ id }) => id)).toEqual([
      'b',
      'c',
    ]);
    expect(after({ type: 'arrived', records: [record('huge', 50_000_000)] }).records).toHaveLength(
      1,
    );
  });
});
