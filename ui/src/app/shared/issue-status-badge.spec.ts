import { render } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { IssueStatus } from '../core/models';
import { IssueStatusBadge } from './issue-status-badge';

describe('IssueStatusBadge', () => {
  it.each<[IssueStatus, string]>([
    ['resolved', 'resolved'],
    ['muted', 'muted'],
    ['unresolved', ''],
  ])('labels a %s issue as “%s”', async (status, label) => {
    const { container } = await render(IssueStatusBadge, { inputs: { status } });

    expect(container.textContent!.trim()).toBe(label);
  });

  it.each<[IssueStatus, string]>([
    ['resolved', 'text-[var(--level-success)]'],
    ['muted', 'text-muted-foreground'],
  ])('tints a %s issue’s badge with %s', async (status, tint) => {
    const { getByText } = await render(IssueStatusBadge, { inputs: { status } });

    expect(getByText(status)).toHaveClass(tint);
  });

  it('says when a muted issue drops its new events', async () => {
    const { container } = await render(IssueStatusBadge, {
      inputs: { status: 'muted', dropsNewEvents: true },
    });

    expect(container.textContent!.trim()).toBe('muted, dropping');
  });
});
