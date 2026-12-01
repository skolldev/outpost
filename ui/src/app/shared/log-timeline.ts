import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

import { LogTimeline as TimelineData } from '../core/models';
import { bucketCount, bucketIndex } from './bucket-grid';
import { Level, resolveLevel } from './level-badge';

export interface TimelineWindow {
  from: string;
  to: string;
}

const STACK_ORDER: Level[] = ['fatal', 'error', 'warn', 'info', 'muted'];

const LEVEL_FILL: Record<Level, string> = {
  fatal: 'var(--level-fatal)',
  error: 'var(--level-error)',
  warn: 'var(--level-warn)',
  info: 'var(--level-info)',
  muted: 'var(--level-muted)',
};

const HEIGHT = 100;

const GAP = 0.18;

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

interface Segment {
  level: Level;
  fill: string;
  y: number;
  h: number;
}

interface Bar {
  index: number;
  start: number;
  total: number;
  segments: Segment[];
  label: string;
  selected: boolean;
}

@Component({
  selector: 'app-log-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './log-timeline.html',
  host: { class: 'block h-16' },
})
export class LogTimelineChart {
  readonly data = input<TimelineData | undefined>();
  readonly window = input<TimelineWindow | null>(null);
  readonly windowChange = output<TimelineWindow | null>();

  readonly height = HEIGHT;
  readonly barWidth = 1 - GAP;

  private readonly dragFrom = signal<number | null>(null);
  private readonly dragTo = signal<number | null>(null);

  readonly bucketCount = computed(() => {
    const data = this.data();
    if (!data) return 0;
    return bucketCount(data.from, data.to, data.bucket_seconds);
  });

  private readonly dragRange = computed<[number, number] | null>(() => {
    const from = this.dragFrom();
    const to = this.dragTo();
    if (from === null || to === null) return null;
    return [Math.min(from, to), Math.max(from, to)];
  });

  private readonly selectedRange = computed<[number, number] | null>(() => {
    const dragged = this.dragRange();
    if (dragged) return dragged;
    const data = this.data();
    const selection = this.window();
    if (!data || !selection) return null;
    const bucketMs = data.bucket_seconds * 1000;
    const origin = Date.parse(data.from);
    const first = Math.floor((Date.parse(selection.from) - origin) / bucketMs);
    const last = Math.ceil((Date.parse(selection.to) - origin) / bucketMs) - 1;
    return [first, Math.max(first, last)];
  });

  readonly bars = computed<Bar[]>(() => {
    const data = this.data();
    if (!data) return [];

    const bucketMs = data.bucket_seconds * 1000;
    const origin = Date.parse(data.from);
    const counts = new Map<number, Record<string, number>>();
    for (const bucket of data.buckets) {
      counts.set(bucketIndex(bucket.start, origin, bucketMs), bucket.counts);
    }

    const totals = [...counts.values()].map((c) => Object.values(c).reduce((a, b) => a + b, 0));
    const max = Math.max(1, ...totals);
    const selection = this.selectedRange();

    return Array.from({ length: this.bucketCount() }, (_, index) => {
      const start = origin + index * bucketMs;
      const byLevel = this.byCanonicalLevel(counts.get(index));
      const total = STACK_ORDER.reduce((sum, level) => sum + (byLevel[level] ?? 0), 0);

      const heights = STACK_ORDER.map((level) => {
        const value = byLevel[level] ?? 0;
        return value ? Math.max(1, Math.round((value / max) * HEIGHT)) : 0;
      });
      let y = Math.max(0, HEIGHT - heights.reduce((a, b) => a + b, 0));
      const segments: Segment[] = [];
      STACK_ORDER.forEach((level, i) => {
        if (!heights[i]) return;
        segments.push({ level, fill: LEVEL_FILL[level], y, h: heights[i] });
        y += heights[i];
      });

      return {
        index,
        start,
        total,
        segments,
        label: this.label(start, start + bucketMs, byLevel, total),
        selected: !selection || (index >= selection[0] && index <= selection[1]),
      };
    });
  });

  onPointerDown(event: PointerEvent): void {
    const index = this.indexAt(event);
    if (index === null) return;
    (event.target as Element).setPointerCapture?.(event.pointerId);
    this.dragFrom.set(index);
    this.dragTo.set(index);
  }

  onPointerMove(event: PointerEvent): void {
    if (this.dragFrom() === null) return;
    const index = this.indexAt(event);
    if (index !== null) this.dragTo.set(index);
  }

  onPointerUp(): void {
    const range = this.dragRange();
    this.dragFrom.set(null);
    this.dragTo.set(null);
    const data = this.data();
    if (!range || !data) return;

    const bucketMs = data.bucket_seconds * 1000;
    const origin = Date.parse(data.from);
    this.windowChange.emit({
      from: new Date(origin + range[0] * bucketMs).toISOString(),
      to: new Date(origin + (range[1] + 1) * bucketMs).toISOString(),
    });
  }

  private indexAt(event: PointerEvent): number | null {
    const svg = event.currentTarget as SVGElement | null;
    const count = this.bucketCount();
    if (!svg || !count) return null;
    const box = svg.getBoundingClientRect();
    if (!box.width) return null;
    const ratio = (event.clientX - box.left) / box.width;
    return Math.min(count - 1, Math.max(0, Math.floor(ratio * count)));
  }

  private byCanonicalLevel(
    counts: Record<string, number> | undefined,
  ): Partial<Record<Level, number>> {
    const byLevel: Partial<Record<Level, number>> = {};
    for (const [level, value] of Object.entries(counts ?? {})) {
      const canonical = resolveLevel(level);
      byLevel[canonical] = (byLevel[canonical] ?? 0) + value;
    }
    return byLevel;
  }

  private label(
    start: number,
    end: number,
    byLevel: Partial<Record<Level, number>>,
    total: number,
  ): string {
    const span = `${TIME_FORMAT.format(start)} – ${TIME_FORMAT.format(end)}`;
    if (!total) return `${span} — no records`;
    const breakdown = STACK_ORDER.filter((level) => byLevel[level])
      .map((level) => `${byLevel[level]} ${level}`)
      .join(', ');
    return `${span} — ${breakdown}`;
  }
}
