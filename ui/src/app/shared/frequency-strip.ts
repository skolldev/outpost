import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';

import { EventFrequency } from '../core/models';

const MIN_VISIBLE_PERCENT = 12;

@Component({
  selector: 'app-frequency-strip',
  imports: [DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure class="min-w-0">
      <figcaption
        class="mb-1.5 flex items-baseline justify-between gap-3 text-xs text-muted-foreground"
      >
        <span
          ><span class="font-medium text-foreground tabular-nums">{{ total() | number }}</span>
          {{ total() === 1 ? 'event' : 'events' }} {{ period() }}</span
        >
        <span class="whitespace-nowrap tabular-nums"
          >peak {{ peak() | number }} per {{ bucketName() }}</span
        >
      </figcaption>
      <div role="img" [attr.aria-label]="summary()" class="flex h-8 items-end gap-px">
        @for (bar of bars(); track bar.start) {
          <span
            class="min-w-px flex-1 rounded-t-[1px]"
            [class]="bar.count > 0 ? 'bg-primary/80' : 'bg-border'"
            [style.height]="bar.height"
            [title]="(bar.start | date: barTimeFormat()) + ' · ' + (bar.count | number)"
          ></span>
        }
      </div>
      <div
        aria-hidden="true"
        class="mt-1 flex justify-between text-xs text-muted-foreground tabular-nums"
      >
        <span>{{ frequency().from | date: edgeFormat() }}</span>
        <span>now</span>
      </div>
    </figure>
  `,
})
export class FrequencyStrip {
  readonly frequency = input.required<EventFrequency>();
  readonly period = input.required<string>();

  readonly total = computed(() =>
    this.frequency().buckets.reduce((sum, bucket) => sum + bucket.count, 0),
  );

  readonly peak = computed(() => Math.max(0, ...this.frequency().buckets.map((b) => b.count)));

  readonly bucketName = computed(() => bucketName(this.frequency().bucket_seconds));

  readonly bars = computed(() => {
    const peak = this.peak();
    return this.frequency().buckets.map((bucket) => ({
      start: bucket.start,
      count: bucket.count,
      height:
        bucket.count > 0 ? `${Math.max(MIN_VISIBLE_PERCENT, (bucket.count / peak) * 100)}%` : '2px',
    }));
  });

  readonly barTimeFormat = computed(() =>
    this.frequency().bucket_seconds >= DAY_SECONDS ? 'MMM d' : 'MMM d, HH:mm',
  );

  readonly edgeFormat = computed(() => {
    const { from, to } = this.frequency();
    return Date.parse(to) - Date.parse(from) <= 2 * DAY_SECONDS * 1000 ? 'MMM d, HH:mm' : 'MMM d';
  });

  readonly summary = computed(() => {
    const buckets = this.frequency().buckets;
    const latest = buckets.at(-1)?.count ?? 0;
    const unit = this.bucketName();
    return (
      `${countLabel(this.total())} ${this.period()}. ` +
      `Peak ${countLabel(this.peak())} per ${unit}; ` +
      `${countLabel(latest)} in the latest ${unit}.`
    );
  });
}

const DAY_SECONDS = 86_400;

function countLabel(count: number): string {
  return count === 1 ? '1 event' : `${count.toLocaleString('en-US')} events`;
}

export function bucketName(seconds: number): string {
  if (seconds % (7 * DAY_SECONDS) === 0) return plural(seconds / (7 * DAY_SECONDS), 'week');
  if (seconds % DAY_SECONDS === 0) return plural(seconds / DAY_SECONDS, 'day');
  if (seconds % 3600 === 0) return plural(seconds / 3600, 'hour');
  return plural(Math.max(1, Math.round(seconds / 60)), 'minute');
}

function plural(count: number, unit: string): string {
  return count === 1 ? unit : `${count} ${unit}s`;
}
