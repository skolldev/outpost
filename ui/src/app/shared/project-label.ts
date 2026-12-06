import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { ProjectsStore } from '../core/projects';
import { projectColor } from './ui';

@Component({
  selector: 'app-project-label',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex min-w-0 items-center gap-1.5' },
  template: `
    <span
      aria-hidden="true"
      class="inline-block size-2 shrink-0 rounded-full"
      [style.background-color]="color()"
    ></span>
    <span class="truncate">{{ name() }}</span>
  `,
})
export class ProjectLabel {
  private readonly store = inject(ProjectsStore);

  readonly projectId = input.required<number>();

  readonly name = computed(() => this.store.name(this.projectId()));
  readonly color = computed(() => projectColor(this.projectId()));
}
