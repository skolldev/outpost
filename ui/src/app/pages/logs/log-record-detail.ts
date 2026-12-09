import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideListFilter } from '@ng-icons/lucide';
import { HlmButton, buttonVariants } from '@spartan-ng/helm/button';
import { hlm } from '@spartan-ng/helm/utils';

import { LogRecord } from '../../core/models';
import { FieldFilter } from './attribute-filters';
import { LogRelated } from './log-related';
import { detailEntries } from './record-entries';

type CopyOutcome = 'copied' | 'blocked';

const COPY_FEEDBACK_MS = 1500;

const COPY_LABELS: Record<CopyOutcome, string> = { copied: 'Copied', blocked: 'Couldn’t copy' };

const COPY_ANNOUNCEMENTS: Record<CopyOutcome, string> = {
  copied: 'Copied the log record as JSON.',
  blocked: 'Couldn’t copy: the browser blocked clipboard access.',
};

@Component({
  selector: 'app-log-record-detail',
  imports: [LogRelated, NgIconComponent, HlmButton],
  providers: [provideIcons({ lucideListFilter })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (showBody()) {
      <p
        class="mb-2 whitespace-pre-wrap wrap-anywhere text-foreground"
        [textContent]="record().body"
      ></p>
    }
    <app-log-related [record]="record()" [isTarget]="isTarget()" [back]="back()" />
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4">
      <dt class="text-muted-foreground lg:hidden">environment</dt>
      <dd class="py-1 wrap-anywhere text-foreground lg:hidden">{{ record().environment }}</dd>
      @for (entry of entries(); track entry.key) {
        <dt class="text-muted-foreground">{{ entry.key }}</dt>
        <dd class="flex items-start gap-1 [&>span]:py-1">
          <span class="wrap-anywhere text-foreground">{{ entry.text }}</span>
          @if (entry.note) {
            {{ ' ' }}<span class="font-sans text-muted-foreground">({{ entry.note }})</span>
          }
          @if (entry.filterable && filterable()) {
            <button
              type="button"
              [class]="filterButtonClass"
              data-attribute-filter
              [tabIndex]="entry.key === filterStop() ? 0 : -1"
              aria-keyshortcuts="ArrowDown ArrowUp Home End"
              (focus)="rememberedStop.set(entry.key)"
              (keydown)="moveFilterFocus($event)"
              [attr.aria-label]="'Filter logs by ' + entry.key + ' = ' + entry.text"
              [title]="'Filter logs by ' + entry.key + ' = ' + entry.text"
              (click)="filter.emit({ key: entry.key, value: entry.text }); $event.stopPropagation()"
            >
              <ng-icon name="lucideListFilter" aria-hidden="true" />
            </button>
          }
        </dd>
      }
    </dl>
    <button
      hlmBtn
      variant="outline"
      size="xs"
      class="mt-2 font-sans"
      (click)="copyJson(); $event.stopPropagation()"
    >
      {{ copyLabel() }}
    </button>
  `,
})
export class LogRecordDetail {
  readonly record = input.required<LogRecord>();
  readonly isTarget = input(false);
  readonly back = input<string | null>(null);
  readonly clipped = input(false);
  readonly filterable = input(true);
  readonly filter = output<FieldFilter>();
  readonly announce = output<string>();

  readonly filterButtonClass = hlm(
    buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
    'shrink-0 text-muted-foreground hover:text-foreground',
  );

  readonly entries = computed(() => detailEntries(this.record()));
  readonly showBody = computed(() => this.clipped() || this.record().body.trim().includes('\n'));

  readonly rememberedStop = signal<string | null>(null);
  readonly filterStop = computed(() => {
    const keys = this.entries()
      .filter((entry) => entry.filterable)
      .map((entry) => entry.key);
    const remembered = this.rememberedStop();
    return remembered !== null && keys.includes(remembered) ? remembered : (keys[0] ?? null);
  });

  private readonly copyOutcome = signal<CopyOutcome | null>(null);
  readonly copyLabel = computed(() => {
    const outcome = this.copyOutcome();
    return outcome ? COPY_LABELS[outcome] : 'Copy JSON';
  });

  moveFilterFocus(event: KeyboardEvent): void {
    const button = event.currentTarget as HTMLButtonElement;
    const buttons = [
      ...(button
        .closest('dl')
        ?.querySelectorAll<HTMLButtonElement>('button[data-attribute-filter]') ?? []),
    ];
    const next = filterListIndex(event.key, buttons.indexOf(button), buttons.length);
    if (next === null) return;
    event.preventDefault();
    buttons[next].focus();
  }

  copyJson(): void {
    const text = JSON.stringify(this.record(), null, 2);
    const written = navigator.clipboard
      ? navigator.clipboard.writeText(text)
      : Promise.reject(new Error('Clipboard unavailable'));
    void written.then(
      () => this.reportCopy('copied'),
      () => this.reportCopy('blocked'),
    );
  }

  private reportCopy(outcome: CopyOutcome): void {
    this.copyOutcome.set(outcome);
    this.announce.emit(COPY_ANNOUNCEMENTS[outcome]);
    setTimeout(() => {
      this.copyOutcome.set(null);
      this.announce.emit('');
    }, COPY_FEEDBACK_MS);
  }
}

function filterListIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case 'ArrowDown':
      return Math.min(index + 1, count - 1);
    case 'ArrowUp':
      return Math.max(index - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
