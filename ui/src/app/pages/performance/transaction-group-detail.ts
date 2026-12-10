import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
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
import {
  formatDuration,
  formatTotalDuration,
  FULL_TIMESTAMP,
  projectColor,
  timeAgo,
} from '../../shared/ui';
import { RangeClampNotice } from './range-clamp-notice';

const BASE = API_BASE;

interface Statistic {
  label: string;
  value: string;
  hint?: string;
}

@Component({
  selector: 'app-transaction-group-detail',
  imports: [
    DatePipe,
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
  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;

  private readonly url = urlState({
    group_project: param.number(),
    project: param.numbers(),
    name: param.string(),
    op: param.string(),
    release: param.string(),
  });

  readonly name = this.url.select('name');

  readonly op = computed<string | null>(() => this.url.select('op')() || null);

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

  private readonly latest = latestValue(this.detail);

  readonly loading = this.detail.isLoading;

  readonly group = computed<TransactionGroup | null>(() => this.latest()?.group ?? null);

  readonly transactionsWithErrors = computed(() => this.latest()?.transactions_with_errors ?? 0);

  readonly trend = computed<TransactionGroupTrend | undefined>(() => this.latest()?.trend);

  readonly windowTo = computed<string | undefined>(() => this.latest()?.to);

  readonly notFound = computed(() => this.status() === 404);

  readonly error = computed(() => {
    const status = this.status();
    if (status == null || status === 404) return null;
    return 'Could not load this Transaction Group.';
  });

  readonly incompleteLink = computed(() => this.project() == null || !this.name());

  readonly rangeClamped = computed(() => {
    const latest = this.latest();
    if (latest) return latest.range_clamped;
    return this.notFoundBody()?.range_clamped ?? false;
  });

  readonly statistics = computed<Statistic[]>(() => {
    const group = this.group();
    if (!group) return [];
    return [
      { label: 'Received', value: group.count.toLocaleString(), hint: 'Transactions' },
      {
        label: 'With errors',
        value: this.transactionsWithErrors().toLocaleString(),
        hint: errorShare(this.transactionsWithErrors(), group.count),
      },
      { label: 'Total time', value: formatTotalDuration(group.total_ms) },
      { label: 'p50', value: formatDuration(group.p50_ms) },
      { label: 'p95', value: formatDuration(group.p95_ms) },
      { label: 'p99', value: formatDuration(group.p99_ms) },
      { label: 'Avg', value: formatDuration(group.avg_ms) },
      { label: 'Max', value: formatDuration(group.max_ms) },
    ];
  });

  readonly slowTracesParams = computed<Params>(() =>
    this.tracesLink({ min_duration: this.group()?.p95_ms ?? 0 }),
  );

  readonly typicalTracesParams = computed<Params>(() =>
    this.tracesLink({
      min_duration: this.group()?.p50_ms ?? 0,
      max_duration: this.group()?.p95_ms ?? 0,
    }),
  );

  readonly errorTracesParams = computed<Params>(() => this.tracesLink({ has_errors: true }));

  readonly formatDuration = formatDuration;

  readonly backToListParams: Params = { group_project: null, name: null, op: null };

  private tracesLink(band: Params): Params {
    return this.filters.linkParams({
      name: this.name(),
      ...(this.op() ? { op: this.op() } : { no_op: true }),
      ...(this.release() ? { release: this.release() } : {}),
      ...band,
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

function errorShare(withErrors: number, count: number): string {
  if (withErrors === 0) return 'No Trace recorded an error';
  const percent = (withErrors / count) * 100;
  if (percent < 0.1) return '<0.1% of Transactions';
  return `${percent.toFixed(percent < 10 ? 1 : 0)}% of Transactions`;
}
