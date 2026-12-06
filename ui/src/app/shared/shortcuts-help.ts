import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmKbd } from '@spartan-ng/helm/kbd';

export interface Shortcut {
  readonly keys: readonly string[];
  readonly action: string;
}

export interface ShortcutGroup {
  readonly title: string;
  readonly shortcuts: readonly Shortcut[];
}

@Component({
  selector: 'app-shortcuts-help',
  imports: [HlmDialogImports, HlmKbd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (stateChanged)="onStateChange($event)">
      <hlm-dialog-content *hlmDialogPortal class="sm:max-w-sm">
        <hlm-dialog-header>
          <h2 hlmDialogTitle>Keyboard shortcuts</h2>
        </hlm-dialog-header>
        <div class="flex flex-col gap-5">
          @for (group of groups(); track group.title) {
            <section>
              <h3 class="mb-2 text-xs font-medium text-muted-foreground">{{ group.title }}</h3>
              <dl class="flex flex-col gap-2 text-sm">
                @for (shortcut of group.shortcuts; track shortcut.action) {
                  <div class="flex items-center justify-between gap-4">
                    <dt>{{ shortcut.action }}</dt>
                    <dd class="flex items-center gap-1">
                      @for (key of shortcut.keys; track key; let last = $last) {
                        <kbd hlmKbd>{{ key }}</kbd>
                        @if (!last) {
                          <span class="text-xs text-muted-foreground">or</span>
                        }
                      }
                    </dd>
                  </div>
                }
              </dl>
            </section>
          }
        </div>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class ShortcutsHelp {
  readonly groups = input.required<readonly ShortcutGroup[]>();
  readonly open = model(false);

  onStateChange(state: 'open' | 'closed'): void {
    if (state === 'closed') this.open.set(false);
  }
}
