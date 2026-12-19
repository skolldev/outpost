import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';

import { LogTimeline as TimelineData } from '../core/models';
import { TimeWindow } from '../core/time-window';
import { bucketCount, bucketIndex } from './bucket-grid';
import { bucketName } from './frequency-strip';
import { ShortcutGroup } from './keyboard';
import { LEVEL_COLOR, Level, resolveLevel } from './level-badge';

const STACK_ORDER: Level[] = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'muted'];

const HEIGHT = 100;

const GAP = 0.18;

const MINUTE_MS = 60_000;

const DAY_MS = 86_400_000;

const WEEK_MS = 7 * DAY_MS;

const TICK_STEPS_MS = [1, 5, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 10080].map(
  (minutes) => minutes * MINUTE_MS,
);

const MAX_TICKS = 5;

const MIN_SEGMENT_UNITS = 4;

const NOW_CLEARANCE_PERCENT = 10;

const LABELLED_RUN_PERCENT = 12;

const TICK_CHAR_PX = 7;

const TICK_PADDING_PX = 12;

const NOW_LABEL_PX = 32;

export function tickLabelPx(text: string): number {
  return text.length * TICK_CHAR_PX + TICK_PADDING_PX;
}

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const CLOCK_FORMAT = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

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
  received: string;
  label: string;
  selected: boolean;
}

export interface Tick {
  left: number;
  text: string;
}

export interface EmptyRun {
  left: number;
  width: number;
  selected: boolean;
  labelled: boolean;
}

export interface TableRow {
  start: number;
  span: string;
  total: string;
  levels: string;
}

let nextId = 0;

@Component({
  selector: 'app-log-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './log-timeline.html',
  host: { class: 'block' },
})
export class LogTimelineChart {
  readonly data = input<TimelineData | undefined>();
  readonly window = input<TimeWindow | null>(null);
  readonly slim = input(false, { transform: booleanAttribute });
  readonly windowChange = output<TimeWindow | null>();

  private readonly widthPx = signal<number | null>(null);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(([entry]) => this.widthPx.set(entry.contentRect.width));
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  readonly height = HEIGHT;
  readonly barWidth = 1 - GAP;
  readonly helpId = `log-timeline-help-${nextId++}`;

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

  private readonly appliedRange = computed<[number, number] | null>(() => {
    const data = this.data();
    const selection = this.window();
    if (!data || !selection) return null;
    const bucketMs = data.bucket_seconds * 1000;
    const origin = Date.parse(data.from);
    const first = Math.floor((Date.parse(selection.from) - origin) / bucketMs);
    const last = selection.to
      ? Math.ceil((Date.parse(selection.to) - origin) / bucketMs) - 1
      : this.bucketCount() - 1;
    return [first, Math.max(first, last)];
  });

  private readonly selectedRange = computed<[number, number] | null>(
    () => this.dragRange() ?? this.appliedRange(),
  );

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
      const received = counts.get(index);
      const byLevel = this.byCanonicalLevel(received);
      const total = STACK_ORDER.reduce((sum, level) => sum + (byLevel[level] ?? 0), 0);

      const heights = STACK_ORDER.map((level) => {
        const value = byLevel[level] ?? 0;
        return value ? Math.max(MIN_SEGMENT_UNITS, Math.round((value / max) * HEIGHT)) : 0;
      });
      let y = Math.max(0, HEIGHT - heights.reduce((a, b) => a + b, 0));
      const segments: Segment[] = [];
      STACK_ORDER.forEach((level, i) => {
        if (!heights[i]) return;
        segments.push({ level, fill: LEVEL_COLOR[level], y, h: heights[i] });
        y += heights[i];
      });

