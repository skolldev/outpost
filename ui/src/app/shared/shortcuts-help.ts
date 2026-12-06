import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideKeyboard } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmKbd } from '@spartan-ng/helm/kbd';

import { Shortcut, ShortcutGroup, ariaKeys, hint, keyLabel } from './keyboard';

export const HELP_SHORTCUT: Shortcut = { keys: ['?'], action: 'Show these shortcuts' };

@Component({
  selector: 'app-shortcuts-help',
  imports: [HlmButton, HlmDialogImports, HlmKbd, NgIconComponent],
  providers: [provideIcons({ lucideKeyboard })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      hlmBtn
      variant="ghost"
      [size]="size()"
      aria-label="Keyboard shortcuts"
      [attr.aria-keyshortcuts]="helpKeys"
      [title]="helpHint"
      (click)="open.set(true)"
    >
      <ng-icon name="lucideKeyboard" aria-hidden="true" />
    </button>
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
                        <kbd hlmKbd>{{ keyLabel(key) }}</kbd>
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
  readonly size = input<'icon-sm' | 'icon-xs'>('icon-sm');
  readonly open = model(false);

  readonly keyLabel = keyLabel;
  readonly helpKeys = ariaKeys(HELP_SHORTCUT);
  readonly helpHint = hint({ ...HELP_SHORTCUT, action: 'Keyboard shortcuts' });

  onStateChange(state: 'open' | 'closed'): void {
    if (state === 'closed') this.open.set(false);
  }
}
