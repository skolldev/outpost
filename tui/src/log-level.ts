export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'everything'] as const;

export type LowestLevel = (typeof LOG_LEVELS)[number];

export function levelsFrom(lowest: LowestLevel): readonly string[] {
  return lowest === 'everything' ? [] : LOG_LEVELS.slice(0, LOG_LEVELS.indexOf(lowest) + 1);
}

export function shiftedLevel(lowest: LowestLevel, by: number): LowestLevel {
  return LOG_LEVELS[LOG_LEVELS.indexOf(lowest) + by] ?? lowest;
}
