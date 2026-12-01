import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import {
  HlmEmpty,
  HlmEmptyHeader,
  HlmEmptyTitle,
  HlmEmptyDescription,
} from '@spartan-ng/helm/empty';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { latestValue } from '../../core/latest-value';
import {
  TransactionGroup,
  TransactionGroupDetail,
  TransactionGroupDetailFilters,
  TransactionGroupDetailNotFound,
  TransactionGroupTrend,
} from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { param, urlState } from '../../core/url-state';
import { DurationTrendChart } from '../../shared/duration-trend';
import { formatDuration, formatTotalDuration, projectColor } from '../../shared/ui';
import { RangeClampNotice } from './range-clamp-notice';

const BASE = API_BASE;

/** One statistic on the header, so the template loops rather than repeating a cell nine times. */
interface Statistic {
  label: string;
  value: string;
  hint?: string;
}

/**
 * Transaction Group detail: the clicked row's statistics, plus links to its slow and
 * typical Traces for investigating why. Identity travels in query params, not a path
 * segment, since transaction names can contain slashes — as `group_project`, `name`
 * and `op`.
 */
@Component({
  selector: 'app-transaction-group-detail',
  imports: [
    RouterLink,
    HlmBadge,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
    HlmButton,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    RangeClampNotice,
    DurationTrendChart,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './transaction-group-detail.html',
})
export class TransactionGroupDetailPage {
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);

  readonly projectColor = projectColor;

  private readonly url = urlState({
    group_project: param.number(),
    // Not the global filter here: links made before `group_project` existed name the group's Project in it.
    project: param.numbers(),
    name: param.string(),
    op: param.string(),
    release: param.string(),
  });

  readonly name = this.url.select('name');

  /** Absent, blank and missing all mean the same group: the one whose op is null. */
  readonly op = computed<string | null>(() => this.url.select('op')() || null);

  /**
   * The Project the group belongs to. It has its own param rather than borrowing the
   * global filter's `project`: that one is a multi-select list the user keeps
   * editing, and this is an identity. Links made before the param existed carry the
   * identity in `project`, so that is read when `group_project` is absent.
   */
  readonly project = computed<number | undefined>(
    () => this.url.select('group_project')() ?? this.url.select('project')()[0],
  );

  private readonly release = this.url.select('release');

  private readonly detail = httpResource<TransactionGroupDetail>(() => {
    const project = this.project();
    if (project == null || !this.name()) return undefined;
    return {
      url: `${BASE}/transaction-groups/detail`,
      params: toQueryParams<TransactionGroupDetailFilters>({
        project,
        name: this.name(),
        op: this.op(),
        environment: this.filters.environments(),
        release: this.release(),
        from: this.filters.from(),
      }),
    };
  });

  /** The last detail that loaded, held while a filter change refetches so the header and chart stay put. */
  private readonly latest = latestValue(this.detail);

  readonly loading = this.detail.isLoading;

  readonly group = computed<TransactionGroup | null>(() => this.latest()?.group ?? null);

  readonly trend = computed<TransactionGroupTrend | undefined>(() => this.latest()?.trend);

  /**
   * Upper edge of the window the server answered over — the chart's axis span. Read
   * from the response, not `GlobalFilters` (no upper bound), so the axis matches the
   * moment the server resolved "now".
   */
  readonly windowTo = computed<string | undefined>(() => this.latest()?.to);

  /**
   * A 404 here is expected — a shared link to an endpoint that's gone quiet — not a
   * failure; only other statuses are shown as an error.
   */
  readonly notFound = computed(() => this.status() === 404);

  readonly error = computed(() => {
    const status = this.status();
    if (status == null || status === 404) return null;
    return 'Could not load this Transaction Group.';
  });

  /** Missing from the URL entirely — a hand-edited or truncated link. */
  readonly incompleteLink = computed(() => this.project() == null || !this.name());

  readonly rangeClamped = computed(() => {
    const latest = this.latest();
    if (latest) return latest.range_clamped;
    return this.notFoundBody()?.range_clamped ?? false;
  });

  /** The header, in the leaderboard's own column order so the eye lands in the same places. */
  readonly statistics = computed<Statistic[]>(() => {
    const group = this.group();
    if (!group) return [];
    return [
      { label: 'Received', value: group.count.toLocaleString(), hint: 'Transactions' },
      { label: 'Total time', value: formatTotalDuration(group.total_ms) },
      { label: 'p50', value: formatDuration(group.p50_ms) },
      { label: 'p95', value: formatDuration(group.p95_ms) },
      { label: 'p99', value: formatDuration(group.p99_ms) },
      { label: 'Avg', value: formatDuration(group.avg_ms) },
      { label: 'Max', value: formatDuration(group.max_ms) },
    ];
  });

  /**
   * Traces page filtered to this group's slow Traces (at or above its p95). Known
   * imprecision (#162): the Traces page matches names by case-insensitive substring
   * and can't pin an op, so this also surfaces e.g. `GET /orders/{id}` for a
   * `GET /orders` group.
   */
  readonly slowTracesParams = computed<Params>(() =>
    this.tracesLink({ min_duration: this.group()?.p95_ms ?? 0 }),
  );

  /**
   * Traces page filtered to this group's typical Traces: the band from p50 to p95,
   * excluding both the slow tail and fast outliers (a cache hit diffs no more usefully
   * than another slow request).
   */
  readonly typicalTracesParams = computed<Params>(() =>
    this.tracesLink({
      min_duration: this.group()?.p50_ms ?? 0,
      max_duration: this.group()?.p95_ms ?? 0,
    }),
  );

  readonly formatDuration = formatDuration;

  /**
   * Back to the list this was opened from; the group's identity means nothing there,
   * so it's cleared while everything else merges.
   */
  readonly backToListParams: Params = { group_project: null, name: null, op: null };

  /**
   * A link into the Traces page, which is another section: the global filters plus
   * what narrows Traces to this group (ADR 0032) — nothing else of this page's URL.
   */
  private tracesLink(band: Params): Params {
    return this.filters.linkParams({
      query: this.name(),
      ...(this.release() ? { release: this.release() } : {}),
      ...band,
      // Override the range to 30d so Traces searches the same window the percentiles were computed from.
      ...(this.rangeClamped() ? { range: '30d' } : {}),
    });
  }

  private status(): number | undefined {
    const error = this.detail.error() as HttpErrorResponse | undefined;
    return error?.status;
  }

  private notFoundBody(): TransactionGroupDetailNotFound | null {
    const error = this.detail.error() as HttpErrorResponse | undefined;
    if (error?.status !== 404 || !error.error || typeof error.error !== 'object') return null;
    return error.error as TransactionGroupDetailNotFound;
  }
}
