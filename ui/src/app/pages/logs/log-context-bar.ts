import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { Params, RouterLink } from '@angular/router';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';

import { ShortcutGroup, ariaKeys, keyLabel } from '../../shared/keyboard';
import { ShortcutsHelp } from '../../shared/shortcuts-help';
import { CONTEXT_KEYS, ContextProject, ContextWidening } from './log-context-view';

@Component({
  selector: 'app-log-context-bar',
  imports: [RouterLink, NgIconComponent, ShortcutsHelp, HlmButton, HlmButtonGroup],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'region',
    'aria-label': 'Context',
    class:
      'mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2 text-sm',
  },
  template: `
    <span
      aria-hidden="true"
      class="text-xs font-medium tracking-wide text-muted-foreground uppercase"
      >Context</span
    >
    <span class="text-foreground">{{ label() }}</span>
    @if (project(); as scope) {
      <div hlmButtonGroup aria-label="Projects" class="gap-0.5">
        <button
          hlmBtn
          size="sm"
          variant="ghost"
          class="toggle-pressed rounded-md!"
          [attr.aria-pressed]="scope.pressed === 'all'"
          (click)="scopeTo.emit([])"
        >
          All projects
        </button>
        <button
          hlmBtn
          size="sm"
          variant="ghost"
          class="toggle-pressed rounded-md!"
          [attr.aria-pressed]="scope.pressed === 'only'"
          (click)="scopeTo.emit([scope.id])"
        >
          {{ scope.name }} only
        </button>
      </div>
    }
    <span class="text-xs text-muted-foreground">{{ scopeLabel() }}</span>
    <span class="ml-auto flex flex-wrap items-center gap-2">
      @for (wider of widenings(); track wider.label) {
        <a
          hlmBtn
          variant="outline"
          size="sm"
          routerLink="/logs"
          [queryParams]="wider.params"
          [attr.data-widen-context]="$first ? '' : null"
          [attr.aria-keyshortcuts]="$first ? ariaKeys(keys.widenContext) : null"
          >Widen to {{ wider.label }}</a
        >
      }
      <a
        hlmBtn
        variant="ghost"
        size="sm"
        routerLink="/logs"
        [queryParams]="fullListLink()"
        (click)="leave.emit($event)"
        >Open in full list</a
      >
      <a
        hlmBtn
        variant="ghost"
        size="icon-sm"
        routerLink="/logs"
        [queryParams]="leaveLink()"
        data-leave-context
        (click)="leave.emit($event)"
        aria-label="Leave context"
        [attr.aria-keyshortcuts]="ariaKeys(keys.leaveContext)"
        [title]="'Leave context (' + keyLabel(keys.leaveContext.keys[0]) + ')'"
        ><ng-icon name="lucideX" aria-hidden="true"
      /></a>
      <app-shortcuts-help [groups]="shortcuts()" [(open)]="shortcutsOpen" />
    </span>
  `,
})
export class LogContextBar {
  readonly label = input.required<string | null>();
  readonly scopeLabel = input.required<string>();
  readonly project = input.required<ContextProject | null>();
  readonly widenings = input.required<readonly ContextWidening[]>();
  readonly fullListLink = input.required<Params | null>();
  readonly leaveLink = input.required<Params>();
  readonly shortcuts = input.required<readonly ShortcutGroup[]>();
  readonly shortcutsOpen = model(false);
  readonly scopeTo = output<number[]>();
  readonly leave = output<MouseEvent>();

  readonly keys = CONTEXT_KEYS;
  readonly ariaKeys = ariaKeys;
  readonly keyLabel = keyLabel;
}
