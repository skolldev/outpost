import { Box, measureElement, Text, useInput, type DOMElement } from 'ink';
import { useRef, useState } from 'react';
import { onOneLine, withoutControls } from '../terminal-text.js';
import type { LogRecord } from '../tui-api.js';
import { Colored, Level } from './color.js';

interface LogRecordPaneProps {
  readonly record: LogRecord;
  readonly project: string;
  readonly rows: number;
  readonly takesKeys: boolean;
  readonly onOpenTrace: (traceId: string) => void;
}

export function LogRecordPane({
  record,
  project,
  rows,
  takesKeys,
  onOpenTrace,
}: LogRecordPaneProps) {
  const content = useRef<DOMElement>(null);
  const [offset, setOffset] = useState(0);
  const traceId = record.trace_id;

  const scroll = (by: number) => {
    const height = content.current ? measureElement(content.current).height : 0;
    setOffset((current) => Math.max(0, Math.min(current + by, height - rows)));
  };

  useInput(
    (input, key) => {
      if (key.ctrl || key.meta) {
        return;
      }
      if (input === 't' && traceId) {
        onOpenTrace(traceId);
      } else if (key.downArrow || input === 'j') {
        scroll(1);
      } else if (key.upArrow || input === 'k') {
        scroll(-1);
      } else if (key.pageDown) {
        scroll(rows);
      } else if (key.pageUp) {
        scroll(-rows);
      }
    },
    { isActive: takesKeys },
  );

  const attributes = Object.entries(record.attributes);
  const facts = [
    ['Time', new Date(record.timestamp).toLocaleString('sv-SE', { timeZoneName: 'short' })],
    ['Project', onOneLine(project) || '–'],
    ['Environment', onOneLine(record.environment) || '–'],
    ['Release', onOneLine(record.release ?? '') || '–'],
    ...(traceId ? [['Trace', 't opens it in the browser']] : []),
  ] as const;
  return (
    <Box height={rows} flexShrink={0} overflow="hidden" contentOffsetY={offset}>
      <Box ref={content} flexDirection="column" flexShrink={0} flexGrow={1} alignSelf="flex-start">
        <Text bold>{readable(record.body) || '(no message)'}</Text>
        <Box flexDirection="column" flexShrink={0} marginTop={1}>
          <Fact name="Level">
            <Level level={record.level} />
          </Fact>
          {facts.map(([name, value]) => (
            <Fact key={name} name={name}>
              <Text>{value}</Text>
            </Fact>
          ))}
        </Box>
        <Box flexDirection="column" flexShrink={0} marginTop={1}>
          <Text bold>Attributes</Text>
          {attributes.map(([name, value]) => (
            <Box key={name} flexShrink={0} paddingLeft={2}>
              <Text>
                <Colored color="cyan">{onOneLine(name)}</Colored> {readable(shown(value))}
              </Text>
            </Box>
          ))}
          {attributes.length === 0 ? (
            <Colored color="gray">This Log Record has no Attributes.</Colored>
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}

function Fact({ name, children }: { readonly name: string; readonly children: React.ReactNode }) {
  return (
    <Box flexShrink={0}>
      <Box width={14} flexShrink={0}>
        <Colored color="gray">{name}</Colored>
      </Box>
      {children}
    </Box>
  );
}

function shown(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function readable(text: string): string {
  return withoutControls(text).replaceAll('\t', '    ').trimEnd();
}
