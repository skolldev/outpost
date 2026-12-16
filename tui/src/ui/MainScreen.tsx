import { Box, Text, useApp, useInput, useWindowSize, type Key } from 'ink';
import { useEffect, useEffectEvent, useReducer, useRef, useState, type Dispatch } from 'react';
import { describeFilter, filterParams, isEverything, type Filter } from '../filter.js';
import { loadIssues, type LoadedIssues } from '../load-issues.js';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import {
  logParams,
  withParams,
  type Issue,
  type LogRecord,
  type Project,
  type TuiApi,
} from '../tui-api.js';
import { watch } from '../watch.js';
import { Colored } from './color.js';
import { reportFailure } from './failure.js';
import { FilterPicker } from './FilterPicker.js';
import { firstVisible, linesNeeded } from './format.js';
import { issueAfterMove, issueList, NO_ISSUES } from './issue-list.js';
import { IssuePeekPane } from './IssuePeekPane.js';
import { IssueRow } from './IssueRow.js';
import { footer, Keys } from './key-help.js';
import { LogRecordPane } from './LogRecordPane.js';
import { LogsPane } from './LogsPane.js';
import type { NewIssuesAction } from './new-issues.js';
import { Prompt } from './Prompt.js';
import { useStatusLine } from './status-line.js';
import { useTriage, type TriagedStatus } from './triage.js';
import { useLogs } from './use-logs.js';

const TEXT_PROMPT = 'Show Log Records containing';
const COLUMNS_FOR_PROJECT = 80;
const LINES_AROUND_PANES = 3;
const ROWS_FOR_BOTH_PANES = 13;

type Pane = 'issues' | 'logs';

type Opened =
  | { readonly kind: 'peek'; readonly issue: Issue }
  | { readonly kind: 'record'; readonly record: LogRecord }
  | { readonly kind: 'filter' };

interface MainScreenProps {
  readonly api: TuiApi;
  readonly installation: string;
  readonly filter: Filter;
  readonly onFilterChanged: (filter: Filter) => Promise<void>;
  readonly unseen: ReadonlySet<number>;
  readonly dispatchNews: Dispatch<NewIssuesAction>;
  readonly showUnseen: (newIssues: number) => void;
  readonly refreshEveryMs: number;
  readonly onTokenRefused: (reason: string) => void;
  readonly openInBrowser: (url: string) => Promise<boolean>;
}

interface Loaded {
  readonly at: Date;
  readonly hasMore: boolean;
  readonly mayChangeStatus: boolean;
  readonly projects: readonly Project[];
  readonly projectNames: ReadonlyMap<number, string>;
  readonly filter: Filter;
}

