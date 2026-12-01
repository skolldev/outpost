import { Injectable, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { computed } from '@angular/core';

/**
 * The query params that make up the global filter context — the only ones a link
 * into another section carries (ADR 0032).
 */
export const GLOBAL_FILTER_KEYS = ['project', 'environment', 'range'] as const;

/**
 * The query params for a link into another section: the global filters out of `all`,
 * plus whatever the link itself names. Everything else in `all` is a page-local filter
 * of the page being left, and means something different — or nothing — where the link
 * goes (ADR 0032).
 */
export function globalLinkParams(all: Params, extra: Params = {}): Params {
  const params: Params = {};
  for (const key of GLOBAL_FILTER_KEYS) {
    const value: unknown = all[key];
    if (value != null && value !== '') params[key] = value;
  }
  return { ...params, ...extra };
}

/** Global filter context (project + environments + time range), URL-addressable. */
@Injectable({ providedIn: 'root' })
export class GlobalFilters {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly queryParams = toSignal(this.route.queryParams, { initialValue: {} as Params });

  /** In-scope Project ids; empty = all Projects (the `project` param is omitted). */
  readonly project = computed<number[]>(() => {
    const raw = this.queryParams()['project'];
    if (raw == null || raw === '') return [];
    const list = Array.isArray(raw) ? raw : [raw];
    return list.map(Number).filter((id) => !Number.isNaN(id));
  });

  readonly environments = computed<string[]>(() => {
    const raw = this.queryParams()['environment'];
    if (raw == null || raw === '') return [];
    return Array.isArray(raw) ? raw : [raw];
  });

  /** Time range key: 1h | 24h | 7d | 14d | 30d | all */
  readonly range = computed<string>(() => this.queryParams()['range'] ?? '14d');

  /** ISO "from" instant for the current range, or undefined for "all". */
  readonly from = computed<string | undefined>(() => {
    const hours: Record<string, number> = { '1h': 1, '24h': 24, '7d': 168, '14d': 336, '30d': 720 };
    const h = hours[this.range()];
    return h ? new Date(Date.now() - h * 3600_000).toISOString() : undefined;
  });

  private readonly globalParams = computed<Params>(() => globalLinkParams(this.queryParams()));

  /**
   * Query params for a link into another section — bind it to `[queryParams]` instead
   * of `queryParamsHandling="merge"`, which would drag this page's own filters along.
   * Links between a list and its own detail page still merge, so going back restores
   * the list (ADR 0032).
   */
  linkParams(extra?: Params): Params {
    return extra ? { ...this.globalParams(), ...extra } : this.globalParams();
  }

  setProjects(projects: number[]): void {
    // Environment Names are cross-project (ADR 0009); pruning to the intersection happens in the shell, not here.
    this.merge({ project: projects.length ? projects.map(String) : null });
  }

  setEnvironments(environments: string[]): void {
    this.merge({ environment: environments.length ? environments : null });
  }

  setRange(range: string): void {
    this.merge({ range: range === '14d' ? null : range });
  }

  private merge(params: Params): void {
    void this.router.navigate([], { queryParams: params, queryParamsHandling: 'merge' });
  }
}
