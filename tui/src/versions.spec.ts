import { describe, expect, it } from 'vitest';
import { problemWithNode, problemWithOutpost } from './versions.js';

const AT = 'https://outpost.test';

describe('problemWithOutpost', () => {
  it.each([
    ['the same version', '0.7.0', '0.7.0'],
    ['an older patch', '0.7.1', '0.7.4'],
    ['a newer minor version', '0.10.0', '0.9.0'],
    ['a newer major version', '1.0.0', '0.9.0'],
    ['a build between releases', '0.7.0+1a2b3c4', '0.7.0'],
    ['a version it cannot read', 'nightly', '0.7.0'],
  ])('accepts %s', (_, server, tui) => {
    expect(problemWithOutpost(AT, server, tui)).toBeUndefined();
  });

  it.each([
    ['an older minor version', '0.9.3', '0.10.0', '0.9'],
    ['an older major version', '0.12.0', '1.0.0', '0.12'],
    ['an older build between releases', '0.6.1+1a2b3c4', '0.7.0', '0.6'],
  ])('answers %s with the matching TUI', (_, server, tui, matching) => {
    expect(problemWithOutpost(AT, server, tui)).toContain(
      `npm install -g @skolldev/outpost@${matching}`,
    );
  });

  it('names the oldest usable version where no TUI was ever released for that Outpost', () => {
    expect(problemWithOutpost(AT, '0.4.0+1a2b3c4', '0.5.0')).toBe(
      'https://outpost.test runs Outpost 0.4.0+1a2b3c4, but the Outpost TUI needs Outpost 0.5.0 or newer.',
    );
  });
});

describe('problemWithNode', () => {
  it.each(['22.19.0', '22.20.1', '24.0.0'])('accepts Node %s', (version) => {
    expect(problemWithNode(version)).toBeUndefined();
  });

  it.each(['22.18.9', '20.19.0', '9.0.0'])(
    'refuses Node %s and names the one it needs',
    (version) => {
      expect(problemWithNode(version)).toBe(
        `The Outpost TUI needs Node 22.19 or newer. This is Node ${version}.`,
      );
    },
  );
});
