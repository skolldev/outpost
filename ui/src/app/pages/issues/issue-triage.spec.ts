import { provideHttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet, provideRouter, withComponentInputBinding } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import type { Mock } from 'vitest';

import { Held, held } from '../../../mocks/deferred';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { startAt } from '../../../mocks/initial-route';
import { Feedback } from '../../core/feedback';
import { Issue, IssueDetail, IssuePage, IssueState } from '../../core/models';
import { IssueDetailPage } from './issue-detail';
import { IssuesPage } from './issues';

const BASE = '*/api/internal';

const FIRST: IssueDetail = {
  id: 1,
  project_id: 1,
  title: 'TypeError: cannot read x',
  culprit: 'cart.service.ts',
  level: 'error',
  status: 'unresolved',
  first_seen: '2026-06-01T00:00:00Z',
  last_seen: '2026-07-01T00:00:00Z',
  event_count: 42,
  users_affected: 3,
  drops_new_events: false,
  dropped_event_count: 0,
  last_dropped_at: null,
  env_stats: [],
  first_release: null,
  last_release: null,
};
const SECOND: IssueDetail = { ...FIRST, id: 2, title: 'RangeError: too deep' };

@Component({
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<router-outlet />',
})
class App {}

let feedback: { success: Mock; undoable: Mock; error: Mock; dismiss: Mock };
let stored: Map<number, IssueDetail>;
let patched: string[];

function rowOf(issue: IssueDetail): Issue {
  return { ...issue, environments: ['prod'], sparkline: [1, 2, 3] };
}

let pageSize: number;

function listed(request: Request): IssuePage {
  const params = new URL(request.url).searchParams;
  const status = params.get('status');
  const from = Number(params.get('cursor') ?? 0);
  const matching = [...stored.values()].filter((issue) => !status || issue.status === status);
  const issues = matching.slice(from, from + pageSize);
  return {
    issues: issues.map(rowOf),
    next_cursor: from + pageSize < matching.length ? String(from + pageSize) : null,
  };
}

function save(id: number, state: IssueState): IssueDetail {
  const issue = { ...stored.get(id)!, ...state };
  stored.set(id, issue);
  patched.push(`${id}:${state.status}`);
  return issue;
}

function holdNextPatch(): Held {
  const patch = held();
  server.use(
    http.patch(
      `${BASE}/issues/:id`,
      async ({ params, request }) => {
        const state = (await request.json()) as IssueState;
        return patch.answer(() => HttpResponse.json(save(Number(params['id']), state)));
      },
      { once: true },
    ),
  );
  return patch;
}

async function open(path: string, status?: string) {
  feedback = { success: vi.fn(), undoable: vi.fn(() => 3), error: vi.fn(), dismiss: vi.fn() };
  await render(App, {
    providers: [
      provideHttpClient(),
      provideRouter([], withComponentInputBinding()),
      { provide: Feedback, useValue: feedback },
    ],
    ...startAt(
      status === undefined ? {} : { status },
      [
        { path: 'issues', component: IssuesPage },
        { path: 'issues/:id', component: IssueDetailPage },
      ],
      path,
    ),
  });
  return userEvent.setup();
}

function titles(): string[] {
  return screen
    .queryAllByRole('link')
    .filter((link) => link.hasAttribute('data-issue-link'))
    .map((link) => link.textContent!.trim());
}

async function resolveFirstAndReturn() {
  const user = await open('/issues/1');
  await issueHeading(FIRST);
  await user.keyboard('r');
  await waitFor(() => expect(patched).toEqual(['1:resolved']));
  await user.keyboard('u');
  await waitFor(() => expect(screen.getByRole('link', { name: SECOND.title })).toHaveFocus());
  return user;
}

const issueHeading = (issue: IssueDetail) =>
  screen.findByRole('heading', { name: new RegExp(issue.title) });

beforeEach(() => {
  stored = new Map([FIRST, SECOND].map((issue) => [issue.id, issue]));
  patched = [];
  pageSize = 50;
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json([])),
    http.get(`${BASE}/releases`, () => HttpResponse.json([])),
    http.get(`${BASE}/logs`, () => HttpResponse.json({ logs: [], next_cursor: null })),
    http.get(`${BASE}/issues/:id/frequency`, () =>
      HttpResponse.json({
        from: FIRST.first_seen,
        to: FIRST.last_seen,
        bucket_seconds: 21_600,
        buckets: [],
      }),
    ),
    http.get(`${BASE}/issues/:id/events`, () =>
      HttpResponse.json({ events: [], next_cursor: null }),
    ),
    http.get(`${BASE}/issues/:id`, ({ params }) =>
      HttpResponse.json(stored.get(Number(params['id']))),
    ),
    http.patch(`${BASE}/issues/:id`, async ({ params, request }) =>
      HttpResponse.json(save(Number(params['id']), (await request.json()) as IssueState)),
    ),
    http.get(`${BASE}/issues`, ({ request }) => HttpResponse.json(listed(request))),
  );
});

