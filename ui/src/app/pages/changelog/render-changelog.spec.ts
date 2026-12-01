import { renderChangelog } from './render-changelog';

describe('renderChangelog', () => {
  it('renders a heading per Outpost Version with its spelled-out date and drops the file title', () => {
    const html = renderChangelog(
      '# Changelog\n\n## 0.2.0 — 2026-10-14\n\n### Fixed\n\n- Uptime shows _why_ a check failed.\n',
    );

    expect(html).not.toContain('<h1');
    expect(html).toContain('<h2>0.2.0 — 14 October 2026</h2>');
    expect(html).toContain('<h3>Fixed</h3>');
    expect(html).toContain('<li>Uptime shows <em>why</em> a check failed.</li>');
  });

  it('keeps hand-written content such as intro text and links', () => {
    const html = renderChangelog(
      '# Changelog\n\nAll changes.\n\n## Unreleased\n\n- See [the guide](https://example.com).\n',
    );

    expect(html).toContain('<p>All changes.</p>');
    expect(html).toContain('<h2>Unreleased</h2>');
    expect(html).toContain('<a href="https://example.com">the guide</a>');
  });

  it('returns nothing when there are no releases yet', () => {
    expect(renderChangelog('# Changelog\n')).toBe('');
  });

  it('returns nothing for an HTML fallback page served in place of a missing file', () => {
    expect(renderChangelog('<!doctype html><html><body><app-root></app-root></body></html>')).toBe(
      '',
    );
  });
});