      const breakdown = describeReceived(received);
      return {
        index,
        start,
        total,
        segments,
        received: breakdown,
        label: `${span(start, start + bucketMs)} — ${total ? breakdown : 'no records'}`,
        selected: !selection || (index >= selection[0] && index <= selection[1]),
      };
    });
  });

  readonly emptyRuns = computed<EmptyRun[]>(() => {
    const count = this.bucketCount();
    const runs: EmptyRun[] = [];
    let first: Bar | null = null;
    const bars = this.bars();
    bars.forEach((bar, i) => {
      if (!bar.total && !first) first = bar;
      const next = bars[i + 1];
      const ends = !next || next.total > 0 || next.selected !== bar.selected;
      if (first && ends) {
        const width = ((i + 1 - first.index) / count) * 100;
        runs.push({
          left: (first.index / count) * 100,
          width,
          selected: bar.selected,
          labelled: width >= LABELLED_RUN_PERCENT,
        });
        first = null;
      }
    });
    return runs;
  });

  readonly nowLeft = computed(() => {
    const data = this.data();
    const count = this.bucketCount();
    if (!data || !count) return 100;
    const gridMs = count * data.bucket_seconds * 1000;
    return ((Date.parse(data.to) - Date.parse(data.from)) / gridMs) * 100;
  });

  readonly ticks = computed<Tick[]>(() => {
    const data = this.data();
    const count = this.bucketCount();
    if (!data || !count) return [];
    const origin = Date.parse(data.from);
    const end = Date.parse(data.to);
    const gridMs = count * data.bucket_seconds * 1000;
    const spanMs = end - origin;
    const stepMs = tickStep(spanMs, data.bucket_seconds * 1000);
    const format = stepMs >= DAY_MS ? DATE_FORMAT : spanMs > DAY_MS ? TIME_FORMAT : CLOCK_FORMAT;
    const nowLeft = this.nowLeft();
    const width = this.widthPx();
    const px = (percent: number): number => (width! * percent) / 100;

    const ticks: Tick[] = [];
    let freeFromPx = 0;
    for (let t = alignUp(origin, stepMs); t < end; t += stepMs) {
      const left = ((t - origin) / gridMs) * 100;
      if (nowLeft - left < NOW_CLEARANCE_PERCENT) break;
      const text = format.format(t);
      if (width) {
        if (px(nowLeft - left) < tickLabelPx(text) + NOW_LABEL_PX) break;
        if (px(left) < freeFromPx) continue;
        freeFromPx = px(left) + tickLabelPx(text);
      }
      ticks.push({ left, text });
    }
    return ticks;
  });

  readonly activeIndex = computed(() =>
    this.clamp(this.dragTo() ?? this.appliedRange()?.[1] ?? this.bucketCount() - 1),
  );

  readonly cursorLeft = computed(() => (this.activeIndex() / this.bucketCount()) * 100);

  readonly cursorWidth = computed(() => 100 / this.bucketCount());

  readonly valueText = computed(() => {
    const range = this.dragRange();
    const bars = this.bars();
    if (!range || range[0] === range[1]) return bars[this.activeIndex()].label;
    const data = this.data()!;
    const bucketMs = data.bucket_seconds * 1000;
    const picked = bars.slice(range[0], range[1] + 1);
    const total = picked.reduce((sum, bar) => sum + bar.total, 0);
    return (
      `${span(picked[0].start, picked.at(-1)!.start + bucketMs)} selected, ` +
      `${records(total)}. Press Enter to show these logs.`
    );
  });

  readonly rows = computed<TableRow[]>(() => {
    const data = this.data();
    if (!data) return [];
    const bucketMs = data.bucket_seconds * 1000;
    const rows: TableRow[] = [];
    const bars = this.bars();
    let i = 0;
    while (i < bars.length) {
      const bar = bars[i];
      let last = i;
      if (!bar.total) {
        while (last + 1 < bars.length && !bars[last + 1].total) last++;
      }
      rows.push({
        start: bar.start,
        span: span(bar.start, bars[last].start + bucketMs),
        total: bar.total.toLocaleString(),
        levels: bar.total ? bar.received : 'no records',
      });
      i = last + 1;
    }
    return rows;
  });

  readonly summary = computed(() => {
    const data = this.data();
    if (!data) return '';
    const bars = this.bars();
    const total = bars.reduce((sum, bar) => sum + bar.total, 0);
    const empty = bars.filter((bar) => !bar.total).length;
    return (
      `Log records per ${bucketName(data.bucket_seconds)} from ` +
      `${TIME_FORMAT.format(Date.parse(data.from))} to now: ${records(total)}; ` +
      `${empty} of ${bars.length} buckets have no records.`
    );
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
    this.commit(this.dragRange());
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const count = this.bucketCount();
    if (!count) return;
    const active = this.activeIndex();
    const targets: Partial<Record<string, number>> = {
      ArrowLeft: active - 1,
      ArrowRight: active + 1,
      Home: 0,
      End: count - 1,
    };
    const target = targets[event.key];

    if (target !== undefined) {
      this.move(this.clamp(target), event.shiftKey);
    } else if (event.key === 'Enter') {
      this.commit(this.dragRange() ?? (this.window() ? null : [active, active]));
    } else if (event.key === 'Escape' && (this.dragRange() || this.window())) {
      this.cancel();
      if (this.window()) this.windowChange.emit(null);
    } else {
      return;
    }
    event.preventDefault();
  }

  cancel(): void {
    this.dragFrom.set(null);
    this.dragTo.set(null);
  }

  private move(index: number, extend: boolean): void {
    if (!extend) {
      this.dragFrom.set(index);
    } else if (this.dragFrom() === null) {
      this.dragFrom.set(this.clamp(this.appliedRange()?.[0] ?? this.activeIndex()));
    }
    this.dragTo.set(index);
  }

  private clamp(index: number): number {
    return Math.min(this.bucketCount() - 1, Math.max(0, index));
  }

  private commit(range: [number, number] | null): void {
    this.cancel();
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
}

function span(start: number, end: number): string {
  return `${TIME_FORMAT.format(start)} – ${TIME_FORMAT.format(end)}`;
}

function records(total: number): string {
  return `${total.toLocaleString()} ${total === 1 ? 'record' : 'records'}`;
}

function describeReceived(counts: Record<string, number> | undefined): string {
  return Object.entries(counts ?? {})
    .sort(
      ([a], [b]) =>
        STACK_ORDER.indexOf(resolveLevel(a)) - STACK_ORDER.indexOf(resolveLevel(b)) ||
        a.localeCompare(b),
    )
    .map(([level, value]) => `${value.toLocaleString()} ${level}`)
    .join(', ');
}

function tickStep(spanMs: number, bucketMs: number): number {
  return (
    TICK_STEPS_MS.find((step) => step >= bucketMs && spanMs / step <= MAX_TICKS) ??
    Math.ceil(spanMs / MAX_TICKS / WEEK_MS) * WEEK_MS
  );
}

function alignUp(instant: number, stepMs: number): number {
  const offset = new Date(instant).getTimezoneOffset() * MINUTE_MS;
  return Math.ceil((instant - offset) / stepMs) * stepMs + offset;
}

export const TIMELINE_SHORTCUTS: ShortcutGroup = {
  title: 'Volume chart',
  shortcuts: [
    { keys: ['←', '→'], action: 'Move between time buckets' },
    { keys: ['⇧ ←', '⇧ →'], action: 'Extend the selection' },
    { keys: ['Home', 'End'], action: 'First or last bucket' },
    { keys: ['Enter'], action: 'Show the logs in the selection' },
    { keys: ['Esc'], action: 'Clear the selection' },
  ],
};