export function MainScreen({
  api,
  installation,
  filter,
  onFilterChanged,
  unseen,
  dispatchNews,
  showUnseen,
  refreshEveryMs,
  onTokenRefused,
  openInBrowser,
}: MainScreenProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [list, dispatch] = useReducer(issueList, NO_ISSUES);
  const [loaded, setLoaded] = useState<Loaded>();
  const [problem, setProblem] = useState<string>();
  const [opened, setOpened] = useState<Opened>();
  const [focused, setFocused] = useState<Pane>('issues');
  const [filled, setFilled] = useState(false);
  const [typesText, setTypesText] = useState(false);
  const [showsKeys, setShowsKeys] = useState(false);
  const quitting = useRef(false);
  const line = useStatusLine();
  const triage = useTriage({ api, dispatch, line, onTokenRefused });
  const { settledSoFar } = triage;
  const logs = useLogs({
    api,
    filter: loaded ? filter : undefined,
    everyMs: refreshEveryMs,
    onTokenRefused,
  });
  const peeked = opened?.kind === 'peek' ? opened.issue : undefined;
  const readSettledSoFar = useEffectEvent(() => settledSoFar());

  const onFailed = useEffectEvent((error: unknown) =>
    reportFailure(error, onTokenRefused, setProblem),
  );

  const changeFilter = (next: Filter) =>
    onFilterChanged(next).catch((error: unknown) => {
      line.say(`Could not remember the filter for the next start. ${messageOf(error)}`);
    });

  const onLoaded = useEffectEvent(
    ({ page, projects, filter: current, gone, asOf }: LoadedIssues & { asOf: number }) => {
      dispatch({ type: 'loaded', issues: page.issues, asOf });
      dispatchNews({
        type: 'loaded',
        installation,
        filter: current,
        issueIds: page.issues.map(({ id }) => id),
        newestIssueId: page.newest_issue_id,
      });
      setLoaded({
        at: new Date(),
        hasMore: page.has_more,
        mayChangeStatus: page.can_change_status ?? false,
        projects,
        projectNames: new Map(projects.map(({ id, name }) => [id, name])),
        filter: current,
      });
      setProblem(undefined);
      if (gone.length) {
        line.say(`No longer in Outpost, so removed from the filter: ${gone.join(', ')}.`);
        void changeFilter(current);
      }
    },
  );

  useEffect(() => {
    const left = new AbortController();
    void watch({
      load: async (signal) => {
        const asOf = readSettledSoFar();
        return { ...(await loadIssues(api, filter, signal)), asOf };
      },
      everyMs: refreshEveryMs,
      onLoaded: (issues) => onLoaded(issues),
      onFailed: (error) => onFailed(error),
      signal: left.signal,
    });
    return () => left.abort();
  }, [api, filter, refreshEveryMs]);

  const unseenShown = list.issues.filter(({ id }) => unseen.has(id)).length;
  useEffect(() => {
    showUnseen(unseenShown);
  }, [showUnseen, unseenShown]);

  const open = (path: string, params = filterParams(filter)) => {
    const url = `${installation}${withParams(path, params)}`;
    const isLatest = line.say('Opening the browser…');
    void openInBrowser(url).then((hasOpened) => {
      if (!hasOpened) {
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

  const look = (looked: Issue | undefined) => {
    if (looked) {
      dispatchNews({ type: 'looked', issueId: looked.id });
    }
  };

  const changeStatus = (status: TriagedStatus) => {
    if (issue && mayChangeStatus) {
      look(issue);
      look(list.issues[list.selected + 1] ?? list.issues[list.selected - 1]);
      triage.change(issue, status);
      setOpened(undefined);
    }
  };

  const onIssueKey = (input: string, key: Key) => {
    if (input === 'o' && issue) {
      look(issue);
      open(`/issues/${issue.id}`);
    } else if (input === 'r' || input === 'e') {
      changeStatus('resolved');
    } else if (input === 'm') {
      changeStatus('muted');
    } else if (!peeked) {
      onListKey(input, key);
    }
  };

  const move = (by: number) => {
    look(issue);
    look(issueAfterMove(list, by));
    dispatch({ type: 'moved', by });
  };

  const onListKey = (input: string, key: Key) => {
    if (key.return && issue) {
      look(issue);
      setOpened({ kind: 'peek', issue });
    } else if (key.downArrow || input === 'j') {
      move(1);
    } else if (key.upArrow || input === 'k') {
      move(-1);
    }
  };

  const onLogKey = (input: string, key: Key) => {
    const record = logs.view.records[logs.view.selected];
    if (key.return && record) {
      logs.dispatch({ type: 'held' });
      setOpened({ kind: 'record', record });
    } else if (key.downArrow || input === 'j') {
      logs.dispatch({ type: 'moved', by: 1 });
    } else if (key.upArrow || input === 'k') {
      logs.dispatch({ type: 'moved', by: -1 });
    } else if (key.pageDown) {
      logs.dispatch({ type: 'moved', by: logRows });
    } else if (key.pageUp) {
      logs.dispatch({ type: 'moved', by: -logRows });
    } else if (key.end || input === 'G') {
      logs.dispatch({ type: 'resumed' });
    } else if (input === 'l') {
      logs.shiftLevel(1);
    } else if (input === 'L') {
      logs.shiftLevel(-1);
    } else if (input === '/') {
      setTypesText(true);
    } else if (input === 'o') {
      open('/logs', logParams({ filter, lowestLevel: logs.lowestLevel, text: logs.text }));
    }
  };

  const onPaneKey = (input: string, key: Key) => {
    if (key.tab) {
      setFocused(focused === 'issues' ? 'logs' : 'issues');
    } else if (input === 'z') {
      setFilled(!filled);
    } else if (input === 'f' && loaded) {
      setOpened({ kind: 'filter' });
    } else if (focused === 'issues') {
      onIssueKey(input, key);
    } else {
      onLogKey(input, key);
    }
  };

  const onEscape = () => {
    if (showsKeys) {
      setShowsKeys(false);
      return;
    }
    if (opened?.kind === 'record') {
      logs.dispatch({ type: 'released' });
    }
    setOpened(undefined);
    line.forgetFailures();
  };

  useInput(
    (input, key) => {
      if (key.ctrl || key.meta) {
        return;
      }
      if (input === '?') {
        setShowsKeys((shown) => !shown);
      } else if (input === 'q') {
        quit();
      } else if (key.escape) {
        onEscape();
      } else if (showsKeys) {
        return;
      } else if (input === 'u' && mayChangeStatus) {
        triage.undo();
      } else if (peeked) {
        onIssueKey(input, key);
      } else if (!opened) {
        onPaneKey(input, key);
      }
    },
    { isActive: !typesText && opened?.kind !== 'filter' },
  );

  const filtered = !isEverything(filter);
  const current = loaded?.filter === filter ? loaded : undefined;
  const paneRows = Math.max(
    1,
    rows -
      LINES_AROUND_PANES -
      (filtered ? 1 : 0) -
      (typesText ? linesNeeded(`${TEXT_PROMPT}${logs.text}`, columns) : 0) -
      [problem, line.said, ...line.failures]
        .map((text) => linesNeeded(text ?? '', columns))
        .reduce((sum, lines) => sum + lines),
  );
  const showsBoth = !filled && paneRows >= ROWS_FOR_BOTH_PANES;
  const issueRows = showsBoth ? Math.floor(paneRows / 2) : Math.max(1, paneRows - 1);
  const logRows = showsBoth ? paneRows - issueRows : paneRows;
  const showsLists = !showsKeys && !opened;
  const first = firstVisible(list.selected, list.issues.length, issueRows);
  const now = Date.now();
  const nameOf = (projectId: number) => loaded?.projectNames.get(projectId) ?? '';
  const hasProjectColumn = columns >= COLUMNS_FOR_PROJECT;
  const place = opened?.kind ?? focused;

  return (
    <Box flexDirection="column" height={Math.max(1, rows - 1)} overflow="hidden">
      <Box justifyContent="space-between" flexShrink={0}>
        <Text bold wrap="truncate">
          {heading(installation, list.issues.length, current)}
        </Text>
        <Box flexShrink={0} marginLeft={2}>
          <Status reconnecting={!!problem} loadedAt={loaded?.at} />
        </Box>
      </Box>
      {filtered ? (
        <Box flexShrink={0} height={1}>
          <Colored color="cyan" wrap="truncate">
            {`Showing ${onOneLine(describeFilter(withCurrentNames(filter, loaded)))}`}
          </Colored>
        </Box>
      ) : null}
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
              rows={paneRows}
              takesKeys={!showsKeys}
              onOpenTrace={(traceId) => open(`/traces/${encodeURIComponent(traceId)}`)}
              onTokenRefused={onTokenRefused}
            />
          </Box>
        ) : null}
        {opened?.kind === 'record' ? (
          <Box display={showsKeys ? 'none' : 'flex'} flexDirection="column" flexShrink={0}>
            <LogRecordPane
              key={opened.record.id}
              record={opened.record}
              project={nameOf(opened.record.project_id)}
              rows={paneRows}
              takesKeys={!showsKeys}
              onOpenTrace={(traceId) => open(`/traces/${encodeURIComponent(traceId)}`)}
            />
          </Box>
        ) : null}
        {opened?.kind === 'filter' ? (
          <FilterPicker
            api={api}
            projects={loaded?.projects ?? []}
            filter={filter}
            rows={paneRows}
            onApply={(next) => {
              setOpened(undefined);
              if (!sameFilter(next, filter)) {
                dispatch({ type: 'cleared' });
                void changeFilter(next);
              }
            }}
            onCancel={() => setOpened(undefined)}
            onTokenRefused={onTokenRefused}
          />
        ) : null}
        {showsLists && (showsBoth || focused === 'issues') ? (
          <Box flexDirection="column" flexShrink={0} height={issueRows} overflow="hidden">
            {list.issues.slice(first, first + issueRows).map((issue, offset) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                selected={focused === 'issues' && first + offset === list.selected}
                isNew={unseen.has(issue.id)}
                project={hasProjectColumn ? nameOf(issue.project_id) : undefined}
                now={now}
              />
            ))}
            {list.issues.length === 0 ? (
              <Colored color="gray">
                {current ? 'No unresolved Issues.' : 'Loading Issues…'}
              </Colored>
            ) : null}
          </Box>
        ) : null}
        {showsLists && (showsBoth || focused === 'logs') ? (
          <LogsPane
            logs={logs}
            rows={logRows}
            focused={focused === 'logs'}
            projectOf={
              hasProjectColumn ? ({ project_id }: LogRecord) => nameOf(project_id) : undefined
            }
          />
        ) : null}
      </Box>
      {typesText ? (
        <Box flexShrink={0}>
          <Prompt
            label={TEXT_PROMPT}
            busy={false}
            initial={logs.text}
            allowsSpaces
            onSubmit={(text) => {
              logs.setText(text.trim());
              setTypesText(false);
            }}
            onEscape={() => setTypesText(false)}
          />
        </Box>
      ) : null}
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
          {footer(place, mayChangeStatus)}
        </Colored>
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

function heading(installation: string, shown: number, loaded: Loaded | undefined): string {
  const host = new URL(installation).host;
  if (!loaded) {
    return `Outpost · ${host}`;
  }
  return loaded.hasMore
    ? `Outpost · ${host} · ${shown} most recently seen unresolved Issues`
    : `Outpost · ${host} · ${shown} unresolved ${shown === 1 ? 'Issue' : 'Issues'}`;
}

function withCurrentNames(filter: Filter, loaded: Loaded | undefined): Filter {
  return {
    ...filter,
    projects: filter.projects.map(({ id, name }) => ({
      id,
      name: loaded?.projectNames.get(id) ?? name,
    })),
  };
}

function sameFilter(one: Filter, other: Filter): boolean {
  const key = (filter: Filter) => JSON.stringify(filterParams(filter).map(String).sort());
  return key(one) === key(other);
}
