import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { HlmCard } from '@spartan-ng/helm/card';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { latestValue } from '../../core/latest-value';
import { UptimeOverview, UptimeOverviewFilters } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { UptimeStripes, intervalLabel, uptimeStatusColor } from './uptime-stripes';

@Component({
  selector: 'app-uptime',
  imports: [
    DatePipe,
    HlmCard,
    HlmSpinner,
    RouterLink,
    UptimeStripes,
    HlmButton,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './uptime.html',
})
export class UptimePage {
  private readonly filters = inject(GlobalFilters);

  private readonly overview = httpResource<UptimeOverview>(() => ({
    url: `${API_BASE}/uptime/overview`,
    params: toQueryParams<UptimeOverviewFilters>({
      project: this.filters.project(),
      environment: this.filters.environments(),
    }),
  }));

  private readonly latest = latestValue(this.overview);

  readonly loading = computed(() => this.latest() === undefined && this.overview.isLoading());
  readonly error = computed(() => (this.overview.error() ? 'Could not load uptime data.' : null));
  readonly monitors = computed(() => this.latest()?.monitors ?? []);
  readonly filtered = computed(
    () => this.filters.project().length > 0 || this.filters.environments().length > 0,
  );

  readonly incidents = computed(() =>
    this.monitors().filter((monitor) => monitor.open_incident !== null),
  );

  load(): void {
    this.overview.reload();
  }

  readonly statusColor = uptimeStatusColor;
  readonly intervalLabel = intervalLabel;
}
