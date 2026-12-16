import { filterParams, type Filter } from '../filter.js';

export interface NewIssues {
  readonly installation?: string;
  readonly newestAtStart: number;
  readonly newestSoFar: number;
  readonly filterKey: string;
  readonly known: ReadonlySet<number>;
  readonly unseen: ReadonlySet<number>;
  readonly alert?: { readonly newIssues: number };
}

export type NewIssuesAction =
  | {
      readonly type: 'loaded';
      readonly installation: string;
      readonly filter: Filter;
      readonly issueIds: readonly number[];
      readonly newestIssueId: number;
    }
  | { readonly type: 'looked'; readonly issueId: number };

export const NOTHING_NEW: NewIssues = {
  newestAtStart: 0,
  newestSoFar: 0,
  filterKey: '',
  known: new Set(),
  unseen: new Set(),
};

export function newIssues(state: NewIssues, action: NewIssuesAction): NewIssues {
  if (action.type === 'looked') {
    return state.unseen.has(action.issueId)
      ? { ...state, unseen: new Set([...state.unseen].filter((id) => id !== action.issueId)) }
      : state;
  }
  const { installation, issueIds } = action;
  const filterKey = JSON.stringify(filterParams(action.filter));
  const newest = Math.max(action.newestIssueId, ...issueIds);
  if (state.installation !== installation) {
    return {
      ...NOTHING_NEW,
      installation,
      filterKey,
      newestAtStart: newest,
      newestSoFar: newest,
    };
  }
  const fresh = issueIds.filter((id) => id > state.newestAtStart && !state.known.has(id));
  const revealedByFilter = (id: number) => state.filterKey !== filterKey && id <= state.newestSoFar;
  const arrived = fresh.filter((id) => !revealedByFilter(id));
  return {
    ...state,
    filterKey,
    newestSoFar: Math.max(state.newestSoFar, newest),
    known: fresh.length ? new Set([...state.known, ...fresh]) : state.known,
    unseen: fresh.length ? new Set([...state.unseen, ...fresh]) : state.unseen,
    alert: arrived.length ? { newIssues: arrived.length } : state.alert,
  };
}
