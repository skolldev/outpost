import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { FakeEventSource, LOG, latestSource, many } from '../../../mocks/logs-page';
import { LogFilters, LogRecord } from '../../core/models';
import { RangeHold } from '../../core/range-hold';
import { SelfMonitoring } from '../../core/self-monitoring';
import { LIVE_TAIL_HOLD, LivePause, liveTail } from './live-tail';

const realEventSource = globalThis.EventSource;

beforeEach(() => {
  FakeEventSource.instances = [];
  globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
});

afterEach(() => {
  globalThis.EventSource = realEventSource;
});

function setup(init: { enabled?: boolean; rows?: LogRecord[] } = {}) {
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
  const enabled = signal(init.enabled ?? true);
  const filters = signal<LogFilters>({ level: ['error'] });
  const paused = signal<LivePause | null>(null);
  const rows = signal<LogRecord[]>(init.rows ?? [LOG]);
  const tail = TestBed.runInInjectionContext(() => liveTail({ enabled, filters, paused, rows }));
  TestBed.tick();
  return { enabled, filters, paused, rows, tail };
}

const arrival = (id: string, body = id): LogRecord => ({ ...LOG, id, body });

const ids = (records: readonly LogRecord[]) => records.map((record) => record.id);

describe('liveTail', () => {
  it('connects to the tail of the current filters once enabled', () => {
    const { tail } = setup();

    expect(FakeEventSource.instances).toHaveLength(1);
    const params = new URL(latestSource().url, 'http://localhost').searchParams;
    expect(params.getAll('level')).toEqual(['error']);
    expect(params.get('live')).toBe('true');
    expect(tail.connection()).toBe('connecting');
    expect(tail.status()).toBe('Connecting…');
    expect(tail.tone()).toBe('var(--level-warn)');
  });

  it('stays disconnected while disabled', () => {
    const { enabled } = setup({ enabled: false });

    expect(FakeEventSource.instances).toHaveLength(0);
    enabled.set(true);
    TestBed.tick();

    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('reports each connection state with its label and tone', () => {
    const { tail } = setup();
    const source = latestSource();

    source.open();
    expect([tail.connection(), tail.status(), tail.tone()]).toEqual([
      'open',
      'Streaming',
      'var(--level-success)',
    ]);

    source.fail(FakeEventSource.CONNECTING);
    expect([tail.connection(), tail.status(), tail.tone()]).toEqual([
      'reconnecting',
      'Reconnecting…',
      'var(--level-warn)',
    ]);

    source.open();
    expect(tail.status()).toBe('Streaming');

    source.fail(FakeEventSource.CLOSED);
    expect([tail.connection(), tail.status(), tail.tone()]).toEqual([
      'closed',
      'Disconnected',
      'var(--level-error)',
    ]);
  });

  it('logs trouble once it lasts, then the recovery', () => {
    setup();
    const log = vi.spyOn(TestBed.inject(SelfMonitoring), 'log');
    const source = latestSource();
    const lines = () => log.mock.calls.map(([level, message]) => `${level} ${message}`);

    source.open();
    source.fail(FakeEventSource.CONNECTING);
    source.fail(FakeEventSource.CONNECTING);
    expect(lines()).toEqual(['debug Live tail connected']);

    source.fail(FakeEventSource.CONNECTING);
    source.fail(FakeEventSource.CONNECTING);
    source.open();
    source.fail(FakeEventSource.CLOSED);
    expect(lines().slice(1)).toEqual([
      'warn Live tail keeps reconnecting',
      'info Live tail recovered',
      'warn Live tail closed',
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('level=error');
  });

  it('says why an open stream is held', () => {
    const { tail, paused } = setup();
    latestSource().open();

    paused.set('scrolled-down');
    expect(tail.status()).toBe('Held while scrolled down');
    expect(tail.tone()).toBe('var(--muted-foreground)');

    paused.set('record-open');
    expect(tail.status()).toBe('Held while a record is open');
    expect(tail.tone()).toBe('var(--muted-foreground)');
  });

  it('opens a new connection to the same tail on reconnect, keeping its rows', () => {
    const { tail, rows } = setup();
    const source = latestSource();
    source.open();
    source.emit(arrival('log-9'));
    source.fail(FakeEventSource.CLOSED);

    tail.reconnect();
    TestBed.tick();

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(source.closed).toBe(true);
    expect(latestSource().url).toBe(source.url);
    expect(tail.connection()).toBe('connecting');
    expect(ids(rows())).toEqual(['log-9', 'log-1']);
    expect(tail.boundary()).toBe('log-1');
  });

  it('reconnects again after a second drop', () => {
    const { tail } = setup();
    latestSource().fail(FakeEventSource.CLOSED);
    tail.reconnect();
    TestBed.tick();

    latestSource().fail(FakeEventSource.CLOSED);
    tail.reconnect();
    TestBed.tick();

    expect(FakeEventSource.instances).toHaveLength(3);
    expect(FakeEventSource.instances.filter((source) => source.closed)).toHaveLength(2);
  });

  it('marks the newest loaded record as where live arrivals end', () => {
    const { tail, rows } = setup();

    latestSource().emit(arrival('log-5'));

    expect(tail.boundary()).toBe('log-1');
    expect(ids(rows())).toEqual(['log-5', 'log-1']);
  });

  it('has no boundary when it starts on an empty list', () => {
    const { tail, rows } = setup({ rows: [] });

    latestSource().emit(arrival('log-6'));

    expect(tail.boundary()).toBeNull();
    expect(ids(rows())).toEqual(['log-6']);
  });

  it('ignores a message that is not a log record', () => {
    const { tail, rows } = setup();
    const source = latestSource();
    source.open();

    source.onmessage?.({ data: 'not json' } as MessageEvent<string>);

    expect(ids(rows())).toEqual(['log-1']);
    expect(tail.lastArrivalLabel()).toBe('no records yet');
  });

  it('holds arrivals while paused and shows them on request', () => {
    const { tail, rows, paused } = setup();
    const source = latestSource();
    paused.set('record-open');

    source.emit(arrival('log-7'));
    source.emit(arrival('log-8'));
    TestBed.tick();

    expect(ids(rows())).toEqual(['log-1']);
    expect(ids(tail.pending())).toEqual(['log-8', 'log-7']);

    tail.flush();

    expect(ids(rows())).toEqual(['log-8', 'log-7', 'log-1']);
    expect(tail.pending()).toEqual([]);
    source.emit(arrival('log-9'));
    TestBed.tick();
    expect(ids(tail.pending())).toEqual(['log-9']);
    expect(ids(rows())).toEqual(['log-8', 'log-7', 'log-1']);
  });

  it('releases held arrivals once unpaused', () => {
    const { tail, rows, paused } = setup();
    const source = latestSource();
    paused.set('scrolled-down');
    source.emit(arrival('log-7'));
    TestBed.tick();

    paused.set(null);
    TestBed.tick();

    expect(ids(rows())).toEqual(['log-7', 'log-1']);
    expect(tail.pending()).toEqual([]);
    source.emit(arrival('log-8'));
    expect(ids(rows())).toEqual(['log-8', 'log-7', 'log-1']);
  });

  it('keeps every loaded row when it starts', () => {
    const { rows } = setup({ rows: many(501, 'loaded') });

    latestSource().open();

    expect(rows()).toHaveLength(501);
  });

  it('keeps the newest records when the stream outgrows its buffer', () => {
    const { tail, rows } = setup({ rows: [] });
    const source = latestSource();

    many(501, 'tick').forEach((record) => source.emit(record));

    expect(tail.buffer).toBe(500);
    expect(rows()).toHaveLength(500);
    expect(rows()[0].body).toBe('tick 500');
    expect(rows().at(-1)!.body).toBe('tick 1');
  });

  it('caps held records to its buffer, as they arrive and when they are shown', () => {
    const { tail, rows, paused } = setup();
    const source = latestSource();
    paused.set('scrolled-down');
    many(501, 'held').forEach((record) => source.emit(record));
    expect(tail.pending()).toHaveLength(500);
    source.emit(arrival('extra', 'one more'));
    expect(tail.pending()).toHaveLength(500);

    tail.flush();

    expect(rows()).toHaveLength(500);
    expect(rows()[0].body).toBe('one more');
    expect(rows().at(-1)!.body).toBe('held 2');
  });

  it('drops streamed and held records when disabled, and starts clean when enabled again', () => {
    const { tail, rows, paused, enabled } = setup();
    const source = latestSource();
    source.open();
    source.emit(arrival('log-6'));
    paused.set('record-open');
    source.emit(arrival('log-7'));
    TestBed.tick();

    enabled.set(false);
    TestBed.tick();

    expect(source.closed).toBe(true);
    expect(rows()).toEqual([]);
    expect(tail.pending()).toEqual([]);
    expect(tail.boundary()).toBeNull();

    rows.set([LOG]);
    paused.set(null);
    enabled.set(true);
    TestBed.tick();

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(tail.boundary()).toBe('log-1');
    expect(ids(rows())).toEqual(['log-1']);
    expect(tail.pending()).toEqual([]);
  });

  it('leaves the rows alone when it was never enabled', () => {
    const { rows } = setup({ enabled: false });

    expect(ids(rows())).toEqual(['log-1']);
  });

  it('starts over on the new tail when the filters change', () => {
    const { tail, rows, paused, filters } = setup();
    const source = latestSource();
    source.emit(arrival('log-6'));
    paused.set('record-open');
    source.emit(arrival('log-7'));
    TestBed.tick();

    filters.set({ level: ['warn'] });
    TestBed.tick();

    expect(source.closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(new URL(latestSource().url, 'http://localhost').searchParams.get('level')).toBe('warn');
    expect(rows()).toEqual([]);
    expect(tail.pending()).toEqual([]);
    expect(tail.boundary()).toBeNull();
    expect(tail.connection()).toBe('connecting');
  });

  it('keeps its connection when the filters change to equal ones', () => {
    const { filters } = setup();

    filters.set({ level: ['error'] });
    TestBed.tick();

    expect(FakeEventSource.instances).toHaveLength(1);
  });

  describe('last arrival', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('says nothing until the stream opens, then that no records have arrived', () => {
      const { tail } = setup();
      expect(tail.lastArrivalLabel()).toBeNull();

      latestSource().open();

      expect(tail.lastArrivalLabel()).toBe('no records yet');
    });

    it('ticks coarsely after the last record', () => {
      const { tail } = setup();
      const source = latestSource();
      source.open();
      source.emit(arrival('log-8'));
      expect(tail.lastArrivalLabel()).toBe('last record just now');

      vi.advanceTimersByTime(24_000);
      expect(tail.lastArrivalLabel()).toBe('last record 20 s ago');
      vi.advanceTimersByTime(5_000);
      expect(tail.lastArrivalLabel()).toBe('last record 20 s ago');
      vi.advanceTimersByTime(110_000);
      expect(tail.lastArrivalLabel()).toBe('last record 2 min ago');
      vi.advanceTimersByTime(3_600_000);
      expect(tail.lastArrivalLabel()).toBe('last record over an hour ago');
    });

    it('moves to the next step exactly at 10 s, 1 min and 1 h', () => {
      const { tail } = setup();
      latestSource().emit(arrival('log-8'));

      vi.advanceTimersByTime(5_000);
      expect(tail.lastArrivalLabel()).toBe('last record just now');
      vi.advanceTimersByTime(5_000);
      expect(tail.lastArrivalLabel()).toBe('last record 10 s ago');
      vi.advanceTimersByTime(45_000);
      expect(tail.lastArrivalLabel()).toBe('last record 50 s ago');
      vi.advanceTimersByTime(5_000);
      expect(tail.lastArrivalLabel()).toBe('last record 1 min ago');
      vi.advanceTimersByTime(3_535_000);
      expect(tail.lastArrivalLabel()).toBe('last record 59 min ago');
      vi.advanceTimersByTime(5_000);
      expect(tail.lastArrivalLabel()).toBe('last record over an hour ago');
    });

    it('counts from the newest arrival', () => {
      const { tail } = setup();
      const source = latestSource();
      source.emit(arrival('log-7'));
      vi.advanceTimersByTime(30_000);

      source.emit(arrival('log-8'));

      expect(tail.lastArrivalLabel()).toBe('last record just now');
    });

    it('keeps the last arrival through a dropped connection', () => {
      const { tail } = setup();
      const source = latestSource();
      source.open();
      source.emit(arrival('log-8'));
      vi.advanceTimersByTime(45_000);

      source.fail(FakeEventSource.CONNECTING);

      expect(tail.lastArrivalLabel()).toBe('last record 40 s ago');
    });

    it('forgets the last arrival when disabled', () => {
      const { tail, enabled } = setup();
      latestSource().emit(arrival('log-8'));

      enabled.set(false);
      TestBed.tick();
      enabled.set(true);
      TestBed.tick();
      latestSource().open();

      expect(tail.lastArrivalLabel()).toBe('no records yet');
    });

    it('stops ticking when disabled', () => {
      const { enabled } = setup();
      expect(vi.getTimerCount()).toBe(1);

      enabled.set(false);
      TestBed.tick();

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('the global time range', () => {
    it('is held while enabled and released when disabled', () => {
      const { enabled } = setup({ enabled: false });
      const hold = TestBed.inject(RangeHold);
      expect(hold.reason()).toBeNull();

      enabled.set(true);
      TestBed.tick();
      expect(hold.reason()).toBe(LIVE_TAIL_HOLD);
      expect(LIVE_TAIL_HOLD).toBe('Live tail ignores the time range');

      enabled.set(false);
      TestBed.tick();
      expect(hold.reason()).toBeNull();
    });

    it('is released, and the connection closed, when its injector is destroyed', () => {
      setup();
      const hold = TestBed.inject(RangeHold);
      const source = latestSource();
      expect(hold.reason()).toBe(LIVE_TAIL_HOLD);

      TestBed.resetTestingModule();

      expect(hold.reason()).toBeNull();
      expect(source.closed).toBe(true);
    });
  });
});
