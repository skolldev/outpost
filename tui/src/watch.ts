import { setTimeout as sleep } from 'node:timers/promises';

export interface Watch<T> {
  readonly load: (signal: AbortSignal) => Promise<T>;
  readonly everyMs: number;
  readonly onLoaded: (value: T) => void;
  readonly onFailed: (error: unknown) => void;
  readonly signal: AbortSignal;
}

export async function watch<T>({ load, everyMs, onLoaded, onFailed, signal }: Watch<T>) {
  let failures = 0;
  while (!signal.aborted) {
    try {
      const value = await load(signal);
      signal.throwIfAborted();
      failures = 0;
      onLoaded(value);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      failures += 1;
      onFailed(error);
    }
    await sleep(delayAfter(failures, everyMs), undefined, { signal }).catch(() => undefined);
  }
}

export function delayAfter(failures: number, everyMs: number): number {
  return failures ? Math.min(everyMs, (everyMs / 10) * 2 ** failures) : everyMs;
}
