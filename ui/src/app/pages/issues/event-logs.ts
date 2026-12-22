import { Signal, computed, inject, linkedSignal, signal, untracked } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { Params } from '@angular/router';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { traceLogsParams } from '../../core/log-context';
import { EventDetail, LogFilters, LogPage, LogRecord } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { valueOr } from '../../core/value-or';

const LOG_WINDOW_MS = 60_000;

export interface LogScope {
  readonly link: Params;
  readonly linkLabel: string;
  readonly panelNote: string;
  readonly noneFound: string;
}

export interface EventLogs {
  readonly scope: Signal<LogScope | null>;
  readonly open: Signal<boolean>;
  readonly records: Signal<LogRecord[] | null>;
  readonly failed: Signal<boolean>;
  toggle(): void;
  retry(): void;
}

export function eventLogs(event: Signal<EventDetail | null>): EventLogs {
  const filters = inject(GlobalFilters);
  const open = signal(true);

  const wanted = linkedSignal({ source: event, computation: () => untracked(open) });

  const page = httpResource<LogPage>(() => {
    const shown = event();
    if (!shown || !wanted()) return undefined;
    return { url: `${API_BASE}/logs`, params: toQueryParams<LogFilters>(logsAround(shown)) };
  });
  const failed = computed(() => page.status() === 'error');
  const loaded = valueOr<LogPage | null>(page, null);

  return {
    scope: computed(() => {
      const shown = event();
      return shown && scopeOf(shown, filters);
    }),
    open: open.asReadonly(),
    records: computed(() => loaded()?.logs ?? null),
    failed,
    toggle() {
      open.update((shown) => !shown);
      if (!open()) return;
      if (failed()) page.reload();
      else wanted.set(true);
    },
    retry() {
      page.reload();
    },
  };
}

function windowAround(event: EventDetail): { from: string; to: string } {
  const at = new Date(event.timestamp).getTime();
  return {
    from: new Date(at - LOG_WINDOW_MS).toISOString(),
    to: new Date(at + LOG_WINDOW_MS).toISOString(),
  };
}

function logsAround(event: EventDetail): LogFilters {
  if (event.trace_id) return { trace_id: event.trace_id };
  return { project: [event.project_id], ...windowAround(event) };
}

function scopeOf(event: EventDetail, filters: GlobalFilters): LogScope {
  if (event.trace_id) {
    return {
      link: traceLogsParams(event.trace_id),
      linkLabel: 'Logs in this trace',
      panelNote: 'same trace',
      noneFound: 'for this trace',
    };
  }
  const { from, to } = windowAround(event);
  return {
    link: filters.linkParams({ project: [event.project_id], window: `${from}..${to}` }),
    linkLabel: 'Logs within ±60 sec',
    panelNote: '±60 sec, same project',
    noneFound: 'within ±60 sec in this project',
  };
}
