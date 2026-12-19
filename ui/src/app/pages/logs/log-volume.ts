import { Signal, computed, inject } from '@angular/core';
import { httpResource } from '@angular/common/http';

import { API_BASE } from '../../core/api-base';
import { latestValue } from '../../core/latest-value';
import { LogFilters, LogTimeline } from '../../core/models';
import { LogChartDisplay, Preferences } from '../../core/preferences';
import { toQueryParams } from '../../core/query-params';
import { TimeWindow } from '../../core/time-window';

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

export interface LogVolume {
  readonly data: Signal<LogTimeline | undefined>;
  readonly loading: Signal<boolean>;
  readonly total: Signal<number | null>;
  readonly display: Signal<LogChartDisplay>;
  readonly layout: Signal<ChartLayout>;
  readonly visible: Signal<boolean>;
  toggleSize(): void;
}

export function logVolume(options: {
  enabled: Signal<boolean>;
  filters: Signal<LogFilters>;
  window: Signal<TimeWindow | null>;
  narrowed: Signal<boolean>;
}): LogVolume {
  const { enabled, filters, window, narrowed } = options;
  const preferences = inject(Preferences);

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
    const to = selection?.to ? Date.parse(selection.to) : Infinity;
    const onGrid = (ms: number) => ms >= origin && (ms - origin) % bucketMs === 0;
    if (selection && !(onGrid(from) && (to === Infinity || onGrid(to)))) return null;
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

  return {
    data,
    loading: computed(() => enabled() && timeline.isLoading()),
    total,
    display,
    layout: computed(() => CHART_LAYOUTS[display() === 'slim' ? 'slim' : 'full']),
    visible: computed(() => enabled() && !(noVolume() && !narrowed()) && display() !== 'hidden'),
    toggleSize: () => preferences.setLogChart(display() === 'slim' ? 'full' : 'slim'),
  };
}
