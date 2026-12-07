import { Params } from '@angular/router';

import { LogRecord } from './models';

export const CONTEXT_PADDING_SECONDS = 30;

export function logContextParams(record: LogRecord): Params {
  return {
    project: [record.project_id],
    environment: [record.environment],
    context: record.id,
    at: record.timestamp,
  };
}
