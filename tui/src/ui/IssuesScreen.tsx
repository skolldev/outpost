import { Box, Text, useApp, useInput, useWindowSize, type Key } from 'ink';
import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import { TokenRefused, type Issue, type Project, type TuiApi } from '../tui-api.js';
import { watch } from '../watch.js';
import { Colored, type TerminalColor } from './color.js';
import { ago, compactCount, linesNeeded } from './format.js';
import { firstVisible, issueList, NO_ISSUES } from './issue-list.js';
import { IssuePeekPane } from './IssuePeekPane.js';
import { useStatusLine } from './status-line.js';
import { useTriage, type TriagedStatus } from './triage.js';

const LEVEL_COLORS: Readonly<Record<string, TerminalColor>> = {
  fatal: 'magenta',
  error: 'red',
  warning: 'yellow',
  info: 'blue',
  debug: 'gray',
};

type KeyHelp = readonly [key: string, action: string];

const READING_KEYS: readonly KeyHelp[] = [
  ['↓ or j', 'Select the next Issue'],
  ['↑ or k', 'Select the previous Issue'],
  ['Enter', 'Peek at the selected Issue'],
  ['Esc', 'Return to the list'],
  ['o', 'Open the Issue in the browser'],
  ['t', 'Open the Trace of the latest Event in the browser, from the peek'],
];

const STATUS_KEYS: readonly KeyHelp[] = [
  ['r or e', 'Resolve the Issue'],
  ['m', 'Mute the Issue'],
  ['u', 'Undo the last status change'],
];

const GENERAL_KEYS: readonly KeyHelp[] = [
  ['?', 'Show or hide this list'],
  ['q or Ctrl+C', 'Quit'],
];

const COLUMNS_FOR_PROJECT = 80;
const LINES_AROUND_LIST = 4;

interface IssuesScreenProps {
  readonly api: TuiApi;
  readonly installation: string;
  readonly refreshEveryMs: number;
  readonly onTokenRefused: (reason: string) => void;
  readonly openInBrowser: (url: string) => Promise<boolean>;
}

interface Loaded {
  readonly at: Date;
  readonly hasMore: boolean;
  readonly mayChangeStatus: boolean;
  readonly projects: ReadonlyMap<number, string>;
}

