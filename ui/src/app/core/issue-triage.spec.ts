import { provideHttpClient } from '@angular/common/http';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { http, HttpResponse } from 'msw/http';
import type { Mock } from 'vitest';

import { server } from '../../mocks/node';
import { Feedback } from './feedback';
import { IssueTriage, TriageAction, TriageChange, TriagePlan, TriageSubject } from './issue-triage';
import { IssueState } from './models';

const BASE = '*/api/internal';

const UNRESOLVED: IssueState = { status: 'unresolved', drops_new_events: false };
const RESOLVED: IssueState = { status: 'resolved', drops_new_events: false };
const MUTED: IssueState = { status: 'muted', drops_new_events: false };
const DROPPING: IssueState = { status: 'muted', drops_new_events: true };

let feedback: { success: Mock; undoable: Mock; error: Mock; dismiss: Mock };
let heard: TriageChange[];

function setUp(): IssueTriage {
  feedback = {
    success: vi.fn(),
    undoable: vi.fn(() => 'toast'),
    error: vi.fn(() => 'error toast'),
    dismiss: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), { provide: Feedback, useValue: feedback }],
  });
  const triage = TestBed.inject(IssueTriage);
  heard = [];
  TestBed.runInInjectionContext(() => triage.onChanged((change) => heard.push(change)));
  return triage;
}

function serve(fails: (id: number, state: IssueState) => boolean = () => false): string[] {
  const sent: string[] = [];
  server.use(
    http.patch(`${BASE}/issues/:id`, async ({ params, request }) => {
      const id = Number(params['id']);
      const state = (await request.json()) as IssueState;
      sent.push(`${id}:${state.status}${state.drops_new_events ? '+drop' : ''}`);
      if (fails(id, state)) return new HttpResponse(null, { status: 500 });
      return HttpResponse.json({ id, ...state });
    }),
  );
  return sent;
}

function subjects(...states: IssueState[]): TriageSubject[] {
  return states.map((state, index) => ({ id: index + 1, ...state }));
}

function planned(triage: IssueTriage, action: TriageAction, ...states: IssueState[]): TriagePlan {
  return triage.plan(subjects(...states), action)!;
}

const heardIds = () => heard.map((change) => change.issues.map((issue) => issue.id));

describe('what Triage plans', () => {
  it.each<[TriageAction, IssueState[], number[], IssueState, string, string]>([
    [
      'resolve',
      [UNRESOLVED],
      [1],
      RESOLVED,
      'Issue resolved.',
      'It reopens if a new event arrives.',
    ],
    [
      'resolve',
      [UNRESOLVED, UNRESOLVED],
      [1, 2],
      RESOLVED,
      '2 issues resolved.',
      'Each reopens if a new event arrives.',
    ],
    [
      'resolve',
      [UNRESOLVED, RESOLVED, MUTED],
      [1],
      RESOLVED,
      'Issue resolved.',
      'It reopens if a new event arrives.',
    ],
    [
      'resolve',
      [RESOLVED, MUTED],
      [1],
      UNRESOLVED,
      'Issue unresolved.',
      'It’s back in the unresolved list.',
    ],
    [
      'resolve',
      [RESOLVED, RESOLVED],
      [1, 2],
      UNRESOLVED,
      '2 issues unresolved.',
      'They’re back in the unresolved list.',
    ],
    [
      'mute',
      [UNRESOLVED],
      [1],
      MUTED,
      'Issue muted.',
      'New events are still stored. It stays out of Unresolved.',
    ],
    [
      'mute',
      [UNRESOLVED, MUTED, RESOLVED],
      [1, 3],
      MUTED,
      '2 issues muted.',
      'New events are still stored. They stay out of Unresolved.',
    ],
    [
      'mute',
      [MUTED, MUTED],
      [1, 2],
      UNRESOLVED,
      '2 issues unmuted.',
      'They’re back in the unresolved list.',
    ],
    [
      'mute',
      [MUTED, DROPPING],
      [1, 2],
      UNRESOLVED,
      '2 issues unmuted.',
      'New events are stored again. They’re back in the unresolved list.',
    ],
  ])('%s on %o changes %o to %o', (action, states, ids, target, message, consequence) => {
    const plan = planned(setUp(), action, ...states);

    expect(plan.issues.map((issue) => issue.id)).toEqual(ids);
    expect(plan.target).toEqual(target);
    expect(plan.outcome).toEqual({ message, consequence });
  });

  it('plans nothing for no issues, nor Resolve for muted ones', () => {
    const triage = setUp();

    expect(triage.plan([], 'resolve')).toBeNull();
    expect(triage.plan([], 'mute')).toBeNull();
    expect(triage.plan(subjects(MUTED, DROPPING), 'resolve')).toBeNull();
  });
});

