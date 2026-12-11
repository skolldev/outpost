import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { hlm } from '@spartan-ng/helm/utils';
import { cva } from 'class-variance-authority';

export type Level = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'muted';

const LEVEL_ALIASES: Record<string, Level> = {
  fatal: 'fatal',
  critical: 'fatal',
  error: 'error',
  err: 'error',
  warn: 'warn',
  warning: 'warn',
  info: 'info',
  information: 'info',
  debug: 'debug',
  trace: 'trace',
};

const SPELLING_VARIANTS: Record<string, Level> = {
  warning: 'warn',
  err: 'error',
  information: 'info',
};

export const LEVEL_COLOR: Readonly<Record<Level, string>> = {
  fatal: 'var(--level-fatal)',
  error: 'var(--level-error)',
  warn: 'var(--level-warn)',
  info: 'var(--level-info)',
  debug: 'var(--level-muted)',
  trace: 'var(--level-trace)',
  muted: 'var(--level-muted)',
};

const SEVERITY_ORDER: readonly Level[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'muted',
];

export function mostSevere(levels: readonly Level[]): Level {
  return levels.reduce((worst, level) =>
    SEVERITY_ORDER.indexOf(level) < SEVERITY_ORDER.indexOf(worst) ? level : worst,
  );
}

export function resolveLevel(level: string | null | undefined): Level {
  const key = level?.toLowerCase() ?? '';
  return Object.hasOwn(LEVEL_ALIASES, key) ? LEVEL_ALIASES[key] : 'muted';
}

const levelBadge = cva('font-sans font-semibold uppercase', {
  variants: {
    level: {
      fatal: 'bg-[var(--level-fatal-bg)] text-[var(--level-fatal)] border-[var(--level-fatal-bg)]',
      error:
        'bg-[var(--level-error-bg)] text-[var(--level-error)] border-[color-mix(in_oklch,var(--level-error)_30%,transparent)]',
      warn: 'bg-[var(--level-warn-bg)] text-[var(--level-warn)] border-[color-mix(in_oklch,var(--level-warn)_30%,transparent)]',
      info: 'bg-[var(--level-info-bg)] text-[var(--level-info)] border-[color-mix(in_oklch,var(--level-info)_30%,transparent)]',
      debug: 'bg-[var(--level-muted-bg)] text-[var(--level-muted)] border-border',
      trace: 'bg-transparent text-[var(--level-muted)] border-[var(--level-trace)]',
      muted: 'bg-[var(--level-muted-bg)] text-[var(--level-muted)] border-border',
    },
  },
  defaultVariants: { level: 'muted' },
});

@Component({
  selector: 'app-level-badge',
  imports: [HlmBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <span hlmBadge variant="outline" [class]="classes()">{{ label() }}</span> `,
})
export class LevelBadge {
  readonly level = input<string | null | undefined>();

  private readonly resolved = computed<Level>(() => resolveLevel(this.level()));

  readonly label = computed(() => {
    const level = this.level();
    const key = level?.toLowerCase() ?? '';
    return Object.hasOwn(SPELLING_VARIANTS, key) ? SPELLING_VARIANTS[key] : level;
  });

  readonly classes = computed(() => hlm(levelBadge({ level: this.resolved() })));
}
