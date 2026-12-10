import { computed, inject, linkedSignal, LOCALE_ID, Signal, WritableSignal } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { formatNumber } from '@angular/common';

import { API_BASE } from '../../core/api-base';
import { environmentPhrase, GlobalFilters } from '../../core/filters';
import { keysetList } from '../../core/keyset-list';
import { LogFilters, LogPage, LogRecord } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { valueOr } from '../../core/value-or';
import { TimelineWindow } from '../../shared/log-timeline';
import { ContextHalf, LogContext } from './log-context-view';
import { LogVolume } from './log-volume';

export interface TraceCoverage {
  shown: number;
  total: number;
}

type PagedSource = Omit<ContextHalf, 'rows'>;

export interface LogResults {
  readonly logs: WritableSignal<LogRecord[]>;
  readonly rows: Signal<LogRecord[]>;
  readonly olderRows: Signal<LogRecord[]>;
  readonly loading: Signal<boolean>;
  readonly nextCursor: Signal<string | null>;
  readonly failed: Signal<boolean>;
  readonly failureDetail: Signal<string>;
  readonly showFailed: Signal<boolean>;
  readonly showEmpty: Signal<boolean>;
  readonly count: Signal<string | null>;
  readonly traceCoverage: Signal<TraceCoverage | null>;
  readonly emptyTitle: Signal<string>;
  readonly endOfResults: Signal<string>;
  readonly announcement: Signal<string>;
  loadMore(): void;
  retry(): void;
}

export function logResults(options: {
  live: Signal<boolean>;
  filters: Signal<LogFilters>;
  traceId: Signal<string>;
  context: LogContext;
  volume: () => Pick<LogVolume, 'loading' | 'total'>;
  query: Signal<string>;
  filtered: Signal<boolean>;
  window: Signal<TimelineWindow | null>;
}): LogResults {
  const { live, filters, traceId, context, volume, query, filtered, window } = options;
  const locale = inject(LOCALE_ID);
  const globalFilters = inject(GlobalFilters);
  const inContext = computed(() => !!context.target());

  const tracePage = httpResource<LogPage>(() => {
    const id = traceId();
    if (!id || live() || inContext()) return undefined;
    return { url: `${API_BASE}/logs`, params: toQueryParams<LogFilters>({ trace_id: id }) };
  });
  const wholeTracePage = valueOr(tracePage, undefined);
  const traceTotal = computed(() => {
    const page = wholeTracePage();
    return page && !page.next_cursor ? page.logs.length : null;
  });

  const list = keysetList<LogPage, LogRecord>({
    request: () => {
      if (live() || inContext()) return undefined;
      return { url: `${API_BASE}/logs`, params: toQueryParams<LogFilters>(filters()) };
    },
    items: (page) => page.logs,
  });

  const source = computed<PagedSource>(() => (inContext() ? context.older : list));
  const loading = computed(() => source().loading());
  const nextCursor = computed(() => source().nextCursor());
  const failed = computed(() => source().failed());
  const failure = computed(() => source().failure());

  const leavingContext = linkedSignal<{ inContext: boolean; loading: boolean }, boolean>({
    source: () => ({ inContext: inContext(), loading: list.loading() }),
    computation: (now, before) => now.inContext || (!!before?.value && now.loading),
  });
  const olderRows = computed(() => (leavingContext() ? context.older.rows() : list.items()));
  const rows = computed(() => (inContext() ? context.rows() : olderRows()));

  const showFailed = computed(() => failed() && rows().length === 0);
  const showEmpty = computed(
    () => rows().length === 0 && !loading() && !live() && !failed() && !inContext(),
  );

  const recordCount = (count: number) =>
    count === 1 ? '1 log record' : `${formatNumber(count, locale)} log records`;

  const count = computed<string | null>(() => {
    if (live() || showFailed()) return null;
    const chart = volume();
    if (chart.loading()) return null;
    const total = chart.total();
    if (total !== null) return recordCount(total);
    if (loading()) return null;
    const loaded = list.items().length;
    if (nextCursor()) return `${formatNumber(loaded, locale)}+ log records`;
    return recordCount(loaded);
  });

  const failureDetail = computed(() => {
    const current = failure();
    switch (current?.kind) {
      case 'http':
        return `The Outpost server answered the log search with HTTP ${current.status}. Try again in a moment.`;
      case 'unreadable':
        return 'The Outpost server’s answer to the log search couldn’t be read. Try again in a moment.';
      default:
        return 'The Outpost server sent no response to the log search. Check your connection, then try again.';
    }
  });

  const traceCoverage = computed<TraceCoverage | null>(() => {
    const total = traceTotal();
    const listComplete = !loading() && !failed() && !nextCursor();
    if (total === null || !listComplete) return null;
    const loaded = list.items().length;
    return loaded < total ? { shown: loaded, total } : null;
  });

  const scopePhrase = computed(() => {
    const matched = [
      ...(query().trim() !== '' ? [`“${query()}”`] : []),
      ...(filtered() ? ['the current filters'] : []),
    ];
    const match = matched.length > 0 ? `match ${matched.join(' and ')}` : null;
    const where = environmentPhrase(globalFilters.environments());
    const when = window() ? 'in the selected time window' : globalFilters.rangePhrase();
    return [match, where, when].filter(Boolean).join(' ');
  });
  const sentence = (lead: string) => `${[lead, scopePhrase()].filter(Boolean).join(' ')}.`;
  const emptyTitle = computed(() => sentence('No log records'));

  return {
    logs: list.items,
    rows,
    olderRows,
    loading,
    nextCursor,
    failed,
    failureDetail,
    showFailed,
    showEmpty,
    count,
    traceCoverage,
    emptyTitle,
    endOfResults: computed(() => context.endOfResults() ?? sentence('No older log records')),
    announcement: computed(() => (showEmpty() ? emptyTitle() : '')),
    loadMore: () => source().loadMore(),
    retry: () => source().retry(),
  };
}