describe('IssueTriage', () => {
  it('tells its listeners which issues changed and what that means', async () => {
    const triage = setUp();
    serve();

    await triage.apply(planned(triage, 'resolve', UNRESOLVED));

    expect(heard).toEqual([
      {
        issues: [{ id: 1, ...RESOLVED }],
        outcome: { message: 'Issue resolved.', consequence: 'It reopens if a new event arrives.' },
      },
    ]);
    expect(feedback.undoable).toHaveBeenCalledWith(heard[0].outcome, expect.any(Function));
    expect(feedback.error).not.toHaveBeenCalled();
  });

  it('stops telling a listener whose page has closed', async () => {
    const triage = setUp();
    serve();
    const page = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    const listener = vi.fn();
    page.runInContext(() => triage.onChanged(listener));
    await triage.apply(planned(triage, 'resolve', UNRESOLVED));
    expect(listener).toHaveBeenCalledOnce();

    page.destroy();
    await triage.undo();

    expect(listener).toHaveBeenCalledOnce();
    expect(heard).toHaveLength(2);
  });

  it('drops new events of an issue, and stores them again without unmuting it', async () => {
    const triage = setUp();
    const sent = serve();

    await triage.setDropping(subjects(UNRESOLVED)[0], true);
    await triage.setDropping(subjects(DROPPING)[0], false);

    expect(sent).toEqual(['1:muted+drop', '1:muted']);
    expect(heard.map((change) => change.outcome)).toEqual([
      {
        message: 'Issue drops new events.',
        consequence: 'Outpost counts them but doesn’t store them.',
      },
      { message: 'Issue stores new events again.', consequence: 'It stays muted.' },
    ]);
  });

  it('reports the issues that failed, and offers Undo for the ones that changed', async () => {
    const triage = setUp();
    const sent = serve((id) => id === 2);

    await triage.apply(planned(triage, 'resolve', UNRESOLVED, UNRESOLVED, UNRESOLVED));

    expect(feedback.error).toHaveBeenCalledWith(
      'Couldn’t change the status of 1 of 3 issues. Try again.',
    );
    expect(heard[0].outcome.message).toBe('2 issues resolved.');
    expect(heardIds()).toEqual([[1, 3]]);
    expect(triage.canUndo()).toBe(true);

    sent.length = 0;
    await triage.undo();

    expect(sent).toEqual(['1:unresolved', '3:unresolved']);
  });

  it('offers no Undo when every change failed', async () => {
    const triage = setUp();
    const sent = serve(() => true);

    await triage.apply(planned(triage, 'resolve', UNRESOLVED));

    expect(feedback.error).toHaveBeenCalledWith('Couldn’t change the issue’s status. Try again.');
    expect(heard).toEqual([]);
    expect(feedback.undoable).not.toHaveBeenCalled();
    expect(triage.canUndo()).toBe(false);
    await triage.undo();
    expect(sent).toEqual(['1:resolved']);
  });

  it('undoes once, restoring each issue’s own previous state', async () => {
    const triage = setUp();
    const sent = serve();

    await triage.apply(planned(triage, 'mute', MUTED, DROPPING));
    await triage.undo();

    expect(sent).toEqual(['1:unresolved', '2:unresolved', '1:muted', '2:muted+drop']);
    expect(feedback.dismiss).toHaveBeenCalledWith('toast');
    expect(feedback.success).toHaveBeenCalledWith(
      'Status change undone. 2 issues are back as they were.',
    );
    expect(heard[1].outcome).toEqual({
      message: 'Status change undone.',
      consequence: '2 issues are back as they were.',
    });
    expect(heardIds()).toEqual([
      [1, 2],
      [1, 2],
    ]);
    expect(triage.canUndo()).toBe(false);
  });

  it('undoes nothing once its 10 seconds are over, even from a toast still on screen', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    const triage = setUp();
    const sent = serve();
    await triage.apply(planned(triage, 'resolve', UNRESOLVED));
    vi.setSystemTime(Date.now() + 10_000);

    (feedback.undoable.mock.lastCall![1] as () => void)();

    expect(triage.pending()).toBe(false);
    expect(sent).toEqual(['1:resolved']);
  });

  it('takes the earlier change’s Undo away once another change replaces it', async () => {
    const triage = setUp();
    serve();
    feedback.undoable.mockReturnValueOnce('first toast');
    await triage.apply(planned(triage, 'resolve', UNRESOLVED));
    expect(feedback.dismiss).not.toHaveBeenCalled();

    await triage.apply(planned(triage, 'mute', UNRESOLVED));

    expect(feedback.dismiss).toHaveBeenCalledExactlyOnceWith('first toast');
  });

  it('refuses a second change while one is in flight', async () => {
    const triage = setUp();
    const sent = serve();

    const first = triage.apply(planned(triage, 'resolve', UNRESOLVED));
    expect(triage.pending()).toBe(true);
    await triage.apply(planned(triage, 'mute', UNRESOLVED));
    await first;

    expect(sent).toEqual(['1:resolved']);
    expect(triage.pending()).toBe(false);
  });

  describe('when Undo fails', () => {
    afterEach(() => vi.useRealTimers());

    it('offers it again on the error, for another 10 seconds', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const triage = setUp();
      let failures = 1;
      const sent = serve((_, state) => state.status === 'unresolved' && failures-- > 0);
      await triage.apply(planned(triage, 'resolve', UNRESOLVED));
      vi.setSystemTime(Date.now() + 9_000);

      await triage.undo();

      expect(feedback.error).toHaveBeenCalledWith('Couldn’t undo the status change.', {
        label: 'Undo',
        run: expect.any(Function),
      });
      expect(feedback.success).not.toHaveBeenCalled();
      expect(heard).toHaveLength(1);
      vi.setSystemTime(Date.now() + 9_000);
      expect(triage.canUndo()).toBe(true);

      feedback.error.mock.lastCall![1].run();

      await vi.waitFor(() => expect(heard).toHaveLength(2));
      expect(sent).toEqual(['1:resolved', '1:unresolved', '1:unresolved']);
      expect(feedback.dismiss).toHaveBeenLastCalledWith('error toast');
      expect(triage.canUndo()).toBe(false);
    });

    it('keeps only the issues that failed undoable', async () => {
      const triage = setUp();
      let failures = 1;
      const sent = serve(
        (id, state) => id === 2 && state.status === 'unresolved' && failures-- > 0,
      );
      await triage.apply(planned(triage, 'resolve', UNRESOLVED, UNRESOLVED));

      await triage.undo();

      expect(feedback.error).toHaveBeenCalledWith(
        'Couldn’t undo the status change of 1 of 2 issues.',
        expect.anything(),
      );
      expect(feedback.success).toHaveBeenCalledWith(
        'Status change undone. The issue is back as it was.',
      );
      sent.length = 0;
      await triage.undo();
      expect(sent).toEqual(['2:unresolved']);
      expect(heardIds()).toEqual([[1, 2], [1], [2]]);
    });
  });
});
