import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmBadge } from '@spartan-ng/helm/badge';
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
import { Issue, IssueFilters, IssuePage } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { param, urlSearch, urlState } from '../../core/url-state';
import { Sparkline } from '../../shared/sparkline';
import { LevelBadge } from '../../shared/level-badge';
import { timeAgo } from '../../shared/ui';

const BASE = API_BASE;

/** `''` is "All": the `status` param present but empty, where its absence means unresolved. */
const STATUSES = ['unresolved', 'resolved', ''] as const;
type Status = (typeof STATUSES)[number];

const SORTS = ['last_seen', 'count'] as const;
type Sort = (typeof SORTS)[number];

/** Issues list: the home page. */
@Component({
  selector: 'app-issues',
  imports: [
    FormsModule,
    RouterLink,
    Sparkline,
    LevelBadge,
    HlmButton,
    HlmButtonGroup,
    HlmInput,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmBadge,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmSpinner,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './issues.html',
})
export class IssuesPage {
  readonly filters = inject(GlobalFilters);

  readonly statusTabs: { value: Status; label: string }[] = [
    { value: 'unresolved', label: 'Unresolved' },
    { value: 'resolved', label: 'Resolved' },
    { value: '', label: 'All' },
  ];

  private readonly url = urlState({
    status: param.oneOf(STATUSES, 'unresolved'),
    sort: param.oneOf(SORTS, 'last_seen'),
  });

  readonly status = this.url.select('status');
  readonly sort = this.url.select('sort');
  readonly search = urlSearch();

  readonly timeAgo = timeAgo;

  private readonly list = keysetList<IssuePage, Issue>({
    request: () => ({
      url: `${BASE}/issues`,
      params: toQueryParams<IssueFilters>({
        project: this.filters.project(),
        environment: this.filters.environments(),
        from: this.filters.from(),
        status: this.status(),
        sort: this.sort(),
        query: this.search.query(),
      }),
    }),
    items: (page) => page.issues,
  });

  readonly issues = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;

  loadMore(): void {
    this.list.loadMore();
  }

  setStatus(status: Status): void {
    this.url.set({ status });
  }

  onSortChange(event: Event): void {
    this.url.set({ sort: (event.target as HTMLSelectElement).value as Sort });
  }
}
