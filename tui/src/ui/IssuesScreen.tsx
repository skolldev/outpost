import { Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { useEffect, useEffectEvent, useReducer, useState } from 'react';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import { TokenRefused, type Issue, type Project, type TuiApi } from '../tui-api.js';
import { watch } from '../watch.js';
import { Colored, type TerminalColor } from './color.js';
import { ago, compactCount } from './format.js';
import { firstVisible, issueList, NO_ISSUES } from './issue-list.js';

const LEVEL_COLORS: Readonly<Record<string, TerminalColor>> = {
  fatal: 'magenta',
  error: 'red',
  warning: 'yellow',
  info: 'blue',
  debug: 'gray',
};

const KEYS = [
  ['↓ or j', 'Select the next Issue'],
  ['↑ or k', 'Select the previous Issue'],
  ['?', 'Show or hide this list'],
  ['q or Ctrl+C', 'Quit'],
] as const;

const COLUMNS_FOR_PROJECT = 80;
const LINES_AROUND_LIST = 4;

interface IssuesScreenProps {
  readonly api: TuiApi;
  readonly installation: string;
  readonly refreshEveryMs: number;
  readonly onTokenRefused: (reason: string) => void;
}

interface Loaded {
  readonly at: Date;
  readonly hasMore: boolean;
  readonly projects: ReadonlyMap<number, string>;
}

export function IssuesScreen({
  api,
  installation,
  refreshEveryMs,
  onTokenRefused,
}: IssuesScreenProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [list, dispatch] = useReducer(issueList, NO_ISSUES);
  const [loaded, setLoaded] = useState<Loaded>();
  const [problem, setProblem] = useState<string>();
  const [showsKeys, setShowsKeys] = useState(false);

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
      load: (signal) => Promise.all([api.unresolvedIssues(signal), api.projects(signal)]),
      everyMs: refreshEveryMs,
      onLoaded: ([page, projects]) => {
        dispatch({ type: 'loaded', issues: page.issues });
        setLoaded({ at: new Date(), hasMore: page.has_more, projects: namesById(projects) });
        setProblem(undefined);
      },
      onFailed: (error) => onFailed(error),
      signal: left.signal,
    });
    return () => left.abort();
  }, [api, refreshEveryMs]);

  useInput((input, key) => {
    if (input === '?') {
      setShowsKeys((shown) => !shown);
    } else if (input === 'q') {
      exit();
    } else if (key.escape) {
      setShowsKeys(false);
    } else if (!showsKeys && (key.downArrow || input === 'j')) {
      dispatch({ type: 'moved', by: 1 });
    } else if (!showsKeys && (key.upArrow || input === 'k')) {
      dispatch({ type: 'moved', by: -1 });
    }
  });

  const problemLines = problem ? Math.ceil(problem.length / Math.max(1, columns - 10)) : 0;
  const visibleRows = Math.max(1, rows - LINES_AROUND_LIST - problemLines);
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
        {showsKeys ? (
          <Keys />
        ) : (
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
      <Box flexShrink={0}>
        <Colored color="gray" wrap="truncate">
          ? lists every key · q quits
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

function Keys() {
  return (
    <>
      {KEYS.map(([key, action]) => (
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
