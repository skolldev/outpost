import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HlmCard } from '@spartan-ng/helm/card';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';

import { Api } from '../../core/api';
import { UptimeMonitorOverview } from '../../core/models';
import { UptimeStripes, intervalLabel, uptimeStatusColor } from './uptime-stripes';

/**
 * Uptime status page: one row per monitor with 90 daily stripes (fixed UTC
 * window, independent of the global filters) plus open incidents on top. A
 * Monitor's URL and each of its stripes open its detail page.
 */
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
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly monitors = signal<UptimeMonitorOverview[]>([]);

  readonly incidents = computed(() =>
    this.monitors().filter((monitor) => monitor.open_incident !== null),
  );

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const overview = await firstValueFrom(this.api.uptimeOverview());
      this.monitors.set(overview.monitors);
    } catch {
      this.error.set('Could not load uptime data.');
    } finally {
      this.loading.set(false);
    }
  }

  readonly statusColor = uptimeStatusColor;
  readonly intervalLabel = intervalLabel;
}
