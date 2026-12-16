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
    case 'connected':
      return reconnected(state, action);
    case 'arrived':
      return received(state, unheard(state, action.records));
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

function reconnected(state: LogRecords, { oldestFirst, hasMore }: RecentLogs): LogRecords {
  const fresh = unheard(state, oldestFirst);
  const reachesWhatIsHeld = oldestFirst[0] !== fresh[0];
  const missedSome = hasMore && !reachesWhatIsHeld && state.records.length > 0;
  if (state.paused) {
    return missedSome
      ? {
          ...state,
          waiting: newest(oldestFirst),
          arrived: state.arrived + fresh.length,
          missedSome: true,
          waitingFollowsRecords: false,
        }
      : received(state, fresh);
  }
  const served = new Set(oldestFirst.map(({ id }) => id));
  const older = missedSome ? [] : state.records.filter(({ id }) => !served.has(id));
  return live(newest([...older, ...oldestFirst]));
}

function received(state: LogRecords, fresh: readonly LogRecord[]): LogRecords {
  if (!state.paused) {
    return live(newest([...state.records, ...fresh]));
  }
  const candidates = [...state.waiting, ...fresh];
  const waiting = newest(candidates);
  return {
    ...state,
    waiting,
    arrived: state.arrived + fresh.length,
    waitingFollowsRecords: state.waitingFollowsRecords && waiting.length === candidates.length,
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
