import { fireEvent, render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { LogTimeline, LogTimelineBucket } from '../core/models';
import { LEVEL_COLOR } from './level-badge';
import { TimeWindow } from '../core/time-window';
import { LogTimelineChart } from './log-timeline';

const FROM = '2026-07-01T00:00:00.000Z';

const SPAN = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function at(minute: number): string {
  return new Date(Date.parse(FROM) + minute * 60_000).toISOString();
}

function span(fromMinute: number, toMinute: number): string {
  return `${SPAN.format(Date.parse(at(fromMinute)))} – ${SPAN.format(Date.parse(at(toMinute)))}`;
}

function timeline(overrides: Partial<LogTimeline> = {}): LogTimeline {
  return {
    from: FROM,
    to: at(60),
    bucket_seconds: 60,
    buckets: [
      { start: at(10), counts: { info: 5, error: 2 } },
      { start: at(11), counts: { trace: 1, debug: 3 } },
    ],
    ...overrides,
  };
}

async function renderChart(data: LogTimeline = timeline(), window: TimeWindow | null = null) {
  const windowChange = vi.fn<(value: TimeWindow | null) => void>();
  const view = await render(LogTimelineChart, {
    inputs: { data, window },
    on: { windowChange },
  });
  return { ...view, windowChange };
}

function tickTexts(container: Element): string[] {
  return [...container.querySelectorAll('[data-tick]')].map((tick) => tick.textContent!.trim());
}

function emptyRuns(container: Element): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-empty-run]')];
}

function selectedBuckets(container: Element): number[] {
  return [...container.querySelectorAll('g[data-bucket]')]
    .filter((bar) => bar.getAttribute('opacity') === '1')
    .map((bar) => Number(bar.getAttribute('data-bucket')));
}

async function focusSlider() {
  const user = userEvent.setup();
  await user.tab();
  const slider = screen.getByRole('slider', { name: 'Log volume by level' });
  expect(slider).toHaveFocus();
  return { user, slider };
}

