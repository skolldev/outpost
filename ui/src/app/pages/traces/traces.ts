import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { HlmTableImports } from '@spartan-ng/helm/table';
import {
  HlmEmpty,
  HlmEmptyHeader,
  HlmEmptyTitle,
  HlmEmptyDescription,
  HlmEmptyContent,
} from '@spartan-ng/helm/empty';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { keysetList } from '../../core/keyset-list';
import { TraceFilters, TracePage, TraceSummary } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import { ProjectLegend } from '../../shared/project-legend';
import { formatDuration, FULL_TIMESTAMP, projectColor, timeAgo } from '../../shared/ui';

const BASE = API_BASE;

@Component({
  selector: 'app-traces',
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    HlmButton,
    HlmInput,
    HlmBadge,
    HlmSwitch,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmEmptyContent,
    FilterChips,
    ProjectLegend,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './traces.html',
})
export class TracesPage {
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);

  readonly formatDuration = formatDuration;
  readonly projectColor = projectColor;
  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;

  private readonly url = urlState({
    has_errors: param.flag(),
    min_duration: param.number(),
    max_duration: param.number(),
    release: param.string(),
    name: param.string(),
    op: param.string(),
    no_op: param.flag(),
  });

  readonly hasErrors = this.url.select('has_errors');
  readonly minDuration = this.url.select('min_duration');
  readonly maxDuration = this.url.select('max_duration');
  readonly release = this.url.select('release');
  readonly name = this.url.select('name');
  readonly op = this.url.select('op');
  readonly noOp = this.url.select('no_op');
  readonly search = urlSearch();

  private readonly list = keysetList<TracePage, TraceSummary>({
    request: () => ({
      url: `${BASE}/traces`,
      params: toQueryParams<TraceFilters>({
        project: this.filters.project(),
        environment: this.filters.environments(),
        release: this.release(),
        from: this.filters.from(),
        has_errors: this.hasErrors(),
        min_duration: this.minDuration(),
        max_duration: this.maxDuration(),
        query: this.search.query(),
        name: this.name(),
        op: this.op(),
        no_op: this.noOp(),
      }),
    }),
    items: (page) => page.traces,
  });

  readonly traces = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;
  readonly failed = this.list.failed;

  readonly showFailed = computed(() => this.failed() && this.traces().length === 0);

  readonly showEmpty = computed(
    () => this.traces().length === 0 && !this.loading() && !this.failed(),
  );

  readonly filterChips = computed<FilterChip[]>(() => {
    const min = this.minDuration();
    const max = this.maxDuration();
    const release = this.release();
    const name = this.name();
    const op = this.op();
    return [
      ...(name ? [{ key: 'name', label: 'name', value: name }] : []),
      ...(op ? [{ key: 'op', label: 'op', value: op }] : []),
      ...(this.noOp() ? [{ key: 'no_op', label: 'op', op: 'is', value: 'not set' }] : []),
      ...(min != null
        ? [{ key: 'min_duration', label: 'duration', op: '≥', value: formatDuration(min) }]
        : []),
      ...(max != null
        ? [{ key: 'max_duration', label: 'duration', op: '≤', value: formatDuration(max) }]
        : []),
      ...(release ? [{ key: 'release', label: 'release', value: release }] : []),
    ];
  });

  readonly projectIds = computed(() => [...new Set(this.traces().map((t) => t.project_id))]);

  loadMore(): void {
    this.list.loadMore();
  }

  retry(): void {
    this.list.retry();
  }

  removeFilter(key: string): void {
    if (key === 'min_duration' || key === 'max_duration') {
      this.url.set({ [key]: undefined });
    } else if (key === 'release' || key === 'name' || key === 'op') {
      this.url.set({ [key]: '' });
    } else if (key === 'no_op') {
      this.url.set({ no_op: false });
    }
  }

  toggleErrorsOnly(): void {
    this.url.set({ has_errors: !this.hasErrors() });
  }
}
