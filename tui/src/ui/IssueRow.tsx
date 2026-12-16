import { Box, Text } from 'ink';
import { onOneLine } from '../terminal-text.js';
import type { Issue } from '../tui-api.js';
import { Colored, Level } from './color.js';
import { ago, compactCount } from './format.js';

interface IssueRowProps {
  readonly issue: Issue;
  readonly selected: boolean;
  readonly isNew: boolean;
  readonly project?: string;
  readonly now: number;
}

export function IssueRow({ issue, selected, isNew, project, now }: IssueRowProps) {
  return (
    <Box flexShrink={0} height={1} gap={1}>
      <Text bold={selected}>{selected ? '›' : ' '}</Text>
      <Box width={7} flexShrink={0}>
        <Level level={issue.level} />
      </Box>
      {isNew ? (
        <Box flexShrink={0}>
          <Colored color="green" bold>
            new
          </Colored>
        </Box>
      ) : null}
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
