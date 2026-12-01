import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatDate } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HlmTooltip } from '@spartan-ng/helm/tooltip';

import { UptimeDay, UptimeMonitorOverview } from '../../core/models';

const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 90;

interface Stripe {
  date: string;
  color: string;
  label: string;
}

/**
 * One Uptime Monitor's 90 daily stripes (fixed UTC window, independent of the
 * global filters). Each stripe links to the Monitor's page narrowed to that
 * day; the day's summary is its tooltip and accessible name.
 */
@Component({
  selector: 'app-uptime-stripes',
  imports: [RouterLink, HlmTooltip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex gap-px">
      @for (stripe of stripes(); track stripe.date) {
        <a
          class="h-8 min-w-0 flex-1 rounded-[1px] outline-none transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
          [class.ring-2]="stripe.date === selectedDay()"
          [class.ring-foreground]="stripe.date === selectedDay()"
          [style.background-color]="stripe.color"
          [routerLink]="['/uptime', monitorId()]"
          [queryParams]="{ day: stripe.date }"
          queryParamsHandling="merge"
          [attr.aria-label]="stripe.label"
          [attr.aria-current]="stripe.date === selectedDay() ? 'date' : null"
          [hlmTooltip]="stripe.label"
        ></a>
      }
    </div>
    <div class="mt-1 flex justify-between text-[10px] text-muted-foreground">
      <span>90 days ago</span>
      <span>today</span>
    </div>
  `,
})
export class UptimeStripes {
  readonly monitorId = input.required<number>();
  readonly days = input.required<UptimeDay[]>();
  /** The UTC day the page is narrowed to, if any; its stripe is outlined. */
  readonly selectedDay = input<string | null>(null);

  readonly stripes = computed<Stripe[]>(() => {
    const byDate = new Map(this.days().map((day) => [day.date, day]));
    const now = new Date();
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const stripes: Stripe[] = [];
    for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
      const date = new Date(todayUtc - i * DAY_MS).toISOString().slice(0, 10);
      const day = byDate.get(date) ?? null;
      stripes.push({ date, color: stripeColor(day), label: stripeLabel(date, day) });
    }
    return stripes;
  });
}

export function uptimeStatusColor(status: UptimeMonitorOverview['status']): string {
  if (status === 'up') return 'var(--level-success)';
  if (status === 'down') return 'var(--level-error)';
  return 'var(--level-muted)';
}

export function uptimeStatusLabel(status: UptimeMonitorOverview['status']): string {
  return status === 'up' ? 'Up' : status === 'down' ? 'Down' : 'Unknown';
}

/** A Monitor's check interval as "30s" or "5m". */
export function intervalLabel(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${seconds / 60}m`;
}

/** A UTC calendar day (`YYYY-MM-DD`) as "Nov 30, 2026", without shifting it into local time. */
export function formatUtcDay(date: string): string {
  // A bare `YYYY-MM-DD` would be parsed as local midnight; pin it to UTC midnight first.
  return formatDate(`${date}T00:00:00Z`, 'mediumDate', 'en-US', 'UTC');
}

function stripeLabel(date: string, day: UptimeDay | null): string {
  const heading = formatUtcDay(date);
  if (day === null) return `${heading}: no checks`;
  const latency = day.avg_latency_ms === null ? '' : `, avg ${day.avg_latency_ms} ms`;
  return `${heading}: ${day.uptime_pct}% uptime, ${day.failures} failed / ${day.total} checks${latency}`;
}

// Green up to "three nines": one stray failure in a day of minute checks
// isn't downtime worth flagging. The tooltip still shows the failure count.
function stripeColor(day: UptimeDay | null): string {
  if (day === null) return 'var(--level-muted-bg)';
  if (day.failures === 0 || day.uptime_pct >= 99.9) return 'var(--level-success)';
  if (day.uptime_pct >= 98) return 'var(--level-warn)';
  return 'var(--level-error)';
}
