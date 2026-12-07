import { render, screen } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { LevelBadge, resolveLevel } from './level-badge';

describe('resolveLevel', () => {
  it('maps aliases onto canonical levels', () => {
    expect(resolveLevel('WARNING')).toBe('warn');
    expect(resolveLevel('critical')).toBe('fatal');
  });

  it('keeps trace and debug apart from each other and from unknown levels', () => {
    expect(resolveLevel('TRACE')).toBe('trace');
    expect(resolveLevel('debug')).toBe('debug');
  });

  it('treats unknown, missing and prototype-named levels as muted', () => {
    expect(resolveLevel('verbose-ish')).toBe('muted');
    expect(resolveLevel(null)).toBe('muted');
    expect(resolveLevel('constructor')).toBe('muted');
    expect(resolveLevel('__proto__')).toBe('muted');
  });
});

describe('LevelBadge', () => {
  it.each([
    ['WARNING', 'warn'],
    ['err', 'error'],
    ['Information', 'info'],
    ['critical', 'critical'],
    ['debug', 'debug'],
    ['constructor', 'constructor'],
  ])('labels %s as %s', async (level, label) => {
    await render(LevelBadge, { inputs: { level } });

    expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
  });

  it('keeps its label in sans inside mono text', async () => {
    await render(LevelBadge, { inputs: { level: 'info' } });

    expect(screen.getByText('info')).toHaveClass('font-sans');
  });

  it.each([
    ['trace', 'bg-transparent'],
    ['debug', 'bg-[var(--level-muted-bg)]'],
  ])('tells a %s badge apart by its fill', async (level, fill) => {
    await render(LevelBadge, { inputs: { level } });

    expect(screen.getByText(level)).toHaveClass(fill);
  });

  it('renders an empty badge for a missing level', async () => {
    const { container } = await render(LevelBadge, { inputs: { level: null } });

    expect(container.textContent!.trim()).toBe('');
  });
});
