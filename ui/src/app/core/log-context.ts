import { Params } from '@angular/router';

import { LogRecord } from './models';

export const CONTEXT_PADDINGS = [
  { seconds: 30, label: '±30 sec' },
  { seconds: 120, label: '±2 min' },
  { seconds: 600, label: '±10 min' },
] as const;

export type ContextPadding = (typeof CONTEXT_PADDINGS)[number];

export function logContextParams(record: LogRecord, back?: string | null): Params {
  return {
    project: [record.project_id],
    environment: [record.environment],
    context: record.id,
    at: record.timestamp,
    ...(back ? { back } : {}),
  };
}

export function traceLogsParams(traceId: string): Params {
  return { trace_id: traceId, range: 'all' };
}

const CONTEXT_KEYS: ReadonlySet<string> = new Set(['context', 'at', 'pad', 'back']);

export function encodeBack(params: Params): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (CONTEXT_KEYS.has(key)) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== null && item !== undefined && item !== '') search.append(key, String(item));
    }
  }
  return search.toString();
}

export function decodeBack(back: string): Params {
  const params: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(back)) {
    if (CONTEXT_KEYS.has(key)) continue;
    const earlier = params[key];
    params[key] = earlier === undefined ? value : [...[earlier].flat(), value];
  }
  return params;
}
