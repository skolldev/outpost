import { Box, Text } from 'ink';
import { onOneLine } from '../terminal-text.js';
import type { LogRecord } from '../tui-api.js';
import { Colored, Level } from './color.js';
import { clock } from './format.js';
import { firstVisible } from './issue-list.js';
import type { LogRecords } from './log-records.js';
import type { Logs } from './use-logs.js';

interface LogsPaneProps {
  readonly logs: Logs;
  readonly rows: number;
  readonly focused: boolean;
  readonly projectOf: ((record: LogRecord) => string) | undefined;
}

export function LogsPane({ logs, rows, focused, projectOf }: LogsPaneProps) {
  const { view, problem } = logs;
  const showsProblem = !!problem && rows > 2;
  const visibleRows = Math.max(1, rows - 1 - (showsProblem ? 1 : 0));
  const first = firstVisible(view.selected, view.records.length, visibleRows);
  const now = new Date();
  return (
    <Box flexDirection="column" flexShrink={0} height={rows} overflow="hidden">
      <Box justifyContent="space-between" flexShrink={0} height={1}>
        <Text bold wrap="truncate">
          {title(logs)}
        </Text>
        <Box flexShrink={0} marginLeft={2}>
          <LogsStatus logs={logs} />
        </Box>
      </Box>
      {showsProblem ? (
        <Box flexShrink={0} height={1}>
          <Colored color="yellow" wrap="truncate">
            {problem}
          </Colored>
        </Box>
      ) : null}
      {view.records.slice(first, first + visibleRows).map((record, offset) => (
        <LogRow
          key={record.id}
          record={record}
          selected={focused && first + offset === view.selected}
          project={projectOf?.(record)}
          now={now}
        />
      ))}
      {view.records.length === 0 ? (
        <Colored color="gray">
          {logs.connected ? 'No matching Log Records in the last 7 days.' : 'Loading Log Records…'}
        </Colored>
      ) : null}
    </Box>
  );
}

function LogRow({
  record,
  selected,
  project,
  now,
}: {
  readonly record: LogRecord;
  readonly selected: boolean;
  readonly project?: string;
  readonly now: Date;
}) {
  return (
    <Box flexShrink={0} height={1} gap={1}>
      <Text bold={selected}>{selected ? '›' : ' '}</Text>
      <Box width={8} flexShrink={0}>
        <Colored color="gray">{clock(record.timestamp, now)}</Colored>
      </Box>
      <Box width={5} flexShrink={0}>
        <Level level={record.level} />
      </Box>
      {project === undefined ? null : (
        <Box width={16} flexShrink={0}>
          <Colored color="cyan" wrap="truncate">
            {onOneLine(project)}
          </Colored>
        </Box>
      )}
      <Box flexGrow={1} flexShrink={1} flexBasis={0}>
        <Text bold={selected} inverse={selected} wrap="truncate">
          {onOneLine(record.body.slice(0, ONE_LINE_AT_MOST)) || '(no message)'}
        </Text>
      </Box>
    </Box>
  );
}

const ONE_LINE_AT_MOST = 1_000;

function LogsStatus({ logs: { view, connected, problem } }: { readonly logs: Logs }) {
  if (view.paused) {
    return <Colored color="yellow">{pausedStatus(view, !!problem)}</Colored>;
  }
  if (problem) {
    return <Colored color="yellow">reconnecting…</Colored>;
  }
  return <Colored color="green">{connected ? 'live' : 'connecting…'}</Colored>;
}

function pausedStatus({ arrived, missedSome }: LogRecords, reconnecting: boolean): string {
  const count = `${arrived}${missedSome ? '+' : ''}`;
  return `${reconnecting ? 'reconnecting… ' : ''}paused, ${count} new below`;
}

function title({ lowestLevel, text }: Logs): string {
  const levels =
    lowestLevel === 'everything'
      ? 'every level'
      : lowestLevel === 'fatal'
        ? 'fatal'
        : `${lowestLevel} and above`;
  return ['Log Records', levels, ...(text ? [`containing “${onOneLine(text)}”`] : [])].join(' · ');
}
