import { Box, Text, useInput } from 'ink';
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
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
  readonly columns: number;
  readonly takesKeys: boolean;
  readonly onOpenTrace: (traceId: string) => void;
  readonly onTokenRefused: (reason: string) => void;
}

export function IssuePeekPane({
  api,
  issueId,
  refreshEveryMs,
  columns,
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
  return (
    <Box flexDirection="column" flexShrink={0}>
      {excerpt(peek.message, columns).map((line, index) => (
        <Text key={index} bold wrap="truncate">
          {line}
        </Text>
      ))}
      <Text> </Text>
      <Fact name="Culprit">{onOneLine(peek.culprit ?? '') || '–'}</Fact>
      <Fact name="Events">{compactCount(peek.event_count)}</Fact>
      <Fact name="Affected users">{compactCount(peek.users_affected)}</Fact>
      <Fact name="First seen">{ago(peek.first_seen, now)}</Fact>
      <Fact name="Last seen">{ago(peek.last_seen, now)}</Fact>
      <Fact name="Environments">{peek.environments.map(onOneLine).join(', ') || '–'}</Fact>
      <Fact name="Release">{onOneLine(peek.release ?? '') || '–'}</Fact>
      {traceId ? <Fact name="Trace">t opens it in the browser</Fact> : null}
      <Text> </Text>
      <Text bold>In-app frames</Text>
      {peek.in_app_frames.map((frame, index) => (
        <Box key={index} flexShrink={0} paddingLeft={2}>
          <Text wrap="truncate-start">{location(frame)}</Text>
        </Box>
      ))}
      {peek.in_app_frames.length === 0 ? (
        <Colored color="gray">The latest Event has no in-app frames.</Colored>
      ) : null}
    </Box>
  );
}

function Fact({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <Box flexShrink={0} height={1}>
      <Box width={16} flexShrink={0}>
        <Colored color="gray">{name}</Colored>
      </Box>
      <Text wrap="truncate">{children}</Text>
    </Box>
  );
}

function location({ file, line }: Frame): string {
  const path = onOneLine(file ?? '') || '(unknown file)';
  return line === null ? path : `${path}:${line}`;
}

function excerpt(message: string, columns: number): readonly string[] {
  const width = Math.max(1, columns - 1);
  const lines = message
    .split('\n')
    .map(onOneLine)
    .filter((line) => line)
    .slice(0, MESSAGE_LINES)
    .flatMap((line) => line.match(new RegExp(`.{1,${width}}`, 'gu')) ?? []);
  return lines.slice(0, MESSAGE_LINES);
}
