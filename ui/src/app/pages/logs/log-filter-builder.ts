import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucidePlus } from '@ng-icons/lucide';
import { provideBrnPopoverDefaultOptions } from '@spartan-ng/brain/popover';
import { HlmAutocompleteImports } from '@spartan-ng/helm/autocomplete';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';

import { debounceTime, distinctUntilChanged } from 'rxjs';

import { API_BASE } from '../../core/api-base';
import {
  LogAttributeKeyFilters,
  LogAttributeKeys,
  LogAttributeValueFilters,
  LogAttributeValues,
  LogRecord,
  LogSuggestionFilters,
} from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { valueOr } from '../../core/value-or';
import {
  FieldFilter,
  isFilterableKey,
  isRecordField,
  RECORD_FIELD_KEYS,
  suggestionsMatching,
  valueSuggestions,
} from './attribute-filters';
import { filterableEntries } from './record-entries';

const SETTLE_MS = 250;

@Component({
  selector: 'app-log-filter-builder',
  imports: [
    FormsModule,
    NgIconComponent,
    HlmButton,
    HlmLabel,
    HlmPopoverImports,
    HlmAutocompleteImports,
  ],
  providers: [provideBrnPopoverDefaultOptions({ role: null }), provideIcons({ lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <hlm-popover
      align="start"
      sideOffset="6"
      [state]="isOpen() ? 'open' : 'closed'"
      [attachTo]="addFilterButton"
      (stateChanged)="onState($event)"
    >
      <button #addFilterButton hlmBtn hlmPopoverTrigger size="sm" variant="ghost">
        <ng-icon name="lucidePlus" aria-hidden="true" />
        Add filter
      </button>
      <hlm-popover-content
        *hlmPopoverPortal
        role="dialog"
        aria-label="Add filter"
        class="w-80 max-w-[90vw] gap-3"
      >
        <form
          class="flex flex-col gap-3"
          (ngSubmit)="submit()"
          (keydown.escape)="dismissWhenFieldCleared($event)"
        >
          <div class="flex flex-col gap-1.5">
            <label hlmLabel id="log-filter-key-label" for="log-filter-key"
              ><span class="sr-only">Filter key</span><span aria-hidden="true">Key</span></label
            >
            <hlm-autocomplete-search
              [search]="draftKey()"
              (searchChange)="updateDraftKey($event)"
              (keydown.enter)="focusDraftValue()"
            >
              <hlm-autocomplete-input
                inputId="log-filter-key"
                class="font-mono"
                placeholder="key"
                [showSearch]="false"
              />
              <hlm-autocomplete-content *hlmAutocompletePortal>
                @if (loadingKeys()) {
                  <hlm-autocomplete-status>Loading keys…</hlm-autocomplete-status>
                }
                <div hlmAutocompleteList aria-labelledby="log-filter-key-label">
                  @for (key of matchingKeys(); track key) {
                    <hlm-autocomplete-item class="font-mono" [value]="key">{{
                      key
                    }}</hlm-autocomplete-item>
                  }
                </div>
              </hlm-autocomplete-content>
            </hlm-autocomplete-search>
          </div>
          <div role="group" aria-label="Match" class="flex gap-1 self-start">
            @for (match of matches; track match.op) {
              <button
                hlmBtn
                type="button"
                size="sm"
                class="w-9 font-mono"
                [variant]="draftExcluded() === match.excluded ? 'secondary' : 'ghost'"
                [attr.aria-pressed]="draftExcluded() === match.excluded"
                [attr.aria-label]="match.label"
                [title]="match.label"
                (click)="draftExcluded.set(match.excluded)"
              >
                {{ match.op }}
              </button>
            }
          </div>
          <div class="flex flex-col gap-1.5">
            <label hlmLabel id="log-filter-value-label" for="log-filter-value"
              ><span class="sr-only">Filter value</span><span aria-hidden="true">Value</span></label
            >
            <hlm-autocomplete-search [(search)]="draftValue" (keydown.enter)="submit()">
              <hlm-autocomplete-input
                #draftValueField
                inputId="log-filter-value"
                class="font-mono"
                placeholder="exact value"
                [showSearch]="false"
              />
              <hlm-autocomplete-content *hlmAutocompletePortal>
                @if (loadingValues()) {
                  <hlm-autocomplete-status>Loading values…</hlm-autocomplete-status>
                }
                <div hlmAutocompleteList aria-labelledby="log-filter-value-label">
                  @for (value of matchingValues(); track value) {
                    <hlm-autocomplete-item class="font-mono" [value]="value">{{
                      value
                    }}</hlm-autocomplete-item>
                  }
                </div>
              </hlm-autocomplete-content>
            </hlm-autocomplete-search>
          </div>
          <button hlmBtn size="sm" type="submit" class="self-end" [disabled]="!canSubmit()">
            Add
          </button>
        </form>
      </hlm-popover-content>
    </hlm-popover>
  `,
})
export class LogFilterBuilder {
  readonly records = input.required<readonly LogRecord[]>();
  readonly filters = input.required<LogSuggestionFilters>();
  readonly add = output<FieldFilter>();

  readonly isOpen = signal(false);
  readonly draftKey = signal('');
  readonly draftValue = signal('');
  readonly draftExcluded = signal(false);
  readonly matches = [
    { op: '=', label: 'equals', excluded: false },
    { op: '≠', label: 'does not equal', excluded: true },
  ];
  private readonly openedFrom = signal<LogRecord | null>(null);
  private readonly openedFromEntries = computed(() => {
    const record = this.openedFrom();
    return record ? filterableEntries(record) : [];
  });
  private readonly draftValueField = viewChild('draftValueField', {
    read: ElementRef<HTMLElement>,
  });

  private readonly settledKey = toSignal(
    toObservable(computed(() => this.draftKey().trim())).pipe(
      debounceTime(SETTLE_MS),
      distinctUntilChanged(),
    ),
    { initialValue: '' },
  );

  private readonly keysResource = httpResource<LogAttributeKeys>(() => {
    if (!this.isOpen()) return undefined;
    const { project, from } = this.filters();
    return {
      url: `${API_BASE}/logs/attribute-keys`,
      params: toQueryParams<LogAttributeKeyFilters>({ project, from }),
    };
  });

  private readonly valuesResource = httpResource<LogAttributeValues>(() => {
    const key = this.settledKey();
    if (!this.isOpen() || !isFilterableKey(key) || isRecordField(key)) return undefined;
    return {
      url: `${API_BASE}/logs/attribute-values`,
      params: toQueryParams<LogAttributeValueFilters>({ ...this.filters(), key }),
    };
  });

  private readonly serverKeys = valueOr(this.keysResource, { keys: [] });
  private readonly serverValues = valueOr(this.valuesResource, { values: [], sampled_records: 0 });

  readonly loadingKeys = computed(() => this.keysResource.isLoading());
  readonly loadingValues = computed(() => {
    const key = this.draftKey().trim();
    return (
      isFilterableKey(key) &&
      !isRecordField(key) &&
      (key !== this.settledKey() || this.valuesResource.isLoading())
    );
  });

  private readonly keySuggestions = computed(() => {
    const own = this.openedFromEntries().map((entry) => entry.key);
    const known = [...RECORD_FIELD_KEYS, ...this.serverKeys().keys.map((entry) => entry.key)];
    return [...new Set([...own, ...known])];
  });
  private readonly valueSuggestions = computed(() => {
    const key = this.draftKey().trim();
    if (isRecordField(key)) return valueSuggestions(this.records(), key);
    if (key !== this.settledKey()) return [];
    return this.serverValues().values.map((entry) => entry.value);
  });
  readonly matchingKeys = computed(() =>
    suggestionsMatching(this.keySuggestions(), this.draftKey()),
  );
  readonly matchingValues = computed(() =>
    suggestionsMatching(this.valueSuggestions(), this.draftValue()),
  );
  readonly canSubmit = computed(() => {
    const key = this.draftKey().trim();
    return (
      isFilterableKey(key) &&
      this.draftValue().trim() !== '' &&
      !(this.draftExcluded() && isRecordField(key))
    );
  });

  open(from: LogRecord | null): void {
    this.openedFrom.set(from);
    this.isOpen.set(true);
  }

  onState(state: 'open' | 'closed'): void {
    if (state === 'open') this.isOpen.set(true);
    else this.close();
  }

  updateDraftKey(key: string): void {
    const filledIn = this.openedFromValue(this.draftKey());
    this.draftKey.set(key);
    const value = this.draftValue();
    if (value === '' || value === filledIn) this.draftValue.set(this.openedFromValue(key) ?? '');
  }

  focusDraftValue(): void {
    this.draftValueField()?.nativeElement.querySelector('input')?.focus();
  }

  dismissWhenFieldCleared(escape: Event): void {
    if (escape.defaultPrevented) this.close();
  }

  submit(): void {
    if (!this.canSubmit()) return;
    const filter: FieldFilter = {
      key: this.draftKey().trim(),
      value: this.draftValue().trim(),
      ...(this.draftExcluded() ? { excluded: true } : {}),
    };
    this.close();
    this.add.emit(filter);
  }

  private openedFromValue(key: string): string | undefined {
    return this.openedFromEntries().find((entry) => entry.key === key.trim())?.text;
  }

  private close(): void {
    this.isOpen.set(false);
    this.openedFrom.set(null);
    this.draftKey.set('');
    this.draftValue.set('');
    this.draftExcluded.set(false);
  }
}
