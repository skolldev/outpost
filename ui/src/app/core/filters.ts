import { Injectable, computed } from '@angular/core';
import { Params } from '@angular/router';

import { WINDOW_PARAM } from './time-window';
import { param, urlPath, urlState } from './url-state';

export const RANGES = [
  { value: '1h', label: 'Last hour', hours: 1 },
  { value: '24h', label: 'Last 24 hours', hours: 24 },
  { value: '7d', label: 'Last 7 days', hours: 168 },
  { value: '14d', label: 'Last 14 days', hours: 336 },
  { value: '30d', label: 'Last 30 days', hours: 720 },
  { value: 'all', label: 'All time', hours: null },
] as const;

export type RangeKey = (typeof RANGES)[number]['value'];

export const DEFAULT_RANGE: RangeKey = '14d';

export function rangeStart(range: RangeKey, now: number): string | undefined {
  const hours = RANGES.find((r) => r.value === range)?.hours;
  return hours ? new Date(now - hours * 3600_000).toISOString() : undefined;
}

export function shortestRangeSince(from: string, now: number): RangeKey {
  const age = now - Date.parse(from);
  return RANGES.find(({ hours }) => hours === null || hours * 3600_000 >= age)!.value;
}

export const GLOBAL_FILTERS = {
  project: param.numbers(),
  environment: param.strings(),
  range: param.oneOf(
    RANGES.map((range) => range.value),
    DEFAULT_RANGE,
  ),
};

@Injectable({ providedIn: 'root' })
export class GlobalFilters {
  private readonly url = urlState(GLOBAL_FILTERS);

  private readonly time = urlState({ range: GLOBAL_FILTERS.range, window: WINDOW_PARAM });

  private readonly path = urlPath();

  readonly project = this.url.select('project');

  readonly environments = this.url.select('environment');

  readonly range = this.url.select('range');

  readonly rangePhrase = computed(() => rangePhrase(this.range()));

  readonly from = computed<string | undefined>(() => {
    this.path();
    return rangeStart(this.range(), Date.now());
  });

  linkParams(extra?: Params): Params {
    return extra ? { ...this.url.params(), ...extra } : this.url.params();
  }

  setProjects(projects: number[]): void {
    this.url.set({ project: projects });
  }

  setEnvironments(environments: string[]): void {
    this.url.set({ environment: environments });
  }

  setRange(range: RangeKey): void {
    this.time.set({ range, window: null });
  }
}

export function rangePhrase(range: RangeKey): string | null {
  const option = RANGES.find((r) => r.value === range);
  return option?.hours ? `in the ${option.label.toLowerCase()}` : null;
}

export function environmentPhrase(environments: readonly string[]): string | null {
  return environments.length > 0 ? `in ${environments.join(', ')}` : null;
}

export function widerRange(range: RangeKey): (typeof RANGES)[number] | null {
  const index = RANGES.findIndex((option) => option.value === range);
  return RANGES[index + 1] ?? null;
}
