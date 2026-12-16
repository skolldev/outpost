import { useEffect, useRef, type Dispatch } from 'react';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import { TokenRefused, type Issue, type IssueStatus, type TuiApi } from '../tui-api.js';
import type { IssueListAction } from './issue-list.js';
import type { StatusLine } from './status-line.js';

interface Change {
  readonly issue: Issue;
  readonly previousStatus: Promise<IssueStatus>;
}

interface TriageOptions {
  readonly api: TuiApi;
  readonly dispatch: Dispatch<IssueListAction>;
  readonly line: StatusLine;
  readonly onTokenRefused: (reason: string) => void;
}

const WORDS = {
  resolved: { doing: 'Resolving', done: 'Resolved', failed: 'resolve' },
  muted: { doing: 'Muting', done: 'Muted', failed: 'mute' },
} as const;

export type TriagedStatus = keyof typeof WORDS;

const TITLE_LENGTH = 60;

export function useTriage({ api, dispatch, line, onTokenRefused }: TriageOptions) {
  const undoable = useRef<readonly Change[]>([]);
  const unfinished = useRef(new Map<number, Promise<unknown>>());
  const settled = useRef(0);
  const perhapsChanged = useRef(new Set<number>());
  const unmounted = useRef(false);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const send = (issue: Issue, request: Promise<unknown>) => {
    unfinished.current.set(issue.id, request);
    const finish = () => unfinished.current.delete(issue.id);
    request.then(finish, finish);
  };

  const settle = (issue: Issue, status: IssueStatus) => {
    settled.current += 1;
    dispatch({
      type: 'changed',
      issue,
      unresolved: status === 'unresolved',
      settledAs: settled.current,
    });
  };

  const fail = (issue: Issue, attempt: string, error: unknown) => {
    if (unmounted.current) {
      return;
    }
    if (error instanceof TokenRefused) {
      onTokenRefused(error.message);
    } else {
      line.fail(issue.id, `Could not ${attempt} ${quoted(issue)}. ${messageOf(error)}`);
    }
  };

  const change = (issue: Issue, status: TriagedStatus) => {
    if (unfinished.current.has(issue.id)) {
      return;
    }
    const words = WORDS[status];
    const previousStatus = api
      .changeStatus(issue.id, status)
      .then((previous) =>
        previous === status && perhapsChanged.current.delete(issue.id) ? 'unresolved' : previous,
      );
    const entry: Change = { issue, previousStatus };
    send(issue, entry.previousStatus);
    undoable.current = [...undoable.current, entry];
    dispatch({ type: 'changed', issue, unresolved: false });
    line.forgetFailure(issue.id);
    line.say(`${words.doing} ${quoted(issue)}…`);
    entry.previousStatus.then(
      () => {
        settle(issue, status);
        line.say(`${words.done} ${quoted(issue)}. u undoes it.`);
      },
      (error: unknown) => {
        undoable.current = undoable.current.filter((other) => other !== entry);
        perhapsChanged.current.add(issue.id);
        settle(issue, 'unresolved');
        line.say('');
        fail(issue, words.failed, error);
      },
    );
  };

  const undo = () => {
    const last = undoable.current.at(-1);
    if (!last) {
      line.say('Nothing to undo.');
      return;
    }
    undoable.current = undoable.current.slice(0, -1);
    const { issue, previousStatus } = last;
    previousStatus.then(
      (status) => {
        line.forgetFailure(issue.id);
        const undone = api.changeStatus(issue.id, status);
        send(issue, undone);
        undone.then(
          () => {
            settle(issue, status);
            line.say(`${quoted(issue)} is ${status} again.`);
          },
          (error: unknown) => {
            undoable.current = [...undoable.current, last];
            fail(issue, 'undo the change to', error);
          },
        );
      },
      () => undefined,
    );
  };

  return {
    change,
    undo,
    settledSoFar: () => settled.current,
    unfinished: () => [...unfinished.current.values()],
  };
}

function quoted(issue: Issue): string {
  const title = onOneLine(issue.title) || '(no title)';
  return `“${title.length > TITLE_LENGTH ? `${title.slice(0, TITLE_LENGTH - 1)}…` : title}”`;
}
