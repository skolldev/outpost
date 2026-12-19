import { LOCALE_ID, Signal, computed, effect, inject, untracked } from '@angular/core';
import { formatDate } from '@angular/common';

import { GlobalFilters } from '../core/filters';
import { TimeWindow } from '../core/time-window';
import { FilterChip } from './filter-chips';

const MINUTE_MS = 60_000;

export function pageWindow(options: {
  window: Signal<TimeWindow | null>;
  clear: () => void;
}): Signal<FilterChip[]> {
  const { window, clear } = options;
  const locale = inject(LOCALE_ID);
  const filters = inject(GlobalFilters);

  let last: { range: string; window: TimeWindow | null } | null = null;
  effect(() => {
    const current = { range: filters.range(), window: window() };
    const rangePicked =
      last !== null && last.range !== current.range && last.window === current.window;
    last = current;
    if (rangePicked && current.window) untracked(clear);
  });

  return computed(() => {
    const selection = window();
    return selection
      ? [
          {
            key: 'window',
            value: windowLabel(selection, locale),
            removeLabel: 'Clear the selected time window',
          },
        ]
      : [];
  });
}

function windowLabel(window: TimeWindow, locale: string): string {
  const from = Date.parse(window.from);
  if (window.to === null) return `${formatDate(from, 'MMM d, HH:mm:ss', locale)} – now`;
  const to = Date.parse(window.to);
  const time = to - from < MINUTE_MS ? 'HH:mm:ss.SSS' : 'HH:mm:ss';
  const sameDay = formatDate(from, 'yMMdd', locale) === formatDate(to, 'yMMdd', locale);
  return `${formatDate(from, `MMM d, ${time}`, locale)} – ${formatDate(
    to,
    sameDay ? time : `MMM d, ${time}`,
    locale,
  )}`;
}