describe('Triage across the Issues pages', () => {
  it('brings an issue resolved on its own page back to the list when it is undone there', async () => {
    const user = await open('/issues/1');
    await issueHeading(FIRST);
    await user.keyboard('r');
    await waitFor(() => expect(patched).toEqual(['1:resolved']));
    await user.keyboard('u');
    await waitFor(() => expect(titles()).toEqual([SECOND.title]));

    await user.keyboard('z');

    await waitFor(() => expect(titles()).toEqual([FIRST.title, SECOND.title]));
    expect(patched).toEqual(['1:resolved', '1:unresolved']);
    await waitFor(() => expect(screen.getByRole('link', { name: FIRST.title })).toHaveFocus());
  });

  it('shows an issue’s restored status when a change made on the list is undone on its page', async () => {
    const user = await open('/issues', '');
    await screen.findByRole('link', { name: FIRST.title });
    await user.keyboard('jr');
    await waitFor(() => expect(patched).toEqual(['1:resolved']));
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Unresolve' });

    await user.keyboard('z');

    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeInTheDocument();
    expect(patched).toEqual(['1:resolved', '1:unresolved']);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Status change undone. The issue is back as it was.',
    );
  });

  it('takes an issue off a list that loaded before its change was saved', async () => {
    const patch = holdNextPatch();
    const user = await open('/issues/1');
    await issueHeading(FIRST);
    await user.keyboard('r');
    await patch.requested;
    await user.keyboard('u');
    await waitFor(() => expect(titles()).toEqual([FIRST.title, SECOND.title]));

    patch.release();

    await waitFor(() => expect(titles()).toEqual([SECOND.title]));
    await waitFor(() => expect(screen.getByRole('link', { name: SECOND.title })).toHaveFocus());
  });

  it('leaves focus in the search box when a saved change takes a row off the list', async () => {
    const patch = holdNextPatch();
    const user = await open('/issues/1');
    await issueHeading(FIRST);
    await user.keyboard('r');
    await patch.requested;
    await user.keyboard('u');
    await waitFor(() => expect(screen.getByRole('link', { name: FIRST.title })).toHaveFocus());
    await user.keyboard('/');

    patch.release();

    await waitFor(() => expect(titles()).toEqual([SECOND.title]));
    await patch.answered;
    expect(screen.getByRole('searchbox', { name: 'Search issues' })).toHaveFocus();
  });

  it('focuses the undone issue once a failed reload succeeds on Try again', async () => {
    const user = await resolveFirstAndReturn();
    server.use(
      http.get(`${BASE}/issues`, () => new HttpResponse(null, { status: 500 }), { once: true }),
    );

    await user.keyboard('z');
    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.getByRole('link', { name: FIRST.title })).toHaveFocus());
  });

  it('forgets the undone issue when the reader moves to another tab before it loads', async () => {
    const user = await resolveFirstAndReturn();
    const reload = held();
    server.use(
      http.get(
        `${BASE}/issues`,
        ({ request }) => reload.answer(() => HttpResponse.json(listed(request))),
        { once: true },
      ),
    );
    await user.keyboard('z');
    await reload.requested;

    await user.keyboard('4');

    await waitFor(() => expect(titles()).toEqual([FIRST.title, SECOND.title]));
    reload.release();
    await reload.answered;
    expect(screen.getByRole('link', { name: SECOND.title })).toHaveFocus();
  });

  it('loads the list again when a change is saved while it is still loading', async () => {
    const patch = holdNextPatch();
    const user = await open('/issues/1');
    await issueHeading(FIRST);
    await user.keyboard('r');
    await patch.requested;
    const staleList = held();
    server.use(
      http.get(
        `${BASE}/issues`,
        ({ request }) => {
          const stale = listed(request);
          return staleList.answer(() => HttpResponse.json(stale));
        },
        { once: true },
      ),
    );
    await user.keyboard('u');
    await staleList.requested;

    patch.release();
    await patch.answered;
    staleList.release();
    await staleList.answered;

    await waitFor(() => expect(titles()).toEqual([SECOND.title]));
  });

  it('loads an issue again when a change to it is saved while its page is still loading', async () => {
    const patch = holdNextPatch();
    const user = await open('/issues', '');
    await screen.findByRole('link', { name: FIRST.title });
    await user.keyboard('jr');
    await patch.requested;
    const staleIssue = held();
    server.use(
      http.get(`${BASE}/issues/:id`, () => staleIssue.answer(() => HttpResponse.json(FIRST)), {
        once: true,
      }),
    );
    await user.keyboard('{Enter}');
    await staleIssue.requested;

    patch.release();
    await patch.answered;
    expect(await screen.findByRole('button', { name: 'Unresolve' })).toBeInTheDocument();
    const network = watchNetwork();
    staleIssue.release();
    await staleIssue.answered;
    await network.idle();

    expect(screen.getByRole('button', { name: 'Unresolve' })).toBeInTheDocument();
  });

  it('leaves focus in the search box when the list loads again behind it', async () => {
    const user = await open('/issues/1');
    await issueHeading(FIRST);
    await user.keyboard('r');
    await waitFor(() => expect(patched).toEqual(['1:resolved']));
    await user.keyboard('u');
    await waitFor(() => expect(titles()).toEqual([SECOND.title]));
    const undo = feedback.undoable.mock.lastCall![1] as () => void;
    await user.keyboard('/');
    const search = screen.getByRole('searchbox', { name: 'Search issues' });
    expect(search).toHaveFocus();

    undo();

    await waitFor(() => expect(titles()).toEqual([FIRST.title, SECOND.title]));
    expect(search).toHaveFocus();
  });

  it('leaves the list alone when the changed issue belongs on another tab', async () => {
    stored.set(1, { ...FIRST, status: 'resolved' });
    const user = await open('/issues/1');
    await issueHeading(FIRST);
    await user.keyboard('m');
    await waitFor(() => expect(patched).toEqual(['1:muted']));
    await user.keyboard('u');
    await user.click(await screen.findByRole('button', { name: 'Unresolved' }));
    await waitFor(() => expect(titles()).toEqual([SECOND.title]));
    const network = watchNetwork();

    await user.keyboard('z');

    await waitFor(() => expect(patched).toEqual(['1:muted', '1:resolved']));
    await network.idle();
    expect(network.paths).toEqual(['/issues/1']);
    expect(titles()).toEqual([SECOND.title]);
  });

  describe('on a list of several pages', () => {
    const issue = (id: number): IssueDetail => ({ ...FIRST, id, title: `Issue ${id}` });

    beforeEach(() => {
      stored = new Map([1, 2, 3, 4, 5, 6].map((id) => [id, issue(id)]));
      pageSize = 2;
    });

    async function openFifthFromTheList() {
      const user = await open('/issues');
      await screen.findByRole('link', { name: 'Issue 1' });
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await screen.findByRole('link', { name: 'Issue 3' });
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await user.click(await screen.findByRole('link', { name: 'Issue 5' }));
      await issueHeading(issue(5));
      return user;
    }

    it('loads back to where the undone issue is and focuses it', async () => {
      const user = await openFifthFromTheList();
      await user.keyboard('r');
      await waitFor(() => expect(patched).toEqual(['5:resolved']));
      await user.keyboard('u');
      await waitFor(() => expect(screen.getByRole('link', { name: 'Issue 6' })).toHaveFocus());

      await user.keyboard('z');

      await waitFor(() => expect(screen.getByRole('link', { name: 'Issue 5' })).toHaveFocus());
      expect(titles()).toEqual([1, 2, 3, 4, 5, 6].map((id) => `Issue ${id}`));
    });

    it('restores the listed rows of a bulk change at once, before the list loads again', async () => {
      const user = await open('/issues', '');
      await screen.findByRole('link', { name: 'Issue 1' });
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await user.click(await screen.findByRole('checkbox', { name: 'Select Issue 3' }));
      await user.click(screen.getByRole('checkbox', { name: 'Select Issue 1' }));
      await user.keyboard('r');
      await waitFor(() => expect(patched).toHaveLength(2));
      await user.click(screen.getByRole('link', { name: 'Issue 1' }));
      await issueHeading(issue(1));
      await user.keyboard('u');
      await waitFor(() => expect(titles()).toEqual(['Issue 1', 'Issue 2']));
      const firstRow = () => screen.getByRole('row', { name: /Issue 1/ });
      expect(within(firstRow()).getByText('resolved')).toBeInTheDocument();
      const reload = held();
      server.use(
        http.get(
          `${BASE}/issues`,
          ({ request }) => reload.answer(() => HttpResponse.json(listed(request))),
          { once: true },
        ),
      );

      await user.keyboard('z');
      await reload.requested;

      await waitFor(() =>
        expect(within(firstRow()).queryByText('resolved')).not.toBeInTheDocument(),
      );
      reload.release();
      await reload.answered;
      expect(titles()).toEqual(['Issue 1', 'Issue 2']);
      expect(screen.getByRole('link', { name: 'Issue 1' })).toHaveFocus();
    });

    it('loads again when a change is saved while a further page is on its way', async () => {
      const user = await openFifthFromTheList();
      await user.keyboard('r');
      await waitFor(() => expect(patched).toEqual(['5:resolved']));
      await user.keyboard('r');
      await waitFor(() => expect(patched).toEqual(['5:resolved', '5:unresolved']));
      const stalePage = held();
      server.use(
        http.get(`${BASE}/issues`, ({ request }) => {
          if (new URL(request.url).searchParams.get('cursor') !== '4') return undefined;
          const stale = listed(request);
          return stalePage.answer(() => HttpResponse.json(stale));
        }),
      );
      await user.keyboard('u');
      await stalePage.requested;

      await user.keyboard('z');
      await waitFor(() => expect(patched).toHaveLength(3));
      stalePage.release();
      await stalePage.answered;

      await waitFor(() => expect(titles()).toEqual([1, 2, 3, 4, 6].map((id) => `Issue ${id}`)));
      await waitFor(() => expect(screen.getByRole('link', { name: 'Issue 6' })).toHaveFocus());
    });
  });
});
