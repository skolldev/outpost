import { Box, Text } from 'ink';

export type Place = 'issues' | 'logs' | 'peek' | 'record' | 'filter';

type KeyHelp = readonly [key: string, action: string];

const ISSUE_KEYS: readonly KeyHelp[] = [
  ['↓ or j', 'Select the next line'],
  ['↑ or k', 'Select the previous line'],
  ['Enter', 'Show the selected Issue or Log Record'],
  ['Esc', 'Return to the list'],
  ['o', 'Open the Issue, or the Logs page, in the browser'],
  ['t', 'Open the Trace in the browser, from the peek or a Log Record'],
];

const STATUS_KEYS: readonly KeyHelp[] = [
  ['r or e', 'Resolve the Issue'],
  ['m', 'Mute the Issue'],
  ['u', 'Undo the last status change'],
];

const LOG_KEYS: readonly KeyHelp[] = [
  ['l, L', 'Show more levels of Log Records, or fewer'],
  ['/', 'Show only Log Records that contain a text'],
  ['G or End', 'Return to the newest Log Record'],
];

const SCREEN_KEYS: readonly KeyHelp[] = [
  ['Tab', 'Switch between Issues and Log Records'],
  ['z', 'Let one of them fill the screen, or show both'],
  ['f', 'Choose Projects and Environments'],
  ['?', 'Show or hide this list'],
  ['q or Ctrl+C', 'Quit'],
];

export function Keys({ mayChangeStatus }: { readonly mayChangeStatus: boolean }) {
  const keys = [
    ...ISSUE_KEYS,
    ...(mayChangeStatus ? STATUS_KEYS : []),
    ...LOG_KEYS,
    ...SCREEN_KEYS,
  ];
  return (
    <>
      {keys.map(([key, action]) => (
        <Box key={key} flexShrink={0}>
          <Box width={14} flexShrink={0}>
            <Text bold>{key}</Text>
          </Box>
          <Text wrap="truncate">{action}</Text>
        </Box>
      ))}
    </>
  );
}

export function footer(place: Place, mayChangeStatus: boolean): string {
  const statusKeys = mayChangeStatus ? ['r resolves', 'm mutes'] : [];
  const lists = ['Tab switches', 'f filters', '? lists every key', 'q quits'];
  const keys: Readonly<Record<Place, readonly string[]>> = {
    issues: ['Enter peeks', ...statusKeys, ...lists],
    logs: ['Enter shows it', 'l, L change the level', '/ finds text', ...lists],
    peek: ['Esc returns', 'o opens in the browser', ...statusKeys, '? lists every key', 'q quits'],
    record: ['Esc returns', '↑ and ↓ scroll', '? lists every key', 'q quits'],
    filter: ['Space selects', 'x clears', 'Enter applies', 'Esc cancels'],
  };
  return keys[place].join(' · ');
}
