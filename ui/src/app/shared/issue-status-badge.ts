import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { HlmBadge } from '@spartan-ng/helm/badge';

import { IssueStatus } from '../core/models';

@Component({
  selector: 'app-issue-status-badge',
  imports: [HlmBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @switch (status()) {
      @case ('resolved') {
        <span
          hlmBadge
          variant="outline"
          class="border-[color-mix(in_oklch,var(--level-success)_30%,transparent)] bg-[var(--level-success-bg)] text-[var(--level-success)]"
          >resolved</span
        >
      }
      @case ('muted') {
        <span hlmBadge variant="outline" class="text-muted-foreground">{{
          dropsNewEvents() ? 'muted, dropping' : 'muted'
        }}</span>
      }
    }
  `,
})
export class IssueStatusBadge {
  readonly status = input.required<IssueStatus>();
  readonly dropsNewEvents = input(false);
}
