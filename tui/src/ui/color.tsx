import { Text, type TextProps } from 'ink';
import { createContext, useContext } from 'react';

export type TerminalColor =
  'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'gray' | 'redBright';

export const ColorEnabled = createContext(true);

export function Colored({
  color,
  ...props
}: Omit<TextProps, 'color' | 'backgroundColor'> & { readonly color?: TerminalColor }) {
  const enabled = useContext(ColorEnabled);
  return <Text {...props} {...(enabled && color ? { color } : {})} />;
}
