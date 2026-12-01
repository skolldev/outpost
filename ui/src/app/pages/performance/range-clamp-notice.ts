import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-range-clamp-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p
      role="status"
      class="mb-4 block rounded-lg border border-border bg-muted px-3 py-2 text-sm text-muted-foreground"
    >
      Showing the last 30 days. Performance statistics are capped at 30 days.
    </p>
  `,
})
export class RangeClampNotice {}
