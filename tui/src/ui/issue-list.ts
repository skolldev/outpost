import type { Issue } from '../tui-api.js';

export interface IssueList {
  readonly issues: readonly Issue[];
  readonly selected: number;
  readonly served: readonly Issue[];
  readonly changes: ReadonlyMap<number, StatusChange>;
}

interface StatusChange {
  readonly issue: Issue;
  readonly unresolved: boolean;
  readonly settledAs?: number;
}

export type IssueListAction =
  | { readonly type: 'loaded'; readonly issues: readonly Issue[]; readonly asOf: number }
  | { readonly type: 'moved'; readonly by: number }
  | ({ readonly type: 'changed' } & StatusChange)
  | { readonly type: 'failed'; readonly id: number };

export const NO_ISSUES: IssueList = { issues: [], selected: 0, served: [], changes: new Map() };

export function issueList(list: IssueList, action: IssueListAction): IssueList {
  switch (action.type) {
    case 'moved':
      return { ...list, selected: within(list.selected + action.by, list.issues) };
    case 'loaded': {
      const unseen = [...list.changes].filter(
        ([, { settledAs }]) => settledAs === undefined || settledAs > action.asOf,
      );
      return arranged(list, action.issues, new Map(unseen));
    }
    case 'changed': {
      const { issue, unresolved, settledAs } = action;
      return arranged(
        list,
        list.served,
        new Map(list.changes).set(issue.id, { issue, unresolved, settledAs }),
      );
    }
    case 'failed': {
      const changes = new Map(list.changes);
      changes.delete(action.id);
      return arranged(list, list.served, changes);
    }
  }
}

export function firstVisible(selected: number, total: number, rows: number): number {
  return Math.max(0, Math.min(selected - Math.floor(rows / 2), total - rows));
}

function arranged(
  before: IssueList,
  served: readonly Issue[],
  changes: ReadonlyMap<number, StatusChange>,
): IssueList {
  const issues = withChanges(served, changes);
  const selectedId = before.issues[before.selected]?.id;
  const stillAt = issues.findIndex((issue) => issue.id === selectedId);
  return {
    issues,
    selected: stillAt >= 0 ? stillAt : within(before.selected, issues),
    served,
    changes,
  };
}

function withChanges(
  served: readonly Issue[],
  changes: ReadonlyMap<number, StatusChange>,
): readonly Issue[] {
  const kept = served.filter(({ id }) => changes.get(id)?.unresolved !== false);
  const returned = [...changes.values()]
    .filter(({ issue, unresolved }) => unresolved && !served.some(({ id }) => id === issue.id))
    .map(({ issue }) => issue);
  return returned.length
    ? [...kept, ...returned].sort((a, b) => Date.parse(b.last_seen) - Date.parse(a.last_seen))
    : kept;
}

function within(index: number, issues: readonly Issue[]): number {
  return Math.max(0, Math.min(index, issues.length - 1));
}
