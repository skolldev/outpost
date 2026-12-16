import { useEffect, useRef, type Dispatch } from 'react';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import { TokenRefused, type Issue, type IssueStatus, type TuiApi } from '../tui-api.js';
import type { IssueListAction } from './issue-list.js';

export interface Notice {
  readonly text: string;
  readonly failed?: boolean;
}

interface Change {
  readonly issue: Issue;
  readonly previousStatus: Promise<IssueStatus>;
}

interface TriageOptions {
  readonly api: TuiApi;
  readonly dispatch: Dispatch<IssueListAction>;
  readonly say: (notice: Notice) => void;
  readonly onTokenRefused: (reason: string) => void;
}

const WORDS = {
  resolved: { doing: 'Resolving', done: 'Resolved', failed: 'resolve' },
  muted: { doing: 'Muting', done: 'Muted', failed: 'mute' },
} as const;

const TITLE_LENGTH = 60;

export function useTriage({ api, dispatch, say, onTokenRefused }: TriageOptions) {
  const undoable = useRef<readonly Change[]>([]);
  const unfinished = useRef(new Map<number, Promise<unknown>>());
  const settled = useRef(0);
  const left = useRef(false);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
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

  const fail = (what: string, error: unknown) => {
    if (left.current) {
      return;
    }
    if (error instanceof TokenRefused) {
      onTokenRefused(error.message);
    } else {
      say({ text: `${what}. ${messageOf(error)}`, failed: true });
    }
  };

  const change = (issue: Issue, status: 'resolved' | 'muted') => {
    if (unfinished.current.has(issue.id)) {
      return;
    }
    const words = WORDS[status];
    const entry: Change = { issue, previousStatus: api.changeStatus(issue.id, status) };
    send(issue, entry.previousStatus);
    undoable.current = [...undoable.current, entry];
    dispatch({ type: 'changed', issue, unresolved: false });
    say({ text: `${words.doing} ${quoted(issue)}…` });
    entry.previousStatus.then(
      () => {
        settle(issue, status);
        say({ text: `${words.done} ${quoted(issue)}. u undoes it.` });
      },
      (error: unknown) => {
        undoable.current = undoable.current.filter((other) => other !== entry);
        dispatch({ type: 'failed', id: issue.id });
        fail(`Could not ${words.failed} ${quoted(issue)}`, error);
      },
    );
  };

  const undo = () => {
    const last = undoable.current.at(-1);
    if (!last) {
      say({ text: 'Nothing to undo.' });
      return;
    }
    undoable.current = undoable.current.slice(0, -1);
    const { issue, previousStatus } = last;
    previousStatus.then(
      (status) => {
        const undone = api.changeStatus(issue.id, status);
        send(issue, undone);
        undone.then(
          () => {
            settle(issue, status);
            say({ text: `${quoted(issue)} is ${status} again.` });
          },
          (error: unknown) => {
            undoable.current = [...undoable.current, last];
            fail(`Could not undo the change to ${quoted(issue)}`, error);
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
