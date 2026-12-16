import { expect, it } from 'vitest';
import { delayAfter, watch } from './watch.js';

it('retries sooner than it refreshes, backing off to the refresh interval', () => {
  expect([0, 1, 2, 3, 4, 50].map((failures) => delayAfter(failures, 10_000))).toEqual([
    10_000, 2_000, 4_000, 8_000, 10_000, 10_000,
  ]);
});

it('keeps loading after a failure until it is stopped', async () => {
  const stop = new AbortController();
  const answers = ['one', new Error('down'), 'two'];
  const seen: unknown[] = [];

  await watch({
    load: () => {
      const answer = answers.shift();
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
    everyMs: 1,
    onLoaded: (value) => {
      seen.push(value);
      if (value === 'two') {
        stop.abort();
      }
    },
    onFailed: (error) => seen.push((error as Error).message),
    signal: stop.signal,
  });

  expect(seen).toEqual(['one', 'down', 'two']);
});

it('reports nothing that arrives after it was stopped', async () => {
  const stop = new AbortController();
  const fail = () => expect.unreachable();

  await watch({
    load: () => {
      stop.abort();
      return Promise.resolve('late');
    },
    everyMs: 1,
    onLoaded: fail,
    onFailed: fail,
    signal: stop.signal,
  });
});
