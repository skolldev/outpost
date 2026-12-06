import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmTableImports } from '@spartan-ng/helm/table';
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
  Release,
  TransactionGroup,
  TransactionGroupFilters,
  TransactionGroupPage,
  TransactionGroupSort,
} from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { valueOr } from '../../core/value-or';
import { toQueryParams } from '../../core/query-params';
import { param, urlSearch, urlState } from '../../core/url-state';
import { ProjectLegend } from '../../shared/project-legend';
import { RangeClampNotice } from './range-clamp-notice';
import { formatDuration, formatTotalDuration, projectColor } from '../../shared/ui';

const BASE = API_BASE;

const HIGH_CARDINALITY_GROUPS = 5_000;

const SORTS: { value: TransactionGroupSort; label: string }[] = [
  { value: 'total_ms', label: 'Sort: total time' },
  { value: 'p95', label: 'Sort: p95' },
  { value: 'p50', label: 'Sort: p50' },
  { value: 'count', label: 'Sort: received' },
];

const DEFAULT_SORT: TransactionGroupSort = 'total_ms';

@Component({
  selector: 'app-performance',
  imports: [
    FormsModule,
    RouterLink,
    HlmBadge,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
    HlmInput,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    ProjectLegend,
    RangeClampNotice,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './performance.html',
})
export class PerformancePage {
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);

  readonly formatDuration = formatDuration;
  readonly projectColor = projectColor;
  readonly sorts = SORTS;

  private readonly url = urlState({
    sort: param.oneOf(
      SORTS.map((option) => option.value),
      DEFAULT_SORT,
    ),
    release: param.string(),
  });

  readonly sort = this.url.select('sort');
  readonly release = this.url.select('release');
  readonly search = urlSearch();

  readonly releaseProject = computed<number | undefined>(() => {
    const selected = this.filters.project();
    if (selected.length === 1) return selected[0];
    if (selected.length > 1) return undefined;
    const all = this.projects.projects();
    return all.length === 1 ? all[0].id : undefined;
  });

  private readonly releaseList = httpResource<Release[]>(
    () => {
      const project = this.releaseProject();
      return project == null ? undefined : { url: `${BASE}/releases`, params: { project } };
    },
    { defaultValue: [] },
  );

  private readonly releaseRows = valueOr(this.releaseList, []);

  readonly releases = computed<string[]>(() => {
    const versions = this.releaseRows().map((release) => release.version);
    const chosen = this.release();
    return chosen && !versions.includes(chosen) ? [chosen, ...versions] : versions;
  });

  readonly releaseFilterUnavailable = computed(
    () => this.releases().length === 0 && this.releaseProject() === undefined,
  );

  private readonly page = httpResource<TransactionGroupPage>(() => ({
    url: `${BASE}/transaction-groups`,
    params: toQueryParams<TransactionGroupFilters>({
      project: this.filters.project(),
      environment: this.filters.environments(),
      release: this.release(),
      query: this.search.query(),
      sort: this.sort(),
      from: this.filters.from(),
    }),
  }));

  private readonly latest = latestValue(this.page);

  readonly loading = this.page.isLoading;
  readonly error = computed(() => (this.page.error() ? 'Could not load Performance data.' : null));
  readonly groups = computed<TransactionGroup[]>(() => this.latest()?.groups ?? []);
  readonly rangeClamped = computed(() => this.latest()?.range_clamped ?? false);
  readonly truncated = computed(() => this.latest()?.truncated ?? false);

  readonly distinctGroups = computed(() => this.latest()?.distinct_groups ?? 0);

  readonly highCardinality = computed(() => this.distinctGroups() > HIGH_CARDINALITY_GROUPS);

  readonly projectIds = computed(() => [...new Set(this.groups().map((g) => g.project_id))]);

  readonly groupKey = (group: TransactionGroup): string =>
    JSON.stringify([group.project_id, group.name, group.op]);

  readonly formatCount = (count: number): string => count.toLocaleString();

  readonly formatTotal = formatTotalDuration;

  onSortChange(event: Event): void {
    this.url.set({ sort: (event.target as HTMLSelectElement).value as TransactionGroupSort });
  }

  onReleaseChange(event: Event): void {
    this.url.set({ release: (event.target as HTMLSelectElement).value });
  }
}
