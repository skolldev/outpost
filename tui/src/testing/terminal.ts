import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters as stripped } from 'node:util';
import { render } from 'ink';
import type { ReactNode } from 'react';
import { expect, onTestFinished } from 'vitest';

export interface Terminal {
  readonly frame: () => string;
  readonly raw: () => string;
  readonly press: (keys: string) => Promise<void>;
  readonly shows: (text: string) => Promise<void>;
  readonly exited: () => Promise<unknown>;
}

const SETTLED_MS = 30;

export function openTerminal(
  node: ReactNode,
  { columns = 100, rows = 24 }: { columns?: number; rows?: number } = {},
): Terminal {
  let frame = '';
  const stdout = Object.assign(new EventEmitter(), {
    columns,
    rows,
    isTTY: true,
    write: (text: string, ...rest: unknown[]) => {
      if (stripped(text).trim()) {
        frame = text;
      }
      rest.filter((argument) => typeof argument === 'function').forEach((written) => written());
      return true;
    },
  });
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => stdin,
    ref: () => stdin,
    unref: () => stdin,
  });
  const app = render(node, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    patchConsole: false,
  });
  onTestFinished(() => app.unmount());
  const pause = () => new Promise((resolve) => setTimeout(resolve, SETTLED_MS));
  return {
    raw: () => frame,
    frame: () => stripped(frame),
    press: async (keys) => {
      await pause();
      stdin.write(keys);
      await pause();
    },
    shows: (text) =>
      expect.poll(() => stripped(frame), { timeout: 3_000, interval: 10 }).toContain(text),
    exited: () => app.waitUntilExit(),
  };
}
