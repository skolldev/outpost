import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { HlmBadge } from '@spartan-ng/helm/badge';

/**
 * One active page filter. `key` names the filter (the URL param, or a Logs attribute
 * key) and is what `remove` emits; `label`, `op` and `value` are only displayed.
 */
export interface FilterChip {
  key: string;
  label: string;
  /** Relation shown between label and value; equality unless a bound says otherwise. */
  op?: string;
  value: string;
}

/**
 * The active page filters as removable chips, one per filter. Lays its chips out
 * inline (`display: contents`), so they wrap with the page's other filter controls.
 */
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
        [attr.aria-label]="'Remove ' + chip.key + ' filter'"
        [title]="'Remove ' + chip.key + ' filter'"
      >
        {{ chip.label }} {{ chip.op ?? '=' }} {{ chip.value }} <span aria-hidden="true">✕</span>
      </button>
    }
  `,
})
export class FilterChips {
  readonly chips = input.required<readonly FilterChip[]>();
  readonly remove = output<string>();
}
