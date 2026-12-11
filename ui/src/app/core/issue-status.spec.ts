import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { http, HttpResponse } from 'msw/http';
import type { Mock } from 'vitest';

import { server } from '../../mocks/node';
import { Feedback } from './feedback';
import {
  DROPPING,
  IssueStatusChanges,
  MUTED,
  RESOLVED,
  UNRESOLVED,
  statusOutcome,
} from './issue-status';
import { IssueDetail, IssueState } from './models';

const BASE = '*/api/internal';

const unresolved: IssueState = UNRESOLVED;
const resolved: IssueState = RESOLVED;
const muted: IssueState = MUTED;
const dropping: IssueState = DROPPING;

describe('statusOutcome', () => {
  it.each<[IssueState, IssueState[], string, string]>([
    [RESOLVED, [unresolved], 'Issue resolved.', 'It reopens if a new event arrives.'],
    [
      RESOLVED,
      [unresolved, unresolved],
      '2 issues resolved.',
      'Each reopens if a new event arrives.',
    ],
    [
      MUTED,
      [unresolved],
      'Issue muted.',
      'New events are still stored. It stays out of Unresolved.',
    ],
    [
      MUTED,
      [unresolved, resolved, unresolved],
      '3 issues muted.',
      'New events are still stored. They stay out of Unresolved.',
    ],
    [MUTED, [dropping], 'Issue stores new events again.', 'It stays muted.'],
    [MUTED, [dropping, dropping], '2 issues store new events again.', 'They stay muted.'],
    [DROPPING, [muted], 'Issue drops new events.', 'Outpost counts them but doesn’t store them.'],
    [
      DROPPING,
      [muted, unresolved],
      '2 issues drop new events.',
      'Outpost counts them but doesn’t store them.',
    ],
    [UNRESOLVED, [resolved], 'Issue unresolved.', 'It’s back in the unresolved list.'],
    [UNRESOLVED, [muted, muted], '2 issues unmuted.', 'They’re back in the unresolved list.'],
    [
      UNRESOLVED,
      [muted, dropping],
      '2 issues unmuted.',
      'New events are stored again. They’re back in the unresolved list.',
    ],
    [UNRESOLVED, [muted, resolved], '2 issues unresolved.', 'They’re back in the unresolved list.'],
  ])('describes %o from %o', (target, from, message, consequence) => {
    expect(statusOutcome(target, from)).toEqual({ message, consequence });
  });
});

describe('IssueStatusChanges', () => {
  let feedback: { success: Mock; undoable: Mock; error: Mock; dismiss: Mock };

  function setUp(): IssueStatusChanges {
    feedback = {
      success: vi.fn(),
      undoable: vi.fn(() => 'toast'),
      error: vi.fn(),
      dismiss: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), { provide: Feedback, useValue: feedback }],
    });
    return TestBed.inject(IssueStatusChanges);
  }

  function failFor(failing: number): void {
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ params, request }) => {
        if (Number(params['id']) === failing) return new HttpResponse(null, { status: 500 });
        const state = (await request.json()) as IssueState;
        return HttpResponse.json({ id: Number(params['id']), ...state });
      }),
    );
  }

  it('reports the issues that failed, and offers Undo for the ones that changed', async () => {
    const changes = setUp();
    failFor(2);
    const onUpdated = vi.fn();

    const outcome = await changes.change(
      [
        { id: 1, ...unresolved },
        { id: 2, ...unresolved },
        { id: 3, ...unresolved },
      ],
      RESOLVED,
      onUpdated,
    );

    expect(feedback.error).toHaveBeenCalledWith(
      'Couldn’t change the status of 1 of 3 issues. Try again.',
    );
    expect(outcome?.message).toBe('2 issues resolved.');
    expect((onUpdated.mock.lastCall![0] as IssueDetail[]).map((issue) => issue.id)).toEqual([1, 3]);
    expect(changes.canUndo()).toBe(true);
  });

  it('offers no Undo when every change failed', async () => {
    const changes = setUp();
    failFor(1);
    const onUpdated = vi.fn();

    expect(await changes.change([{ id: 1, ...unresolved }], RESOLVED, onUpdated)).toBeNull();

    expect(onUpdated).not.toHaveBeenCalled();
    expect(feedback.undoable).not.toHaveBeenCalled();
    expect(changes.canUndo()).toBe(false);
    expect(await changes.undo()).toBeNull();
  });

  it('changes nothing for an empty list', async () => {
    const changes = setUp();

    expect(await changes.change([], RESOLVED, vi.fn())).toBeNull();
    expect(changes.pending()).toBe(false);
  });

  it('undoes once, restoring each issue’s own previous state', async () => {
    const changes = setUp();
    const sent: string[] = [];
    server.use(
      http.patch(`${BASE}/issues/:id`, async ({ params, request }) => {
        const state = (await request.json()) as IssueState;
        sent.push(`${String(params['id'])}:${state.status}:${state.drops_new_events}`);
        return HttpResponse.json({ id: Number(params['id']), ...state });
      }),
    );

    await changes.change(
      [
        { id: 1, ...unresolved },
        { id: 2, ...dropping },
      ],
      RESOLVED,
      vi.fn(),
    );
    const undone = await changes.undo();

    expect(sent).toEqual([
      '1:resolved:false',
      '2:resolved:false',
      '1:unresolved:false',
      '2:muted:true',
    ]);
    expect(feedback.dismiss).toHaveBeenCalledWith('toast');
    expect(undone).toEqual({
      message: 'Status change undone.',
      consequence: '2 issues are back as they were.',
    });
    expect(changes.canUndo()).toBe(false);
  });

  it('refuses a second change while one is in flight', async () => {
    const changes = setUp();
    failFor(0);

    const first = changes.change([{ id: 1, ...unresolved }], RESOLVED, vi.fn());
    expect(changes.pending()).toBe(true);
    expect(await changes.change([{ id: 2, ...unresolved }], RESOLVED, vi.fn())).toBeNull();
    await first;

    expect(changes.pending()).toBe(false);
  });
});
