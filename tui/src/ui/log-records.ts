import type { LogRecord, RecentLogs } from '../tui-api.js';

export const RECORDS_KEPT = 500;
const CHARACTERS_KEPT = 10_000_000;

export interface LogRecords {
  readonly records: readonly LogRecord[];
  readonly selected: number;
  readonly paused: boolean;
  readonly waiting: readonly LogRecord[];
  readonly arrived: number;
  readonly missedSome: boolean;
  readonly waitingFollowsRecords: boolean;
}

export type LogRecordsAction =
  | ({ readonly type: 'connected' } & RecentLogs)
  | { readonly type: 'arrived'; readonly records: readonly LogRecord[] }
  | { readonly type: 'moved'; readonly by: number }
  | { readonly type: 'resumed' }
  | { readonly type: 'held' }
  | { readonly type: 'released' }
  | { readonly type: 'cleared' };

export const NO_RECORDS: LogRecords = live([]);

export function logRecords(state: LogRecords, action: LogRecordsAction): LogRecords {
  const last = state.records.length - 1;
  switch (action.type) {
    case 'cleared':
      return NO_RECORDS;
    case 'connected': {
      const fresh = unheard(state, action.oldestFirst);
      const overlaps = fresh.length < action.oldestFirst.length;
      const missedSome = action.hasMore && !overlaps && state.records.length > 0;
      return received(state, fresh, missedSome);
    }
    case 'arrived':
      return received(state, unheard(state, action.records), false);
    case 'moved': {
      const selected = Math.max(0, state.selected + action.by);
      return selected >= last ? resumed(state) : { ...state, selected, paused: true };
    }
    case 'resumed':
      return resumed(state);
    case 'held':
      return last >= 0 ? { ...state, paused: true } : state;
    case 'released':
      return state.selected >= last ? resumed(state) : state;
  }
}

function live(records: readonly LogRecord[]): LogRecords {
  return {
    records,
    selected: Math.max(0, records.length - 1),
    paused: false,
    waiting: [],
    arrived: 0,
    missedSome: false,
    waitingFollowsRecords: true,
  };
}

function resumed({ records, waiting, waitingFollowsRecords }: LogRecords): LogRecords {
  return live(waitingFollowsRecords ? newest([...records, ...waiting]) : waiting);
}

function received(state: LogRecords, fresh: readonly LogRecord[], missedSome: boolean): LogRecords {
  if (!state.paused) {
    return live(newest(missedSome ? fresh : [...state.records, ...fresh]));
  }
  const candidates = missedSome ? fresh : [...state.waiting, ...fresh];
  const waiting = newest(candidates);
  return {
    ...state,
    waiting,
    arrived: state.arrived + fresh.length,
    missedSome: state.missedSome || missedSome,
    waitingFollowsRecords:
      state.waitingFollowsRecords && !missedSome && waiting.length === candidates.length,
  };
}

function unheard(
  { records, waiting }: LogRecords,
  incoming: readonly LogRecord[],
): readonly LogRecord[] {
  const heard = new Set([...records, ...waiting].map(({ id }) => id));
  return incoming.filter(({ id }) => !heard.has(id));
}

function newest(records: readonly LogRecord[]): readonly LogRecord[] {
  let first = records.length;
  let characters = 0;
  while (first > 0 && records.length - first < RECORDS_KEPT) {
    characters += records[first - 1]?.size ?? 0;
    if (characters > CHARACTERS_KEPT && first < records.length) {
      break;
    }
    first -= 1;
  }
  return records.slice(first);
}
