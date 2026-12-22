import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Params, RouterLink } from '@angular/router';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmBadge } from '@spartan-ng/helm/badge';

import { GlobalFilters } from '../../core/filters';
import { EventDetail } from '../../core/models';
import { RELEASE_PAGE } from '../../core/release-link';
import { LEVEL_COLOR, resolveLevel } from '../../shared/level-badge';
import { Foldable, eventContents } from './event-contents';

@Component({
  selector: 'app-event-contents',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    NgIconComponent,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
    HlmBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  providers: [provideIcons({ lucideChevronRight })],
  templateUrl: './event-contents-view.html',
})
export class EventContentsView {
  readonly filters = inject(GlobalFilters);

  readonly event = input.required<EventDetail>();
  readonly level = input.required<string | null>();

  readonly contents = computed(() => eventContents(this.event()));

  private readonly opened = linkedSignal<ReadonlySet<Foldable>>(
    () => new Set(this.contents().openAtFirst),
  );

  readonly currentLineTint = computed(
    () => `color-mix(in oklch, ${LEVEL_COLOR[resolveLevel(this.level())]} 15%, transparent)`,
  );

  isOpen(item: Foldable): boolean {
    return this.opened().has(item);
  }

  toggle(item: Foldable): void {
    const opened = new Set(this.opened());
    if (!opened.delete(item)) opened.add(item);
    this.opened.set(opened);
  }

  tagLink(key: string, value: string): { path: string; params: Params } | null {
    const project = [this.event().project_id];
    if (key === 'environment') {
      return {
        path: '/issues',
        params: this.filters.linkParams({ project, environment: [value] }),
      };
    }
    if (key === 'release') {
      return { path: RELEASE_PAGE, params: this.filters.linkParams({ project, release: value }) };
    }
    return null;
  }
}
