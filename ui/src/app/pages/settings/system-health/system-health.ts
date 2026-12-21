import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
} from '@angular/core';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

import { API_BASE } from '../../../core/api-base';
import { HealthStatus, IngestHealth, RetentionRun, SystemHealth } from '../../../core/models';
import { valueOr } from '../../../core/value-or';

export const REFRESH_EVERY_MS = 30_000;
const DOCS = 'https://getoutpost.dev/docs';

const STATUS_LABELS: Record<HealthStatus, string> = {
  ok: 'OK',
  attention: 'Needs attention',
  problem: 'Problem',
  unavailable: 'Unavailable',
};

const STATUS_CLASSES: Record<HealthStatus, string> = {
  ok: 'border-[color-mix(in_oklch,var(--level-success)_30%,transparent)] bg-[var(--level-success-bg)] text-[var(--level-success)]',
  attention:
    'border-[color-mix(in_oklch,var(--level-warn)_30%,transparent)] bg-[var(--level-warn-bg)] text-[var(--level-warn)]',
  problem:
    'border-[color-mix(in_oklch,var(--level-error)_30%,transparent)] bg-[var(--level-error-bg)] text-[var(--level-error)]',
  unavailable: 'text-muted-foreground',
};

@Component({
  selector: 'app-health-status',
  imports: [HlmBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span hlmBadge variant="outline" [class]="classes()">{{ label() }}</span>`,
})
export class HealthStatusBadge {
  readonly status = input.required<HealthStatus>();
  readonly label = computed(() => STATUS_LABELS[this.status()]);
  readonly classes = computed(() => STATUS_CLASSES[this.status()]);
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(1)} ${units[unit]}`;
}

function plural(count: number, noun: string): string {
  return `${formatCount(count)} ${noun}${count === 1 ? '' : 's'}`;
}

export function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

@Component({
  selector: 'app-system-health-settings',
  imports: [
    DatePipe,
    HealthStatusBadge,
    HlmAlert,
    HlmAlertDescription,
    HlmAlertTitle,
    HlmButton,
    ...HlmCardImports,
    HlmSpinner,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './system-health.html',
})
export class SystemHealthSettings {
  readonly docs = DOCS;
  readonly bytes = formatBytes;
  readonly count = formatCount;

  private readonly resource = httpResource<SystemHealth>(() => `${API_BASE}/system-health`);
  readonly health = valueOr<SystemHealth | null>(this.resource, null);
  readonly loading = this.resource.isLoading;
  readonly failed = computed(() => this.resource.error() !== undefined);

  readonly windowLabel = computed(() => {
    const window = this.health()?.window;
    if (!window) return '';
    const span =
      window.minutes < 1
        ? 'less than a minute'
        : window.minutes === 1
          ? '1 minute'
          : `${window.minutes} minutes`;
    return window.since_start
      ? `Counts cover the time since Outpost last started, ${span} ago. They restart from zero with Outpost.`
      : `Counts cover the last ${span}.`;
  });

  readonly maxWeekBytes = computed(() =>
    Math.max(1, ...(this.health()?.storage.weeks ?? []).map((week) => week.bytes)),
  );

  constructor() {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') this.refresh();
    };
    const timer = setInterval(refreshIfVisible, REFRESH_EVERY_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    });
  }

  refresh(): void {
    this.resource.reload();
  }

  workers(ingest: IngestHealth): string {
    const running = `${ingest.alive_workers} of ${ingest.worker_count} running`;
    return ingest.stalled_seconds === null
      ? running
      : `Stalled for ${ingest.stalled_seconds} s, ${running}`;
  }

  queueWait(ingest: IngestHealth): string {
    const waits = Object.entries(ingest.queue_wait_p95_millis).map(
      ([signal, millis]) => `${signal} ${formatCount(millis ?? 0)} ms`,
    );
    return waits.length === 0 ? 'No telemetry in the last 2 minutes' : waits.join(', ');
  }

  outcome(run: RetentionRun): string {
    if (run.failed) return 'Failed, see the server log';
    if (run.deferred_projects > 0 || run.timed_out_steps > 0) {
      return `Unfinished: ${plural(run.deferred_projects, 'project')} deferred, ${plural(run.timed_out_steps, 'step')} timed out`;
    }
    return 'Succeeded';
  }
}
