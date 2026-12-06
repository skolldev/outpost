import { onTestFinished } from 'vitest';

import { server } from './node';

export interface Network {
  readonly paths: readonly string[];
  clear(): void;
  idle(): Promise<void>;
}

const API_PREFIX = /^.*\/api\/internal/;

function macrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

export function watchNetwork(): Network {
  const paths: string[] = [];
  let started = 0;
  let inFlight = 0;
  const onStart = ({ request }: { request: Request }) => {
    paths.push(new URL(request.url).pathname.replace(API_PREFIX, ''));
    started++;
    inFlight++;
  };
  const onEnd = () => {
    inFlight--;
  };
  server.events.on('request:start', onStart);
  server.events.on('request:end', onEnd);
  onTestFinished(() => {
    server.events.removeListener('request:start', onStart);
    server.events.removeListener('request:end', onEnd);
  });
  return {
    paths,
    clear: () => {
      paths.length = 0;
    },
    async idle() {
      let seen = -1;
      while (inFlight > 0 || seen !== started) {
        seen = started;
        await macrotask();
        await macrotask();
      }
    },
  };
}
