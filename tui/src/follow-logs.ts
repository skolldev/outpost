import { setTimeout as sleep } from 'node:timers/promises';
import type { LogQuery, LogRecord, RecentLogs, TuiApi } from './tui-api.js';
import { delayAfter } from './watch.js';

const DELIVER_EVERY_MS = 100;
const HELD_BEFORE_DELIVERY = 1_000;

export interface FollowLogs {
  readonly api: Pick<TuiApi, 'recentLogs' | 'tailLogs'>;
  readonly query: LogQuery;
  readonly everyMs: number;
  readonly onConnected: (recent: RecentLogs) => void;
  readonly onArrived: (records: readonly LogRecord[]) => void;
  readonly onFailed: (error: unknown) => void;
  readonly signal: AbortSignal;
}

export async function followLogs(options: FollowLogs): Promise<void> {
  const { everyMs, onConnected, onFailed, signal } = options;
  let failures = 0;
  while (!signal.aborted) {
    try {
      await followOnce({
        ...options,
        onConnected: (recent) => {
          failures = 0;
          onConnected(recent);
        },
      });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      failures += 1;
      onFailed(error);
    }
    await sleep(delayAfter(failures, everyMs), undefined, { signal }).catch(() => undefined);
  }
}

async function followOnce({ api, query, onConnected, onArrived, signal }: FollowLogs) {
  const connection = new AbortController();
  const ended = AbortSignal.any([signal, connection.signal]);
  let undelivered: LogRecord[] = [];
  const deliver = () => {
    if (undelivered.length && !ended.aborted) {
      onArrived(undelivered);
      undelivered = [];
    }
  };
  let delivery: NodeJS.Timeout | undefined;
  try {
    const tail = await api.tailLogs(query, ended);
    const reading = readAll(tail, (records) => {
      undelivered = [...undelivered, ...records].slice(-HELD_BEFORE_DELIVERY);
    });
    reading.catch(() => undefined);
    const recent = await api.recentLogs(query, ended);
    ended.throwIfAborted();
    onConnected(recent);
    delivery = setInterval(deliver, DELIVER_EVERY_MS);
    await reading.finally(deliver);
    throw new Error('Outpost ended the live tail.');
  } finally {
    clearInterval(delivery);
    connection.abort();
  }
}

async function readAll(
  tail: AsyncIterable<readonly LogRecord[]>,
  onRecords: (records: readonly LogRecord[]) => void,
): Promise<void> {
  for await (const records of tail) {
    onRecords(records);
  }
}
