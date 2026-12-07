import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { HlmBadge } from '@spartan-ng/helm/badge';

export interface FilterChip {
  key: string;
  label?: string;
  op?: string;
  value: string;
  removeLabel?: string;
}

@Component({
  selector: 'app-filter-chips',
  imports: [HlmBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @for (chip of chips(); track chip.key) {
      <button
        hlmBadge
        type="button"
        variant="outline"
        class="cursor-pointer font-mono"
        [style.background-color]="'var(--level-info-bg)'"
        [style.color]="'var(--level-info)'"
        [style.border-color]="'color-mix(in oklch, var(--level-info) 40%, transparent)'"
        (click)="remove.emit(chip.key)"
        [attr.aria-label]="chip.removeLabel ?? 'Remove ' + chip.key + ' filter'"
        [title]="chip.removeLabel ?? 'Remove ' + chip.key + ' filter'"
      >
        @if (chip.label) {
          {{ chip.label }} {{ chip.op ?? '=' }}
        }
        {{ chip.value }} <span aria-hidden="true">✕</span>
      </button>
    }
  `,
})
export class FilterChips {
  readonly chips = input.required<readonly FilterChip[]>();
  readonly remove = output<string>();
}