export function IssuesScreen({
  api,
  installation,
  refreshEveryMs,
  onTokenRefused,
  openInBrowser,
}: IssuesScreenProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [list, dispatch] = useReducer(issueList, NO_ISSUES);
  const [loaded, setLoaded] = useState<Loaded>();
  const [problem, setProblem] = useState<string>();
  const [peeked, setPeeked] = useState<Issue>();
  const [showsKeys, setShowsKeys] = useState(false);
  const quitting = useRef(false);
  const line = useStatusLine();
  const triage = useTriage({ api, dispatch, line, onTokenRefused });
  const { settledSoFar } = triage;
  const readSettledSoFar = useEffectEvent(() => settledSoFar());

  const onFailed = useEffectEvent((error: unknown) => {
    if (error instanceof TokenRefused) {
      onTokenRefused(error.message);
    } else {
      setProblem(messageOf(error));
    }
  });

  useEffect(() => {
    const left = new AbortController();
    void watch({
      load: (signal) => {
        const asOf = readSettledSoFar();
        return Promise.all([api.unresolvedIssues(signal), api.projects(signal), asOf]);
      },
      everyMs: refreshEveryMs,
      onLoaded: ([page, projects, asOf]) => {
        dispatch({ type: 'loaded', issues: page.issues, asOf });
        setLoaded({
          at: new Date(),
          hasMore: page.has_more,
          mayChangeStatus: page.can_change_status ?? false,
          projects: namesById(projects),
        });
        setProblem(undefined);
      },
      onFailed: (error) => onFailed(error),
      signal: left.signal,
    });
    return () => left.abort();
  }, [api, refreshEveryMs]);

  const open = (path: string) => {
    const url = `${installation}${path}`;
    const isLatest = line.say('Opening the browser…');
    void openInBrowser(url).then((opened) => {
      if (!opened) {
        line.say(`Open this in a browser: ${url}`);
      } else if (isLatest()) {
        line.say('Opened in the browser.');
      }
    });
  };

  const quit = () => {
    const unfinished = triage.unfinished();
    if (quitting.current || unfinished.length === 0) {
      exit();
      return;
    }
    quitting.current = true;
    line.say('Finishing the last change. q quits now.');
    Promise.all(unfinished).then(
      () => {
        quitting.current = false;
        quit();
      },
      () => {
        quitting.current = false;
      },
    );
  };

  const issue = peeked ?? list.issues[list.selected];
  const mayChangeStatus = loaded?.mayChangeStatus ?? false;

  const changeStatus = (status: TriagedStatus) => {
    if (issue && mayChangeStatus) {
      triage.change(issue, status);
      setPeeked(undefined);
    }
  };

  const onIssueKey = (input: string, key: Key) => {
    if (input === 'o' && issue) {
      open(`/issues/${issue.id}`);
    } else if (input === 'r' || input === 'e') {
      changeStatus('resolved');
    } else if (input === 'm') {
      changeStatus('muted');
    } else if (input === 'u' && mayChangeStatus) {
      triage.undo();
    } else if (!peeked) {
      onListKey(input, key);
    }
  };

  const onListKey = (input: string, key: Key) => {
    if (key.return) {
      setPeeked(issue);
    } else if (key.downArrow || input === 'j') {
      dispatch({ type: 'moved', by: 1 });
    } else if (key.upArrow || input === 'k') {
      dispatch({ type: 'moved', by: -1 });
    }
  };

  useInput((input, key) => {
    if (key.ctrl || key.meta) {
      return;
    }
    if (input === '?') {
      setShowsKeys((shown) => !shown);
    } else if (input === 'q') {
      quit();
    } else if (key.escape) {
      if (showsKeys) {
        setShowsKeys(false);
      } else {
        setPeeked(undefined);
        line.forgetFailures();
      }
    } else if (!showsKeys) {
      onIssueKey(input, key);
    }
  });

  const visibleRows = Math.max(
    1,
    rows -
      LINES_AROUND_LIST -
      [problem, line.said, ...line.failures]
        .map((text) => linesNeeded(text ?? '', columns))
        .reduce((sum, lines) => sum + lines),
  );
  const first = firstVisible(list.selected, list.issues.length, visibleRows);
  const now = Date.now();

  return (
    <Box flexDirection="column" height={Math.max(1, rows - 1)} overflow="hidden">
      <Box justifyContent="space-between" flexShrink={0}>
        <Text bold wrap="truncate">
          {heading(installation, list.issues.length, loaded)}
        </Text>
        <Box flexShrink={0} marginLeft={2}>
          <Status reconnecting={!!problem} loadedAt={loaded?.at} />
        </Box>
      </Box>
      {problem ? (
        <Box flexShrink={0}>
          <Colored color="yellow">{problem}</Colored>
        </Box>
      ) : null}
      <Box flexDirection="column" flexGrow={1} overflow="hidden">
        {showsKeys ? <Keys mayChangeStatus={mayChangeStatus} /> : null}
        {peeked ? (
          <Box display={showsKeys ? 'none' : 'flex'} flexDirection="column" flexShrink={0}>
            <IssuePeekPane
              key={peeked.id}
              api={api}
              issueId={peeked.id}
              refreshEveryMs={refreshEveryMs}
              rows={visibleRows + 1}
              takesKeys={!showsKeys}
              onOpenTrace={(traceId) => open(`/traces/${encodeURIComponent(traceId)}`)}
              onTokenRefused={onTokenRefused}
            />
          </Box>
        ) : null}
        {showsKeys || peeked ? null : (
          <>
            {list.issues.slice(first, first + visibleRows).map((issue, offset) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                selected={first + offset === list.selected}
                project={
                  columns >= COLUMNS_FOR_PROJECT
                    ? (loaded?.projects.get(issue.project_id) ?? '')
                    : undefined
                }
                now={now}
              />
            ))}
            {list.issues.length === 0 ? (
              <Colored color="gray">{loaded ? 'No unresolved Issues.' : 'Loading Issues…'}</Colored>
            ) : null}
          </>
        )}
      </Box>
      {line.failures.map((failure) => (
        <Box key={failure} flexShrink={0}>
          <Colored color="red">{failure}</Colored>
        </Box>
      ))}
      {line.said ? (
        <Box flexShrink={0}>
          <Colored color="cyan">{line.said}</Colored>
        </Box>
      ) : null}
      <Box flexShrink={0}>
        <Colored color="gray" wrap="truncate">
          {footer(!!peeked, mayChangeStatus)}
        </Colored>
      </Box>
    </Box>
  );
}

