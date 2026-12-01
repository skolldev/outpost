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
} from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { keysetList } from '../../core/keyset-list';
import { TracePage, TraceSummary } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { traceParams } from '../../core/query-params';
import { param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import { ProjectLegend } from '../../shared/project-legend';
import { formatDuration, projectColor } from '../../shared/ui';

const BASE = API_BASE;

/** Traces page: searchable list of distributed traces. */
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
    HlmSpinner,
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

  private readonly url = urlState({
    has_errors: param.flag(),
    // The duration band and release arrive via a link from the Performance view (#162); they have no input here, only a chip that clears them.
    min_duration: param.number(),
    max_duration: param.number(),
    release: param.string(),
  });

  readonly hasErrors = this.url.select('has_errors');
  readonly minDuration = this.url.select('min_duration');
  readonly maxDuration = this.url.select('max_duration');
  readonly release = this.url.select('release');
  readonly search = urlSearch();

  private readonly list = keysetList<TracePage, TraceSummary>({
    request: () => ({
      url: `${BASE}/traces`,
      params: traceParams({
        project: this.filters.project(),
        environment: this.filters.environments(),
        release: this.release() || undefined,
        from: this.filters.from(),
        hasErrors: this.hasErrors() || undefined,
        minDuration: this.minDuration(),
        maxDuration: this.maxDuration(),
        query: this.search.query() || undefined,
      }),
    }),
    items: (page) => page.traces,
  });

  readonly traces = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;

  /** The link-carried filters, each shown so it can be seen and cleared. */
  readonly filterChips = computed<FilterChip[]>(() => {
    const min = this.minDuration();
    const max = this.maxDuration();
    const release = this.release();
    return [
      ...(min != null
        ? [{ key: 'min_duration', label: 'duration', op: '≥', value: formatDuration(min) }]
        : []),
      ...(max != null
        ? [{ key: 'max_duration', label: 'duration', op: '≤', value: formatDuration(max) }]
        : []),
      ...(release ? [{ key: 'release', label: 'release', value: release }] : []),
    ];
  });

  /** Distinct project ids in the loaded traces, for the color legend. */
  readonly projectIds = computed(() => [...new Set(this.traces().map((t) => t.project_id))]);

  loadMore(): void {
    this.list.loadMore();
  }

  removeFilter(key: string): void {
    if (key === 'min_duration' || key === 'max_duration') {
      this.url.set({ [key]: undefined });
    } else if (key === 'release') {
      this.url.set({ release: '' });
    }
  }

  toggleErrorsOnly(): void {
    this.url.set({ has_errors: !this.hasErrors() });
  }
}
