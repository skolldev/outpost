import type { Issue } from '../tui-api.js';

export interface IssueList {
  readonly issues: readonly Issue[];
  readonly selected: number;
}

export type IssueListAction =
  | { readonly type: 'loaded'; readonly issues: readonly Issue[] }
  | { readonly type: 'moved'; readonly by: number };

export const NO_ISSUES: IssueList = { issues: [], selected: 0 };

export function issueList(list: IssueList, action: IssueListAction): IssueList {
  if (action.type === 'moved') {
    return { ...list, selected: within(list.selected + action.by, list.issues) };
  }
  const selectedId = list.issues[list.selected]?.id;
  const stillAt = action.issues.findIndex((issue) => issue.id === selectedId);
  return {
    issues: action.issues,
    selected: stillAt >= 0 ? stillAt : within(list.selected, action.issues),
  };
}

export function firstVisible(selected: number, total: number, rows: number): number {
  return Math.max(0, Math.min(selected - Math.floor(rows / 2), total - rows));
}

function within(index: number, issues: readonly Issue[]): number {
  return Math.max(0, Math.min(index, issues.length - 1));
}