function IssueRow({
  issue,
  selected,
  project,
  now,
}: {
  readonly issue: Issue;
  readonly selected: boolean;
  readonly project?: string;
  readonly now: number;
}) {
  return (
    <Box flexShrink={0} height={1} gap={1}>
      <Text bold={selected}>{selected ? '›' : ' '}</Text>
      <Box width={7} flexShrink={0}>
        <Colored color={LEVEL_COLORS[issue.level]} wrap="truncate">
          {onOneLine(issue.level)}
        </Colored>
      </Box>
      <Box flexGrow={1} flexShrink={1} flexBasis={0}>
        <Text bold={selected} inverse={selected} wrap="truncate">
          {onOneLine(issue.title) || '(no title)'}
        </Text>
      </Box>
      {project === undefined ? null : (
        <Box width={16} flexShrink={0}>
          <Colored color="cyan" wrap="truncate">
            {onOneLine(project)}
          </Colored>
        </Box>
      )}
      <Box width={6} flexShrink={0} justifyContent="flex-end">
        <Text>{compactCount(issue.event_count)}</Text>
      </Box>
      <Box width={8} flexShrink={0} justifyContent="flex-end">
        <Colored color="gray">{ago(issue.last_seen, now)}</Colored>
      </Box>
    </Box>
  );
}

function Status({
  reconnecting,
  loadedAt,
}: {
  readonly reconnecting: boolean;
  readonly loadedAt?: Date;
}) {
  if (!reconnecting) {
    return <Colored color="green">{loadedAt ? 'live' : 'connecting…'}</Colored>;
  }
  return (
    <Colored color="yellow">
      {loadedAt
        ? `reconnecting… last updated ${loadedAt.toTimeString().slice(0, 8)}`
        : 'reconnecting…'}
    </Colored>
  );
}

function footer(peeking: boolean, mayChangeStatus: boolean): string {
  return [
    peeking ? 'Esc returns' : 'Enter peeks',
    'o opens in the browser',
    ...(mayChangeStatus ? ['r resolves', 'm mutes'] : []),
    '? lists every key',
    'q quits',
  ].join(' · ');
}

function Keys({ mayChangeStatus }: { readonly mayChangeStatus: boolean }) {
  const keys = [...READING_KEYS, ...(mayChangeStatus ? STATUS_KEYS : []), ...GENERAL_KEYS];
  return (
    <>
      {keys.map(([key, action]) => (
        <Box key={key} flexShrink={0}>
          <Box width={14} flexShrink={0}>
            <Text bold>{key}</Text>
          </Box>
          <Text>{action}</Text>
        </Box>
      ))}
    </>
  );
}

function heading(installation: string, shown: number, loaded: Loaded | undefined): string {
  const host = new URL(installation).host;
  if (!loaded) {
    return `Outpost · ${host}`;
  }
  return loaded.hasMore
    ? `Outpost · ${host} · ${shown} most recently seen unresolved Issues`
    : `Outpost · ${host} · ${shown} unresolved ${shown === 1 ? 'Issue' : 'Issues'}`;
}

function namesById(projects: readonly Project[]): ReadonlyMap<number, string> {
  return new Map(projects.map(({ id, name }) => [id, name]));
}
