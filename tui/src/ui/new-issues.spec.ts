import { expect, it } from 'vitest';
import { EVERYTHING } from '../filter.js';
import { newIssues, NOTHING_NEW, type NewIssuesAction } from './new-issues.js';

const SHOP = { projects: [{ id: 1, name: 'Shop' }], environmentNames: [] };

function loaded(
  issueIds: readonly number[],
  newestIssueId = Math.max(0, ...issueIds),
  more: Partial<Extract<NewIssuesAction, { type: 'loaded' }>> = {},
): NewIssuesAction {
  return {
    type: 'loaded',
    installation: 'https://one.test',
    filter: EVERYTHING,
    issueIds,
    newestIssueId,
    ...more,
  };
}

function after(...actions: NewIssuesAction[]) {
  return actions.reduce(newIssues, NOTHING_NEW);
}

it('treats what is there at startup as old, also when the filter or the page hid it', () => {
  const state = after(loaded([3, 4], 9), loaded([3, 4, 7, 9], 9));

  expect([...state.unseen]).toEqual([]);
  expect(state.alert).toBeUndefined();
});

it('alerts once for all Issues of one refresh, and not again for the same ones', () => {
  const first = after(loaded([3]), loaded([3, 4, 5]));
  const second = newIssues(first, loaded([3, 4, 5]));

  expect([...first.unseen]).toEqual([4, 5]);
  expect(first.alert).toEqual({ newIssues: 2 });
  expect(second.alert).toBe(first.alert);
});

it('marks a new Issue that a changed filter reveals, without an alert', () => {
  const state = after(
    loaded([3], 3, { filter: SHOP }),
    loaded([3], 8, { filter: SHOP }),
    loaded([3, 8], 8),
  );

  expect([...state.unseen]).toEqual([8]);
  expect(state.alert).toBeUndefined();
});

it('alerts for an Issue that arrives in the very refresh that changes the filter', () => {
  const state = after(loaded([3], 3, { filter: SHOP }), loaded([3, 8], 8));

  expect(state.alert).toEqual({ newIssues: 1 });
});

it('does not mark an Issue again once it was looked at', () => {
  const state = after(loaded([3]), loaded([3, 4]), { type: 'looked', issueId: 4 }, loaded([4]));

  expect([...state.unseen]).toEqual([]);
});

it('starts over at another Installation', () => {
  const state = after(
    loaded([3]),
    loaded([3, 4]),
    loaded([70, 80], 80, { installation: 'https://two.test' }),
  );

  expect([...state.unseen]).toEqual([]);
  expect(state.alert).toBeUndefined();
});
