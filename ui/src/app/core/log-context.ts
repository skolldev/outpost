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

export function encodeBack(params: Params): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const one of Array.isArray(value) ? value : [value]) {
      if (one !== null && one !== undefined && one !== '') search.append(key, String(one));
    }
  }
  return search.toString();
}

export function decodeBack(back: string): Params {
  const params: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(back)) {
    const known = params[key];
    params[key] = known === undefined ? value : [...[known].flat(), value];
  }
  return params;
}
