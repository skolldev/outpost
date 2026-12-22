import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCard } from '@spartan-ng/helm/card';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

import { API_BASE } from '../../core/api-base';
import { keysetList } from '../../core/keyset-list';
import {
  UptimeFailedCheck,
  UptimeFailedCheckFilters,
  UptimeFailedCheckPage,
} from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { FailureDetailsView, failureHeadline } from './failure-details';

@Component({
  selector: 'app-failed-checks',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    HlmBadge,
    HlmButton,
    HlmCard,
    HlmSpinner,
    FailureDetailsView,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col items-start gap-2' },
  templateUrl: './failed-checks.html',
})
export class FailedChecks {
  readonly monitorId = input.required<number>();
  readonly day = input<string | null>(null);
  readonly incidentId = input<number | null>(null);

  readonly list = keysetList<UptimeFailedCheckPage, UptimeFailedCheck>({
    request: () => ({
      url: `${API_BASE}/uptime/monitors/${this.monitorId()}/failed-checks`,
      params: toQueryParams<UptimeFailedCheckFilters>({
        day: this.day(),
        incident_id: this.incidentId(),
      }),
    }),
    items: (page) => page.failed_checks,
  });

  readonly inIncident = computed(() => this.incidentId() !== null);

  readonly scopeLabel = computed(() => {
    if (this.inIncident()) return 'in this incident';
    return this.day() ? 'on this day' : 'in the last 90 days';
  });

  readonly failureHeadline = failureHeadline;
}
