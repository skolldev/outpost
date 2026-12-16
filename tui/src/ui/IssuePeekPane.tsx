import { Box, Text, useInput } from 'ink';
import { useEffect, useEffectEvent, useState } from 'react';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import { TokenRefused, type Frame, type IssuePeek, type TuiApi } from '../tui-api.js';
import { watch } from '../watch.js';
import { Colored } from './color.js';
import { ago, compactCount } from './format.js';

const MESSAGE_LINES = 4;

interface IssuePeekPaneProps {
  readonly api: TuiApi;
  readonly issueId: number;
  readonly refreshEveryMs: number;
  readonly rows: number;
  readonly takesKeys: boolean;
  readonly onOpenTrace: (traceId: string) => void;
  readonly onTokenRefused: (reason: string) => void;
}

export function IssuePeekPane({
  api,
  issueId,
  refreshEveryMs,
  rows,
  takesKeys,
  onOpenTrace,
  onTokenRefused,
}: IssuePeekPaneProps) {
  const [peek, setPeek] = useState<IssuePeek>();
  const [problem, setProblem] = useState<string>();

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
      load: (signal) => api.peek(issueId, signal),
      everyMs: refreshEveryMs,
      onLoaded: setPeek,
      onFailed: (error) => onFailed(error),
      signal: left.signal,
    });
    return () => left.abort();
  }, [api, issueId, refreshEveryMs]);

  const traceId = peek?.trace_id;
  useInput(
    (input, key) => {
      if (input === 't' && !key.ctrl && !key.meta && traceId) {
        onOpenTrace(traceId);
      }
    },
    { isActive: takesKeys },
  );

  if (!peek) {
    return problem ? (
      <Colored color="yellow">{problem}</Colored>
    ) : (
      <Colored color="gray">Loading the Issue…</Colored>
    );
  }
  const now = Date.now();
  const frames = peek.in_app_frames.map(location);
  const facts = [
    ['Culprit', onOneLine(peek.culprit ?? '') || '–'],
    ['Events', reach(peek)],
    ['Seen', `first ${ago(peek.first_seen, now)}, last ${ago(peek.last_seen, now)}`],
    ['Environments', peek.environments.map(onOneLine).join(', ') || '–'],
    ['Release', onOneLine(peek.release ?? '') || '–'],
    ...(traceId ? [['Trace', 't opens it in the browser']] : []),
  ] as const;
  const spare = rows - facts.length - 1 - Math.max(1, frames.length);
  const messageLines = Math.max(1, Math.min(MESSAGE_LINES, spare));
  const gap = spare >= messageLines + 2 ? 1 : 0;
  return (
    <Box flexDirection="column" flexShrink={0} gap={gap}>
      <Box flexShrink={0} maxHeight={messageLines} overflow="hidden">
        <Text bold>{firstLines(peek.message)}</Text>
      </Box>
      <Box flexDirection="column" flexShrink={0}>
        {facts.map(([name, value]) => (
          <Box key={name} flexShrink={0} height={1}>
            <Box width={14} flexShrink={0}>
              <Colored color="gray">{name}</Colored>
            </Box>
            <Text wrap="truncate">{value}</Text>
          </Box>
        ))}
      </Box>
      <Box flexDirection="column" flexShrink={0}>
        <Text bold>In-app frames</Text>
        {frames.map((frame, index) => (
          <Box key={index} flexShrink={0} paddingLeft={2}>
            <Text wrap="truncate-start">{frame}</Text>
          </Box>
        ))}
        {frames.length === 0 ? (
          <Colored color="gray">The latest Event has no in-app frames.</Colored>
        ) : null}
      </Box>
    </Box>
  );
}

function reach({ event_count, users_affected }: IssuePeek): string {
  const users = `${compactCount(users_affected)} Application ${users_affected === 1 ? 'User' : 'Users'}`;
  return `${compactCount(event_count)}, affecting ${users}`;
}

function location({ file, line }: Frame): string {
  const path = onOneLine(file ?? '') || '(unknown file)';
  return line === null ? path : `${path}:${line}`;
}

function firstLines(message: string): string {
  return message
    .split('\n')
    .map(onOneLine)
    .filter((line) => line)
    .slice(0, MESSAGE_LINES)
    .join('\n');
}
