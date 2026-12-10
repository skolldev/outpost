import { Shortcut } from '../../shared/keyboard';

export const LEVEL_KEYS = {
  trace: { keys: ['1'], action: 'Show or hide trace' },
  debug: { keys: ['2'], action: 'Show or hide debug' },
  info: { keys: ['3'], action: 'Show or hide info' },
  warn: { keys: ['4'], action: 'Show or hide warn' },
  error: { keys: ['5'], action: 'Show or hide error' },
  fatal: { keys: ['6'], action: 'Show or hide fatal' },
} as const satisfies Record<string, Shortcut>;

export type LogLevel = keyof typeof LEVEL_KEYS;

export const LOG_LEVELS = Object.keys(LEVEL_KEYS) as LogLevel[];

export function isLogLevel(command: string): command is LogLevel {
  return Object.hasOwn(LEVEL_KEYS, command);
}
