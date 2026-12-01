import { describe, expect, it } from 'vitest';

import { resolveLevel } from './level-badge';

describe('resolveLevel', () => {
  it('maps aliases onto canonical levels', () => {
    expect(resolveLevel('WARNING')).toBe('warn');
    expect(resolveLevel('critical')).toBe('fatal');
  });

  it('treats unknown, missing and prototype-named levels as muted', () => {
    expect(resolveLevel('verbose-ish')).toBe('muted');
    expect(resolveLevel(null)).toBe('muted');
    expect(resolveLevel('constructor')).toBe('muted');
    expect(resolveLevel('__proto__')).toBe('muted');
  });
});
