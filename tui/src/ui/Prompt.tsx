import { Box, Text, useInput, usePaste } from 'ink';
import { useState } from 'react';
import { withoutControls } from '../terminal-text.js';
import { Colored } from './color.js';

interface PromptProps {
  readonly label: string;
  readonly busy: boolean;
  readonly secret?: boolean;
  readonly initial?: string;
  readonly allowsSpaces?: boolean;
  readonly onSubmit: (value: string) => void;
  readonly onEscape?: () => void;
}

export function Prompt({
  label,
  busy,
  secret = false,
  initial = '',
  allowsSpaces = false,
  onSubmit,
  onEscape,
}: PromptProps) {
  const [value, setValue] = useState(initial);
  const append = (text: string) =>
    setValue((current) => current + withoutControls(text).replace(/\s+/g, allowsSpaces ? ' ' : ''));

  usePaste(append, { isActive: !busy });
  useInput(
    (input, key) => {
      if (key.return) {
        onSubmit(value);
      } else if (key.escape) {
        onEscape?.();
      } else if (key.backspace || key.delete) {
        setValue((current) => current.slice(0, -1));
      } else if (key.ctrl && input === 'u') {
        setValue('');
      } else if (!key.ctrl && !key.meta) {
        append(input);
      }
    },
    { isActive: !busy },
  );

  return (
    <Box>
      <Text bold>{label}: </Text>
      <Text>{secret ? '•'.repeat(value.length) : value}</Text>
      {busy ? <Colored color="gray"> checking…</Colored> : <Text inverse> </Text>}
    </Box>
  );
}
