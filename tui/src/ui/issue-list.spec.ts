import { describe, expect, it } from 'vitest';
import type { Issue } from '../tui-api.js';
import {
  firstVisible,
  issueList,
  NO_ISSUES,
  type IssueList,
  type IssueListAction,
} from './issue-list.js';

function issues(...ids: number[]): Issue[] {
  return ids.map((id) => ({
    id,
    project_id: 1,
    title: `Issue ${id}`,
    level: 'error',
    event_count: 1,
    last_seen: '2026-03-04T12:00:00Z',
  }));
}

function selectedId(list: IssueList): number | undefined {
  return list.issues[list.selected]?.id;
}

describe('issueList', () => {
  const loaded = issueList(NO_ISSUES, { type: 'loaded', issues: issues(1, 2, 3), asOf: 0 });
  const onSecond = issueList(loaded, { type: 'moved', by: 1 });

  it('starts on the first Issue and stops at both ends', () => {
    expect(selectedId(loaded)).toBe(1);
    expect(selectedId(issueList(loaded, { type: 'moved', by: -1 }))).toBe(1);
    expect(selectedId(issueList(loaded, { type: 'moved', by: 9 }))).toBe(3);
  });

  it('follows the selected Issue when a refresh moves it', () => {
    const refreshed = issueList(onSecond, { type: 'loaded', issues: issues(9, 3, 1, 2), asOf: 0 });

    expect(selectedId(refreshed)).toBe(2);
  });

  it('stays in place when the selected Issue is gone', () => {
    expect(
      selectedId(issueList(onSecond, { type: 'loaded', issues: issues(1, 3, 4), asOf: 0 })),
    ).toBe(3);
    expect(selectedId(issueList(onSecond, { type: 'loaded', issues: issues(1), asOf: 0 }))).toBe(1);
  });

  it('survives an empty list', () => {
    const empty = issueList(onSecond, { type: 'loaded', issues: [], asOf: 0 });

    expect(issueList(empty, { type: 'moved', by: 1 })).toMatchObject({ issues: [], selected: 0 });
  });
});

describe('issueList while statuses change', () => {
  const [first, second, third] = issues(1, 2, 3).map((issue) => ({
    ...issue,
    last_seen: `2026-03-04T12:00:0${4 - issue.id}Z`,
  })) as [Issue, Issue, Issue];
  const served = [first, second, third];
  const ids = (list: IssueList) => list.issues.map(({ id }) => id);
  const after = (...actions: IssueListAction[]) => actions.reduce(issueList, NO_ISSUES);
  const loaded = (asOf: number, shown = served): IssueListAction => ({
    type: 'loaded',
    issues: shown,
    asOf,
  });
  const left = (settledAs?: number): IssueListAction => ({
    type: 'changed',
    issue: second,
    unresolved: false,
    settledAs,
  });

  it('takes the Issue out at once and puts it back where it was', () => {
    const changing = after(loaded(0), { type: 'moved', by: 1 }, left());
    expect(ids(changing)).toEqual([1, 3]);
    expect(selectedId(changing)).toBe(3);

    const failed = issueList(changing, {
      type: 'changed',
      issue: second,
      unresolved: true,
      settledAs: 1,
    });

    expect(ids(failed)).toEqual([1, 2, 3]);
    expect(selectedId(failed)).toBe(3);
  });

  it('is not fooled by an answer older than the change', () => {
    expect(ids(after(loaded(0), left(), loaded(0)))).toEqual([1, 3]);
    expect(ids(after(loaded(0), left(1), loaded(0)))).toEqual([1, 3]);
  });

  it('believes an answer newer than the change, such as a reopened Issue', () => {
    expect(ids(after(loaded(0), left(1), loaded(1)))).toEqual([1, 2, 3]);
  });

  it('puts an Issue whose change was undone back in its place', () => {
    const back: IssueListAction = {
      type: 'changed',
      issue: second,
      unresolved: true,
      settledAs: 2,
    };
    const without = [first, third];

    expect(ids(after(loaded(1, without), back))).toEqual([1, 2, 3]);
    expect(ids(after(loaded(1, without), back, loaded(1, without)))).toEqual([1, 2, 3]);
    expect(ids(after(loaded(1, without), back, loaded(2)))).toEqual([1, 2, 3]);
    expect(ids(after(loaded(1, without), back, loaded(2, without)))).toEqual([1, 3]);
  });
});

it('scrolls only as far as it has to', () => {
  expect(firstVisible(0, 50, 10)).toBe(0);
  expect(firstVisible(25, 50, 10)).toBe(20);
  expect(firstVisible(49, 50, 10)).toBe(40);
  expect(firstVisible(2, 3, 10)).toBe(0);
});
