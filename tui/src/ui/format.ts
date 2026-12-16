const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

const PERHAPS_TWO_COLUMNS = /[\u1100-\u115f\u2300-\u27bf\u2e80-\u{10ffff}]/gu;
const COLUMNS_LOST_TO_WORD_WRAP = 10;

export function linesNeeded(text: string, columns: number): number {
  const width = text.replace(PERHAPS_TWO_COLUMNS, '  ').length;
  return Math.ceil(width / Math.max(1, columns - COLUMNS_LOST_TO_WORD_WRAP));
}

export function compactCount(count: number): string {
  return COMPACT.format(count);
}

export function ago(instant: string, now: number): string {
  const elapsed = now - Date.parse(instant);
  if (elapsed < MINUTE) {
    return 'just now';
  }
  if (elapsed < HOUR) {
    return `${Math.floor(elapsed / MINUTE)}m ago`;
  }
  return elapsed < DAY ? `${Math.floor(elapsed / HOUR)}h ago` : `${Math.floor(elapsed / DAY)}d ago`;
}

export function clock(instant: string, now: Date): string {
  const at = new Date(instant);
  return at.toDateString() === now.toDateString()
    ? at.toTimeString().slice(0, 8)
    : at.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export function firstVisible(selected: number, total: number, rows: number): number {
  return Math.max(0, Math.min(selected - Math.floor(rows / 2), total - rows));
}
