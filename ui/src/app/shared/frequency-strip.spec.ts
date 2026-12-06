import { formatDate } from '@angular/common';
import { render, screen, within } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { EventFrequency } from '../core/models';
import { FrequencyStrip } from './frequency-strip';

const HOUR = 3600;
const DAY = 24 * HOUR;

function frequency(bucketSeconds: number, from: string, to: string): EventFrequency {
  return {
    from,
    to,
    bucket_seconds: bucketSeconds,
    buckets: [
      { start: '2026-06-30T12:00:00Z', count: 0 },
      { start: '2026-06-30T18:00:00Z', count: 5 },
    ],
  };
}

async function renderStrip(value: EventFrequency) {
  await render(FrequencyStrip, { inputs: { frequency: value, period: 'in the last 14 days' } });
  return screen.getByRole('img').closest('figure')!;
}

function bars(): HTMLElement[] {
  return [...screen.getByRole('img').children] as HTMLElement[];
}

describe('FrequencyStrip', () => {
  it.each([
    [60, 'minute'],
    [300, '5 minutes'],
    [HOUR, 'hour'],
    [6 * HOUR, '6 hours'],
    [DAY, 'day'],
    [2 * DAY, '2 days'],
    [7 * DAY, 'week'],
    [14 * DAY, '2 weeks'],
  ])('names a %i-second bucket “%s”', async (seconds, name) => {
    const figure = await renderStrip(
      frequency(seconds, '2026-06-17T00:00:00Z', '2026-07-01T00:00:00Z'),
    );

    expect(within(figure).getByText(`peak 5 per ${name}`)).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAccessibleName(
      `5 events in the last 14 days. Peak 5 events per ${name}; 5 events in the latest ${name}.`,
    );
  });

  it('times each bar to the minute when buckets are shorter than a day', async () => {
    await renderStrip(frequency(6 * HOUR, '2026-06-17T00:00:00Z', '2026-07-01T00:00:00Z'));

    expect(bars()[1]).toHaveAttribute(
      'title',
      `${formatDate('2026-06-30T18:00:00Z', 'MMM d, HH:mm', 'en-US')} · 5`,
    );
  });

  it('dates each bar without a time when buckets span a day or more', async () => {
    await renderStrip(frequency(DAY, '2026-06-17T00:00:00Z', '2026-07-01T00:00:00Z'));

    expect(bars()[1]).toHaveAttribute(
      'title',
      `${formatDate('2026-06-30T18:00:00Z', 'MMM d', 'en-US')} · 5`,
    );
  });

  it('starts a long window at its date', async () => {
    const figure = await renderStrip(
      frequency(6 * HOUR, '2026-06-17T00:00:00Z', '2026-07-01T00:00:00Z'),
    );

    expect(
      within(figure).getByText(formatDate('2026-06-17T00:00:00Z', 'MMM d', 'en-US')),
    ).toBeInTheDocument();
    expect(within(figure).getByText('now')).toBeInTheDocument();
  });

  it.each([
    ['a day', '2026-06-30T00:00:00Z'],
    ['exactly two days', '2026-06-29T00:00:00Z'],
  ])('starts a window of %s at its date and time', async (_, from) => {
    const figure = await renderStrip(frequency(15 * 60, from, '2026-07-01T00:00:00Z'));

    expect(within(figure).getByText(formatDate(from, 'MMM d, HH:mm', 'en-US'))).toBeInTheDocument();
  });

  it('starts a window just over two days at its date alone', async () => {
    const from = '2026-06-28T23:00:00Z';
    const figure = await renderStrip(frequency(HOUR, from, '2026-07-01T00:00:00Z'));

    expect(within(figure).getByText(formatDate(from, 'MMM d', 'en-US'))).toBeInTheDocument();
  });
});
