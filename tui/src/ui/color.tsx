import { Text, type TextProps } from 'ink';
import { createContext, useContext } from 'react';
import { onOneLine } from '../terminal-text.js';

export type TerminalColor = 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'gray';

const LEVEL_COLORS: Readonly<Record<string, TerminalColor>> = {
  fatal: 'magenta',
  error: 'red',
  warning: 'yellow',
  warn: 'yellow',
  info: 'blue',
  debug: 'gray',
  trace: 'gray',
};

export const ColorEnabled = createContext(true);

export function Colored({
  color,
  ...props
}: Omit<TextProps, 'color' | 'backgroundColor'> & { readonly color?: TerminalColor }) {
  const enabled = useContext(ColorEnabled);
  return <Text {...props} {...(enabled && color ? { color } : {})} />;
}

export function Level({ level }: { readonly level: string }) {
  return (
    <Colored color={LEVEL_COLORS[level]} wrap="truncate">
      {onOneLine(level)}
    </Colored>
  );
}
