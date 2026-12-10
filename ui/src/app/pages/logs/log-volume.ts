import { LOCALE_ID, Signal, computed, effect, inject, untracked } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { formatDate } from '@angular/common';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { latestValue } from '../../core/latest-value';
import { LogFilters, LogTimeline } from '../../core/models';
import { LogChartDisplay, Preferences } from '../../core/preferences';
import { toQueryParams } from '../../core/query-params';
import { ParamCodec } from '../../core/url-state';
import { FilterChip } from '../../shared/filter-chips';
import { TimelineWindow } from '../../shared/log-timeline';

const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

export interface ChartLayout {
  slim: boolean;
  card: string;
  header: string;
  title: string;
  toggleLabel: string;
  toggleIcon: string;
}

const CHART_LAYOUTS: Record<'full' | 'slim', ChartLayout> = {
  full: {
    slim: false,
    card: 'px-3 pt-1.5 pb-2',
    header: 'mb-1 flex items-center gap-2',
    title: '',
    toggleLabel: 'Collapse the volume chart to a strip',
    toggleIcon: 'lucideChevronsDownUp',
  },
  slim: {
    slim: true,
    card: 'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5',
    header: 'contents',
    title: 'shrink-0 max-sm:sr-only',
    toggleLabel: 'Expand the volume chart',
    toggleIcon: 'lucideChevronsUpDown',
  },
};

export const WINDOW_PARAM: ParamCodec<TimelineWindow | null> = {
  parse: (raw) => {
    const [from, to] = (raw[0] ?? '').split('..');
    if (!from || !to) return null;
    const bounds = [Date.parse(from), Date.parse(to)];
    if (bounds.some(Number.isNaN) || bounds[0] >= bounds[1]) return null;
    return { from, to };
  },
  format: (selection) => (selection ? `${selection.from}..${selection.to}` : null),
};

export interface LogVolume {
  readonly data: Signal<LogTimeline | undefined>;
  readonly loading: Signal<boolean>;
  readonly total: Signal<number | null>;
  readonly display: Signal<LogChartDisplay>;
  readonly layout: Signal<ChartLayout>;
  readonly visible: Signal<boolean>;
  readonly windowChip: Signal<FilterChip[]>;
  toggleSize(): void;
}

export function logVolume(options: {
  enabled: Signal<boolean>;
  filters: Signal<LogFilters>;
  window: Signal<TimelineWindow | null>;
  clearWindow: () => void;
  narrowed: Signal<boolean>;
}): LogVolume {
  const { enabled, filters, window, clearWindow, narrowed } = options;
  const locale = inject(LOCALE_ID);
  const preferences = inject(Preferences);
  const globalFilters = inject(GlobalFilters);

  const timeline = httpResource<LogTimeline>(() =>
    enabled()
      ? { url: `${API_BASE}/logs/timeline`, params: toQueryParams<LogFilters>(filters()) }
      : undefined,
  );
  const data = latestValue(timeline);

  const total = computed(() => {
    const value = data();
    if (!value || !enabled()) return null;
    const bucketMs = value.bucket_seconds * SECOND_MS;
    const origin = Date.parse(value.from);
    const selection = window();
    const from = selection ? Date.parse(selection.from) : origin;
    const to = selection ? Date.parse(selection.to) : Infinity;
    const onGrid = (ms: number) => ms >= origin && (ms - origin) % bucketMs === 0;
    if (selection && !(onGrid(from) && onGrid(to))) return null;
    return value.buckets
      .filter((bucket) => {
        const start = Date.parse(bucket.start);
        return start >= from && start < to;
      })
      .reduce((sum, bucket) => sum + Object.values(bucket.counts).reduce((a, n) => a + n, 0), 0);
  });

  const noVolume = computed(() => {
    const value = data();
    return (
      !!value &&
      value.buckets.every((bucket) => Object.values(bucket.counts).every((count) => count === 0))
    );
  });

  const display = preferences.logChart;

  const windowLabel = computed(() => {
    const selection = window();
    if (!selection) return null;
    const from = Date.parse(selection.from);
    const to = Date.parse(selection.to);
    const time = to - from < MINUTE_MS ? 'HH:mm:ss.SSS' : 'HH:mm:ss';
    const sameDay = formatDate(from, 'yMMdd', locale) === formatDate(to, 'yMMdd', locale);
    return `${formatDate(from, `MMM d, ${time}`, locale)} – ${formatDate(
      to,
      sameDay ? time : `MMM d, ${time}`,
      locale,
    )}`;
  });

  let lastScope: string | null = null;
  effect(() => {
    const scope = JSON.stringify([
      globalFilters.project(),
      globalFilters.environments(),
      globalFilters.range(),
    ]);
    const changed = lastScope !== null && lastScope !== scope;
    lastScope = scope;
    if (changed && untracked(window)) untracked(clearWindow);
  });

  return {
    data,
    loading: computed(() => enabled() && timeline.isLoading()),
    total,
    display,
    layout: computed(() => CHART_LAYOUTS[display() === 'slim' ? 'slim' : 'full']),
    visible: computed(() => enabled() && !(noVolume() && !narrowed()) && display() !== 'hidden'),
    windowChip: computed<FilterChip[]>(() => {
      const label = windowLabel();
      return label
        ? [{ key: 'window', value: label, removeLabel: 'Clear the selected time window' }]
        : [];
    }),
    toggleSize: () => preferences.setLogChart(display() === 'slim' ? 'full' : 'slim'),
  };
}
