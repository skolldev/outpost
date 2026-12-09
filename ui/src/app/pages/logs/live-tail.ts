import { Signal, WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';

import { Api } from '../../core/api';
import { LogFilters, LogRecord } from '../../core/models';
import { RangeHold } from '../../core/range-hold';

const LIVE_BUFFER = 500;
const ARRIVAL_TICK_MS = 5000;
const SECOND_MS = 1000;

export const LIVE_TAIL_HOLD = 'Live tail ignores the time range';

export type LiveConnection = 'connecting' | 'open' | 'reconnecting' | 'closed';

export type LivePause = 'scrolled-down' | 'record-open';

export interface LiveTail {
  readonly connection: Signal<LiveConnection>;
  readonly status: Signal<string>;
  readonly tone: Signal<string>;
  readonly boundary: Signal<string | null>;
  readonly pending: Signal<readonly LogRecord[]>;
  readonly lastArrivalLabel: Signal<string | null>;
  readonly buffer: number;
  reconnect(): void;
  flush(): void;
}

export function liveTail(options: {
  enabled: Signal<boolean>;
  filters: Signal<LogFilters>;
  paused: Signal<LivePause | null>;
  rows: WritableSignal<LogRecord[]>;
}): LiveTail {
  const { enabled, filters, paused, rows } = options;
  const api = inject(Api);
  const rangeHold = inject(RangeHold);

  const reconnectKey = computed(() => JSON.stringify(filters()));
  const connection = signal<LiveConnection>('connecting');
  const reconnects = signal(0);
  const boundary = signal<string | null>(null);
  const pending = signal<readonly LogRecord[]>([]);
  const lastArrival = signal<number | null>(null);
  const now = signal(Date.now());
  let liveKey: string | null = null;

  const clear = () => {
    rows.set([]);
    pending.set([]);
    boundary.set(null);
    lastArrival.set(null);
  };

  const enter = (key: string) => {
    if (liveKey !== null && liveKey !== key) {
      clear();
    } else if (liveKey === null) {
      boundary.set(rows()[0]?.id ?? null);
    }
    liveKey = key;
    connection.set('connecting');
  };

  const leave = () => {
    if (liveKey === null) return;
    liveKey = null;
    clear();
  };

  const receive = (record: LogRecord) => {
    const at = Date.now();
    now.set(at);
    lastArrival.set(at);
    const target = untracked(paused) ? pending : rows;
    target.update((list) => [record, ...list].slice(0, LIVE_BUFFER));
  };

  const flush = () => {
    const arrivals = pending();
    pending.set([]);
    rows.update((list) => [...arrivals, ...list].slice(0, LIVE_BUFFER));
  };

  effect((onCleanup) => {
    if (!enabled()) {
      untracked(leave);
      return;
    }
    const key = reconnectKey();
    reconnects();
    untracked(() => enter(key));
    const source = new EventSource(api.logTailUrl(untracked(filters)));
    source.onopen = () => connection.set('open');
    source.onerror = () =>
      connection.set(source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting');
    source.onmessage = (message: MessageEvent<string>) => {
      let record: LogRecord;
      try {
        record = JSON.parse(message.data) as LogRecord;
      } catch {
        return;
      }
      receive(record);
    };
    onCleanup(() => source.close());
  });

  effect((onCleanup) => {
    if (!enabled()) return;
    onCleanup(rangeHold.hold(LIVE_TAIL_HOLD));
    now.set(Date.now());
    const tick = setInterval(() => now.set(Date.now()), ARRIVAL_TICK_MS);
    onCleanup(() => clearInterval(tick));
  });

  effect(() => {
    if (enabled() && !paused() && pending().length > 0) untracked(flush);
  });

  return {
    connection: connection.asReadonly(),
    status: computed(() => {
      switch (connection()) {
        case 'connecting':
          return 'Connecting…';
        case 'reconnecting':
          return 'Reconnecting…';
        case 'closed':
          return 'Disconnected';
        case 'open':
          switch (paused()) {
            case 'scrolled-down':
              return 'Held while scrolled down';
            case 'record-open':
              return 'Held while a record is open';
            default:
              return 'Streaming';
          }
      }
    }),
    tone: computed(() => {
      switch (connection()) {
        case 'open':
          return paused() ? 'var(--muted-foreground)' : 'var(--level-success)';
        case 'closed':
          return 'var(--level-error)';
        default:
          return 'var(--level-warn)';
      }
    }),
    boundary: boundary.asReadonly(),
    pending: pending.asReadonly(),
    lastArrivalLabel: computed(() => {
      const at = lastArrival();
      if (at === null) return connection() === 'open' ? 'no records yet' : null;
      return `last record ${sinceLabel(now() - at)}`;
    }),
    buffer: LIVE_BUFFER,
    reconnect: () => reconnects.update((count) => count + 1),
    flush,
  };
}

function sinceLabel(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / SECOND_MS));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${Math.floor(seconds / 10) * 10} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return 'over an hour ago';
}
