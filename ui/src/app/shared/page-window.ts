import { LOCALE_ID, computed, inject } from '@angular/core';
import { formatDate } from '@angular/common';

import { TimeWindow, WINDOW_PARAM } from '../core/time-window';
import { UrlState } from '../core/url-state';
import { FilterChip } from './filter-chips';

const MINUTE_MS = 60_000;

export function pageWindow(url: UrlState<{ window: typeof WINDOW_PARAM }>) {
  const window = url.select('window');
  const locale = inject(LOCALE_ID);

  const chips = computed<FilterChip[]>(() => {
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

  return { window, chips, clear: () => url.set({ window: null }) };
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