describe('LogTimelineChart', () => {
  it('selects every bar from the start of a window with an open end', async () => {
    const { container } = await renderChart(timeline(), { from: at(57), to: null });

    expect(selectedBuckets(container)).toEqual([57, 58, 59]);
  });

  describe('time axis', () => {
    it('labels clock-aligned boundaries and ends at now', async () => {
      const { container } = await renderChart();

      expect(tickTexts(container)).toEqual([
        ...[0, 15, 30, 45].map((minute) => CLOCK.format(Date.parse(at(minute)))),
        'now',
      ]);
    });

    it('drops a boundary that would crowd the now label', async () => {
      const { container } = await renderChart(timeline({ to: at(48) }));

      expect(tickTexts(container)).toEqual([
        ...[0, 15, 30].map((minute) => CLOCK.format(Date.parse(at(minute)))),
        'now',
      ]);
    });

    it('places boundaries by time, the first at the left edge', async () => {
      const { container } = await renderChart();
      const ticks = container.querySelectorAll<HTMLElement>('[data-tick]');

      expect(ticks[0].style.left).toBe('0%');
      expect(ticks[1].style.left).toBe('25%');
    });

    it('dates boundaries without a time across a long window', async () => {
      const to = at(14 * 24 * 60);
      const { container } = await renderChart(timeline({ to, bucket_seconds: 3600, buckets: [] }));
      const days = new Set(
        Array.from({ length: 15 }, (_, day) => DATE.format(Date.parse(at(day * 24 * 60)))),
      );

      const labels = tickTexts(container).slice(0, -1);
      expect(labels.length).toBeGreaterThanOrEqual(3);
      expect(labels.length).toBeLessThanOrEqual(5);
      expect(labels.every((label) => days.has(label))).toBe(true);
    });

    it('dates and times boundaries when a short step spans several days', async () => {
      const { container } = await renderChart(
        timeline({ to: at(2 * 24 * 60), bucket_seconds: 900, buckets: [] }),
      );

      const quarterHours = new Set(
        Array.from({ length: 48 * 4 }, (_, quarter) => SPAN.format(Date.parse(at(quarter * 15)))),
      );

      const labels = tickTexts(container).slice(0, -1);
      expect(labels.length).toBeGreaterThanOrEqual(3);
      expect(labels.every((label) => quarterHours.has(label))).toBe(true);
    });

    it('reads times on a 24-hour clock, like the rows of the Logs list', async () => {
      const { container } = await renderChart(timeline({ to: at(12 * 60), buckets: [] }));

      const labels = tickTexts(container).slice(0, -1);
      expect(labels.length).toBeGreaterThanOrEqual(3);
      expect(labels.every((label) => /\b\d\d:\d\d$/.test(label))).toBe(true);
      expect(labels.join(' ')).not.toMatch(/AM|PM/i);
    });

    it('dates boundaries when the step is exactly a day', async () => {
      const { container } = await renderChart(
        timeline({ to: at(4 * 24 * 60), bucket_seconds: 3600, buckets: [] }),
      );
      const days = new Set(
        Array.from({ length: 5 }, (_, day) => DATE.format(Date.parse(at(day * 24 * 60)))),
      );

      const labels = tickTexts(container).slice(0, -1);
      expect(labels.length).toBeGreaterThanOrEqual(3);
      expect(labels.every((label) => days.has(label))).toBe(true);
    });

    it('labels every bucket when there are few enough', async () => {
      const { container } = await renderChart(timeline({ to: at(5), buckets: [] }));

      expect(tickTexts(container)).toEqual([
        ...[0, 1, 2, 3, 4].map((minute) => CLOCK.format(Date.parse(at(minute)))),
        'now',
      ]);
    });

    it('steps by whole weeks across a window longer than five weeks', async () => {
      const { container } = await renderChart(
        timeline({ to: at(50 * 24 * 60), bucket_seconds: 86_400, buckets: [] }),
      );

      const lefts = [...container.querySelectorAll<HTMLElement>('[data-tick]')]
        .slice(0, -1)
        .map((tick) => parseFloat(tick.style.left));
      expect(lefts.length).toBeGreaterThanOrEqual(3);
      lefts.slice(1).forEach((left, i) => expect(left - lefts[i]).toBeCloseTo(28, 1));
    });

    describe('in a narrow chart', () => {
      function chartWidth(width: number): void {
        vi.stubGlobal(
          'ResizeObserver',
          class {
            constructor(private readonly callback: ResizeObserverCallback) {}
            observe(): void {
              this.callback(
                [{ contentRect: { width } } as ResizeObserverEntry],
                this as unknown as ResizeObserver,
              );
            }
            disconnect(): void {
              return;
            }
          },
        );
      }

      afterEach(() => vi.unstubAllGlobals());

      async function ticksAt(width: number): Promise<string[]> {
        chartWidth(width);
        const { container, fixture } = await renderChart();
        await fixture.whenStable();
        return tickTexts(container);
      }

      it('drops a boundary whose label would run into the now label', async () => {
        expect(await ticksAt(300)).toEqual([
          ...[0, 15, 30].map((minute) => CLOCK.format(Date.parse(at(minute)))),
          'now',
        ]);
      });

      it('skips boundaries whose labels would overlap the one before', async () => {
        expect(await ticksAt(120)).toEqual([CLOCK.format(Date.parse(at(0))), 'now']);
      });

      it('keeps every boundary when the chart is wide enough', async () => {
        expect(await ticksAt(1200)).toEqual([
          ...[0, 15, 30, 45].map((minute) => CLOCK.format(Date.parse(at(minute)))),
          'now',
        ]);
      });
    });

    it('marks now inside the partial last bucket', async () => {
      const { container } = await renderChart(timeline({ to: at(59.5) }));

      const marker = container.querySelector<HTMLElement>('[data-now-marker]')!;
      expect(parseFloat(marker.style.left)).toBeCloseTo((59.5 / 60) * 100, 3);
    });
  });

  describe('slim strip', () => {
    it('draws the bars as a short strip and leaves out the No records label', async () => {
      const view = await render(LogTimelineChart, {
        inputs: { data: timeline(), slim: true },
      });

      const slider = screen.getByRole('slider', { name: 'Log volume by level' });
      expect(slider).toHaveClass('h-6');
      expect(slider).not.toHaveClass('h-16');
      expect(within(view.container as HTMLElement).queryByText('No records')).toBeNull();
      expect(tickTexts(view.container)).toContain('now');
    });

    it('draws the bars at full height by default', async () => {
      await renderChart();

      expect(screen.getByRole('slider', { name: 'Log volume by level' })).toHaveClass('h-16');
    });
  });

  describe('empty buckets', () => {
    it('draws each run of buckets with no records as a labelled baseline', async () => {
      const { container } = await renderChart();

      const runs = emptyRuns(container);
      expect(runs.map((run) => [parseFloat(run.style.left), parseFloat(run.style.width)])).toEqual([
        [0, expect.closeTo((10 / 60) * 100, 3)],
        [expect.closeTo((12 / 60) * 100, 3), expect.closeTo((48 / 60) * 100, 3)],
      ]);
      expect(runs.map((run) => within(run).queryByText('No records'))).toEqual([
        expect.anything(),
        expect.anything(),
      ]);
    });

    it('leaves a short run unlabelled', async () => {
      const { container } = await renderChart(
        timeline({
          to: at(30),
          buckets: Array.from({ length: 30 }, (_, minute) => minute)
            .filter((minute) => minute < 10 || minute > 12)
            .map<LogTimelineBucket>((minute) => ({ start: at(minute), counts: { info: 1 } })),
        }),
      );
      const short = emptyRuns(container);
      expect(short).toHaveLength(1);
      expect(parseFloat(short[0].style.width)).toBeCloseTo(10, 5);
      expect(within(short[0]).queryByText('No records')).toBeNull();
    });

    it('labels a run exactly as wide as the threshold', async () => {
      const { container } = await renderChart(
        timeline({
          to: at(50),
          buckets: Array.from({ length: 50 }, (_, minute) => minute)
            .filter((minute) => minute < 10 || minute > 15)
            .map<LogTimelineBucket>((minute) => ({ start: at(minute), counts: { info: 1 } })),
        }),
      );

      const runs = emptyRuns(container);
      expect(runs).toHaveLength(1);
      expect(within(runs[0]).getByText('No records')).toBeInTheDocument();
    });

    it('splits a run at the edges of the selection and dims the unselected part', async () => {
      const { container } = await renderChart(timeline(), { from: at(5), to: at(15) });

      const runs = emptyRuns(container);
      expect(
        runs.map((run) => [parseFloat(run.style.left), run.classList.contains('opacity-25')]),
      ).toEqual([
        [0, true],
        [expect.closeTo((5 / 60) * 100, 3), false],
        [expect.closeTo((12 / 60) * 100, 3), false],
        [expect.closeTo((15 / 60) * 100, 3), true],
      ]);
    });

    it('draws no bars for buckets with no records', async () => {
      const { container } = await renderChart();

      const empty = container.querySelector('g[data-bucket="0"]')!;
      expect(empty.querySelectorAll('rect')).toHaveLength(1);
      expect(empty.querySelector('title')!.textContent).toBe(`${span(0, 1)} — no records`);
    });
  });

  it('stacks a bar from its level segments', async () => {
    const { container } = await renderChart();

    const segments = [...container.querySelectorAll('g[data-bucket="10"] rect')].slice(1);
    expect(segments.map((rect) => rect.getAttribute('fill'))).toEqual([
      LEVEL_COLOR.error,
      LEVEL_COLOR.info,
    ]);
  });

  it('stacks debug above trace in fills of their own', async () => {
    const { container } = await renderChart();

    const segments = [...container.querySelectorAll('g[data-bucket="11"] rect')].slice(1);
    expect(segments.map((rect) => rect.getAttribute('fill'))).toEqual([
      LEVEL_COLOR.debug,
      LEVEL_COLOR.trace,
    ]);
    expect(LEVEL_COLOR.debug).not.toBe(LEVEL_COLOR.trace);
  });

  it('keeps a bucket with a few records visible beside a much larger one', async () => {
    const { container } = await renderChart(
      timeline({
        buckets: [
          { start: at(10), counts: { info: 10_000 } },
          { start: at(11), counts: { error: 1 } },
        ],
      }),
    );

    const [, segment] = container.querySelectorAll('g[data-bucket="11"] rect');
    expect(segment.getAttribute('height')).toBe('4');
    const [, tallest] = container.querySelectorAll('g[data-bucket="10"] rect');
    expect(tallest.getAttribute('height')).toBe('100');
  });

  describe('text alternative', () => {
    it.each([
      [{ fatal: 2, error: 1 }, '3', '2 fatal, 1 error', LEVEL_COLOR.fatal, LEVEL_COLOR.error],
      [{ info: 1, verbose: 2 }, '3', '1 info, 2 verbose', LEVEL_COLOR.info, LEVEL_COLOR.muted],
      [
        { error: 1, information: 2 },
        '3',
        '1 error, 2 information',
        LEVEL_COLOR.error,
        LEVEL_COLOR.info,
      ],
    ])(
      'counts and stacks %o worst first, unknown levels last',
      async (counts, total, levels, top, bottom) => {
        const { container } = await renderChart(timeline({ buckets: [{ start: at(3), counts }] }));

        const row = within(screen.getByRole('table')).getByRole('rowheader', {
          name: span(3, 4),
        }).parentElement!;
        expect(
          within(row)
            .getAllByRole('cell')
            .map((cell) => cell.textContent!.trim()),
        ).toEqual([total, levels]);
        const fills = [...container.querySelectorAll('g[data-bucket="3"] rect')]
          .slice(1)
          .map((rect) => rect.getAttribute('fill'));
        expect(fills).toEqual([top, bottom]);
      },
    );

    it('hides the drawing and summarises the window in a table caption', async () => {
      const { container } = await renderChart(
        timeline({ buckets: [{ start: at(3), counts: { info: 1200, error: 34 } }] }),
      );

      expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      const table = screen.getByRole('table');
      expect(table).toHaveAccessibleName(
        `Log records per minute from ${SPAN.format(Date.parse(FROM))} to now: ` +
          `${(1234).toLocaleString()} records; 59 of 60 buckets have no records.`,
      );
    });

    it('counts one record in the singular', async () => {
      await renderChart(timeline({ buckets: [{ start: at(3), counts: { info: 1 } }] }));

      expect(screen.getByRole('table')).toHaveAccessibleName(
        expect.stringContaining('to now: 1 record;'),
      );
    });

    it('lists buckets by received level, merging runs with no records', async () => {
      await renderChart();

      const rows = within(screen.getByRole('table'))
        .getAllByRole('row')
        .slice(1)
        .map((row) => [
          within(row).getByRole('rowheader').textContent!.trim(),
          ...within(row)
            .getAllByRole('cell')
            .map((cell) => cell.textContent!.trim()),
        ]);
      expect(rows).toEqual([
        [span(0, 10), '0', 'no records'],
        [span(10, 11), '7', '2 error, 5 info'],
        [span(11, 12), '4', '3 debug, 1 trace'],
        [span(12, 60), '0', 'no records'],
      ]);
    });

    it('names received levels on each bar, worst first', async () => {
      const { container } = await renderChart(
        timeline({ buckets: [{ start: at(10), counts: { warning: 1, fatal: 2, trace: 4 } }] }),
      );

      expect(container.querySelector('g[data-bucket="10"] title')!.textContent).toBe(
        `${span(10, 11)} — 2 fatal, 1 warning, 4 trace`,
      );
    });

    it('describes the keyboard controls', async () => {
      await renderChart();

      expect(screen.getByRole('slider')).toHaveAccessibleDescription(
        'Left and right arrows move between buckets. Shift with an arrow extends the selection. ' +
          'Enter shows the logs in the selection. Escape clears it.',
      );
    });
  });

  describe('keyboard selection', () => {
    it('starts on the latest bucket', async () => {
      await renderChart();
      const { slider } = await focusSlider();

      expect(slider).toHaveAttribute('aria-valuemin', '0');
      expect(slider).toHaveAttribute('aria-valuemax', '59');
      expect(slider).toHaveAttribute('aria-valuenow', '59');
      expect(slider).toHaveAttribute('aria-valuetext', `${span(59, 60)} — no records`);
    });

    it('moves with the arrows and applies one bucket on Enter', async () => {
      const { windowChange, container } = await renderChart();
      const { user, slider } = await focusSlider();

      await user.keyboard('{Home}{ArrowRight}');

      expect(slider).toHaveAttribute('aria-valuenow', '1');
      expect(slider).toHaveAttribute('aria-valuetext', `${span(1, 2)} — no records`);
      expect(selectedBuckets(container)).toEqual([1]);
      const cursor = container.querySelector<HTMLElement>('[data-cursor]')!;
      expect(parseFloat(cursor.style.left)).toBeCloseTo(100 / 60, 5);
      expect(parseFloat(cursor.style.width)).toBeCloseTo(100 / 60, 5);
      await user.keyboard('{Enter}');
      expect(windowChange).toHaveBeenCalledExactlyOnceWith({ from: at(1), to: at(2) });
      expect(selectedBuckets(container)).toHaveLength(60);
    });

    it('stops at either end', async () => {
      await renderChart();
      const { user, slider } = await focusSlider();

      await user.keyboard('{ArrowRight}');
      expect(slider).toHaveAttribute('aria-valuenow', '59');
      await user.keyboard('{Home}{ArrowLeft}');
      expect(slider).toHaveAttribute('aria-valuenow', '0');
      await user.keyboard('{End}');
      expect(slider).toHaveAttribute('aria-valuenow', '59');
    });

    it('extends with Shift and applies the range', async () => {
      const { windowChange, container } = await renderChart();
      const { user, slider } = await focusSlider();

      await user.keyboard('{Home}' + '{ArrowRight}'.repeat(10));
      await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}');

      expect(selectedBuckets(container)).toEqual([10, 11, 12]);
      expect(slider).toHaveAttribute(
        'aria-valuetext',
        `${span(10, 13)} selected, 11 records. Press Enter to show these logs.`,
      );
      await user.keyboard('{Enter}');
      expect(windowChange).toHaveBeenCalledExactlyOnceWith({ from: at(10), to: at(13) });
    });

    it('extends backwards past its anchor', async () => {
      const { container } = await renderChart();
      const { user } = await focusSlider();

      await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');

      expect(selectedBuckets(container)).toEqual([57, 58, 59]);
    });

    it('starts from the applied window and extends it', async () => {
      const { windowChange, container } = await renderChart(timeline(), {
        from: at(10),
        to: at(12),
      });
      const { user, slider } = await focusSlider();

      expect(slider).toHaveAttribute('aria-valuenow', '11');
      await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
      expect(selectedBuckets(container)).toEqual([10, 11, 12]);
      await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
      expect(selectedBuckets(container)).toEqual([10]);
      await user.keyboard('{Enter}');
      expect(windowChange).toHaveBeenCalledExactlyOnceWith({ from: at(10), to: at(11) });
    });

    it('applies the latest bucket on Enter before any move', async () => {
      const { windowChange } = await renderChart();
      const { user } = await focusSlider();

      await user.keyboard('{Enter}');

      expect(windowChange).toHaveBeenCalledExactlyOnceWith({ from: at(59), to: at(60) });
    });

    it('keeps the cursor on the chart when the applied window lies before it', async () => {
      const { windowChange } = await renderChart(timeline(), { from: at(-120), to: at(-60) });
      const { user, slider } = await focusSlider();

      expect(slider).toHaveAttribute('aria-valuenow', '0');
      expect(slider).toHaveAttribute('aria-valuetext', `${span(0, 1)} — no records`);
      await user.keyboard('{Shift>}{ArrowRight}{/Shift}{Enter}');
      expect(windowChange).toHaveBeenCalledExactlyOnceWith({ from: at(0), to: at(2) });
    });

    it('keeps the applied window when Enter has nothing new to apply', async () => {
      const { windowChange } = await renderChart(timeline(), { from: at(10), to: at(12) });
      const { user } = await focusSlider();

      await user.keyboard('{Enter}');

      expect(windowChange).not.toHaveBeenCalled();
    });

    it('clears the applied window on Escape', async () => {
      const { windowChange } = await renderChart(timeline(), { from: at(10), to: at(12) });
      const { user } = await focusSlider();

      await user.keyboard('{ArrowLeft}{Escape}');

      expect(windowChange).toHaveBeenCalledExactlyOnceWith(null);
    });

    it('cancels an unapplied selection on Escape without emitting', async () => {
      const { windowChange, container } = await renderChart();
      const { user, slider } = await focusSlider();

      await user.keyboard('{ArrowLeft}');
      expect(selectedBuckets(container)).toEqual([58]);
      await user.keyboard('{Escape}');

      expect(selectedBuckets(container)).toHaveLength(60);
      expect(slider).toHaveAttribute('aria-valuenow', '59');
      expect(windowChange).not.toHaveBeenCalled();
      await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
      expect(selectedBuckets(container)).toEqual([58, 59]);
    });

    it('lets Escape through when there is nothing to clear', async () => {
      await renderChart();
      const { slider } = await focusSlider();

      expect(fireEvent.keyDown(slider, { key: 'Escape' })).toBe(true);
      expect(fireEvent.keyDown(slider, { key: 'ArrowLeft' })).toBe(false);
      expect(fireEvent.keyDown(slider, { key: 'Escape' })).toBe(false);
      expect(fireEvent.keyDown(slider, { key: 'a' })).toBe(true);
    });

    it('ignores arrows held with a modifier', async () => {
      await renderChart();
      const { slider } = await focusSlider();

      for (const modifier of ['metaKey', 'ctrlKey', 'altKey']) {
        expect(fireEvent.keyDown(slider, { key: 'ArrowLeft', [modifier]: true })).toBe(true);
      }
      expect(slider).toHaveAttribute('aria-valuenow', '59');
    });

    it('drops an unapplied selection when focus leaves', async () => {
      const { container } = await renderChart();
      const { user } = await focusSlider();

      await user.keyboard('{ArrowLeft}');
      await user.tab();

      expect(selectedBuckets(container)).toHaveLength(60);
    });

    it('reports the drag the same way', async () => {
      const { windowChange, container } = await renderChart();
      const svg = container.querySelector('svg')!;
      svg.getBoundingClientRect = () => ({ left: 0, width: 600 }) as DOMRect;

      fireEvent.pointerDown(svg, { clientX: 100 });
      fireEvent.pointerMove(svg, { clientX: 125 });
      expect(selectedBuckets(container)).toEqual([10, 11, 12]);
      fireEvent.pointerUp(svg);

      expect(windowChange).toHaveBeenCalledExactlyOnceWith({ from: at(10), to: at(13) });
    });
  });

  it('draws nothing until data arrives', async () => {
    const { container } = await render(LogTimelineChart);

    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
  });
});
