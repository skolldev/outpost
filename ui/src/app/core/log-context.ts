import { Params } from '@angular/router';

import { LogRecord } from './models';

export const CONTEXT_PADDINGS = [
  { seconds: 30, label: '±30 s' },
  { seconds: 120, label: '±2 min' },
  { seconds: 600, label: '±10 min' },
] as const;

export type ContextPadding = (typeof CONTEXT_PADDINGS)[number];

export function logContextParams(record: LogRecord): Params {
  return {
    project: [record.project_id],
    environment: [record.environment],
    context: record.id,
    at: record.timestamp,
  };
}

export function traceLogsParams(traceId: string): Params {
  return { trace_id: traceId, range: 'all' };
}
