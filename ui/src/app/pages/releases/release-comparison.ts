import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters, environmentPhrase } from '../../core/filters';
import {
  ComparedIssue,
  ReleaseComparison,
  ReleaseComparisonCategory,
  ReleaseEvidence,
} from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { param, urlState } from '../../core/url-state';
import { latestValue } from '../../core/latest-value';
import { IssueStatusBadge } from '../../shared/issue-status-badge';
import { FULL_TIMESTAMP, timeAgo } from '../../shared/ui';

interface ComparisonRequest {
  project: number;
  version: string;
  baseline: string;
  environment: string[];
}

interface CategoryCopy {
  category: ReleaseComparisonCategory;
  title: string;
  explain: (baseline: string) => string;
}

interface CategoryGroup {
  category: ReleaseComparisonCategory;
  id: string;
  title: string;
  explanation: string;
  count: number;
  issues: ComparedIssue[];
  onBaselineOnly: boolean;
}

const CATEGORIES: CategoryCopy[] = [
  {
    category: 'new',
    title: 'New',
    explain: () => 'No retained Event before the first one on this Release.',
  },
  {
    category: 'returning',
    title: 'Returning',
    explain: (baseline) => `Has earlier Events, but none on ${baseline}.`,
  },
  {
    category: 'ongoing',
    title: 'Ongoing',
    explain: (baseline) => `Also seen on ${baseline}.`,
  },
  {
    category: 'no_earlier_events_retained',
    title: 'No earlier Events retained',
    explain: (baseline) =>
      `The Data Retention Policy has deleted Events from before ${baseline} was First seen, so these could be New or Returning.`,
  },
  {
    category: 'not_seen',
    title: 'Not seen on this Release',
    explain: (baseline) =>
      `Seen on ${baseline}, with no Event on this Release. That does not show they are fixed.`,
  },
];

@Component({
  selector: 'app-release-comparison',
  imports: [
    DatePipe,
    RouterLink,
    HlmButton,
    HlmNativeSelect,
    HlmNativeSelectOption,
    IssueStatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './release-comparison.html',
})
export class ReleaseComparisonSection {
  readonly project = input.required<number>();
  readonly version = input.required<string>();

  private readonly filters = inject(GlobalFilters);
  private readonly url = urlState({ baseline: param.string() });

  readonly pickedBaseline = this.url.select('baseline');

  private readonly resource = httpResource<ReleaseComparison>(() => ({
    url: `${API_BASE}/releases/release/comparison`,
    params: toQueryParams<ComparisonRequest>({
      project: this.project(),
      version: this.version(),
      baseline: this.pickedBaseline(),
      environment: this.filters.environments(),
    }),
  }));
  readonly comparison = latestValue(this.resource, () => `${this.project()} ${this.version()}`);

  readonly loading = computed(() => this.resource.isLoading());
  readonly baselineRefused = computed(() => {
    const error = this.resource.error();
    return error instanceof HttpErrorResponse && error.status === 400 && !!this.pickedBaseline();
  });
  readonly failed = computed(() => this.resource.error() != null && !this.baselineRefused());

  readonly inScope = computed(() => {
    const phrase = environmentPhrase(this.filters.environments());
    return phrase ? ` ${phrase}` : '';
  });
  readonly issueParams = computed<Params>(() =>
    this.filters.linkParams({ project: [this.project()] }),
  );

  readonly groups = computed<CategoryGroup[]>(() => {
    const comparison = this.comparison();
    const baseline = comparison?.baseline;
    if (!comparison || !baseline) return [];
    return CATEGORIES.map(({ category, title, explain }) => ({
      category,
      id: `release-comparison-${category}`,
      title,
      explanation: explain(baseline),
      count: comparison.counts[category],
      issues: comparison.issues.filter((issue) => issue.category === category),
      onBaselineOnly: category === 'not_seen',
    })).filter((group) => group.count > 0);
  });

  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;

  onBaselineChange(event: Event): void {
    this.url.set({ baseline: (event.target as HTMLSelectElement).value });
  }

  useDefaultBaseline(): void {
    this.url.set({ baseline: '' });
  }

  events(evidence: ReleaseEvidence | null): string {
    const count = evidence?.event_count ?? 0;
    return `${count} ${count === 1 ? 'Event' : 'Events'}`;
  }
}
