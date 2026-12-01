import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router } from '@angular/router';
import { filter, map } from 'rxjs';

import { param, urlState } from './url-state';

/** The time ranges the picker offers; `all` has no lower bound. */
export const RANGES = [
  { value: '1h', label: 'Last hour', hours: 1 },
  { value: '24h', label: 'Last 24 hours', hours: 24 },
  { value: '7d', label: 'Last 7 days', hours: 168 },
  { value: '14d', label: 'Last 14 days', hours: 336 },
  { value: '30d', label: 'Last 30 days', hours: 720 },
  { value: 'all', label: 'All time', hours: null },
] as const;

export type RangeKey = (typeof RANGES)[number]['value'];

const DEFAULT_RANGE: RangeKey = '14d';

/**
 * The query params that make up the global filter context — the only ones a link
 * into another section carries (ADR 0032).
 */
export const GLOBAL_FILTERS = {
  project: param.numbers(),
  environment: param.strings(),
  range: param.oneOf(
    RANGES.map((range) => range.value),
    DEFAULT_RANGE,
  ),
};

/** Global filter context (project + environments + time range), URL-addressable. */
@Injectable({ providedIn: 'root' })
export class GlobalFilters {
  private readonly router = inject(Router);
  private readonly url = urlState(GLOBAL_FILTERS);

  /** The current route path, without query or fragment; what `from` re-anchors on. */
  private readonly path = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => pathOf(this.router.url)),
    ),
    { initialValue: pathOf(this.router.url) },
  );

  /** In-scope Project ids; empty = all Projects (the `project` param is omitted). */
  readonly project = this.url.select('project');

  readonly environments = this.url.select('environment');

  /** Time range key; a value the picker does not offer reads as the default. */
  readonly range = this.url.select('range');

  /**
   * ISO "from" instant for the current range, or undefined for "all". "Now" is
   * re-read when the range or the route path changes, so moving to another page
   * slides the window forward. A query-only change keeps it: a Logs brush drag or a
   * page filter must not move `from`, or every such change would refetch the chart
   * (ADR 0011). A tab left on one page stays anchored until the next page change.
   */
  readonly from = computed<string | undefined>(() => {
    this.path();
    const hours = RANGES.find((range) => range.value === this.range())?.hours;
    return hours ? new Date(Date.now() - hours * 3600_000).toISOString() : undefined;
  });

  /**
   * Query params for a link into another section: the global filters plus whatever
   * the link itself names. Bind it to `[queryParams]` instead of
   * `queryParamsHandling="merge"`, which would drag this page's own filters along —
   * they mean something different, or nothing, where the link goes. Links between a
   * list and its own detail page still merge, so going back restores the list
   * (ADR 0032).
   */
  linkParams(extra?: Params): Params {
    return extra ? { ...this.url.params(), ...extra } : this.url.params();
  }

  setProjects(projects: number[]): void {
    // Environment Names are cross-project (ADR 0009); pruning to the intersection happens in the shell, not here.
    this.url.set({ project: projects });
  }

  setEnvironments(environments: string[]): void {
    this.url.set({ environment: environments });
  }

  setRange(range: RangeKey): void {
    this.url.set({ range });
  }
}

function pathOf(url: string): string {
  return url.split(/[?#]/, 1)[0];
}
