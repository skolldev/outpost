import { describe, expect, it } from 'vitest';
import type { Issue } from '../tui-api.js';
import { firstVisible, issueList, NO_ISSUES, type IssueList } from './issue-list.js';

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
  const loaded = issueList(NO_ISSUES, { type: 'loaded', issues: issues(1, 2, 3) });
  const onSecond = issueList(loaded, { type: 'moved', by: 1 });

  it('starts on the first Issue and stops at both ends', () => {
    expect(selectedId(loaded)).toBe(1);
    expect(selectedId(issueList(loaded, { type: 'moved', by: -1 }))).toBe(1);
    expect(selectedId(issueList(loaded, { type: 'moved', by: 9 }))).toBe(3);
  });

  it('follows the selected Issue when a refresh moves it', () => {
    const refreshed = issueList(onSecond, { type: 'loaded', issues: issues(9, 3, 1, 2) });

    expect(selectedId(refreshed)).toBe(2);
  });

  it('stays in place when the selected Issue is gone', () => {
    expect(selectedId(issueList(onSecond, { type: 'loaded', issues: issues(1, 3, 4) }))).toBe(3);
    expect(selectedId(issueList(onSecond, { type: 'loaded', issues: issues(1) }))).toBe(1);
  });

  it('survives an empty list', () => {
    const empty = issueList(onSecond, { type: 'loaded', issues: [] });

    expect(issueList(empty, { type: 'moved', by: 1 })).toEqual({ issues: [], selected: 0 });
  });
});

it('scrolls only as far as it has to', () => {
  expect(firstVisible(0, 50, 10)).toBe(0);
  expect(firstVisible(25, 50, 10)).toBe(20);
  expect(firstVisible(49, 50, 10)).toBe(40);
  expect(firstVisible(2, 3, 10)).toBe(0);
});
