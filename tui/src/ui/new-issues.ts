import { filterParams, type Filter } from '../filter.js';

export interface NewIssues {
  readonly installation?: string;
  readonly newestAtStart: number;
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
  const { installation, issueIds, newestIssueId } = action;
  const filterKey = JSON.stringify(filterParams(action.filter));
  if (state.installation !== installation) {
    const newestAtStart = Math.max(newestIssueId, ...issueIds);
    return { ...NOTHING_NEW, installation, newestAtStart, filterKey };
  }
  const fresh = issueIds.filter((id) => id > state.newestAtStart && !state.known.has(id));
  if (fresh.length === 0) {
    return state.filterKey === filterKey ? state : { ...state, filterKey };
  }
  return {
    ...state,
    filterKey,
    known: new Set([...state.known, ...fresh]),
    unseen: new Set([...state.unseen, ...fresh]),
    alert: state.filterKey === filterKey ? { newIssues: fresh.length } : state.alert,
  };
}
