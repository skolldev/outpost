import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { httpResource } from '@angular/common/http';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmComboboxImports } from '@spartan-ng/helm/combobox';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';

import { API_BASE } from '../core/api-base';
import { ChangelogSeen } from '../core/changelog-seen';
import { shownGlobalFilters } from '../core/filter-scope';
import { GlobalFilters, RANGES, RangeKey } from '../core/filters';
import { OutpostVersion, PasswordResetNotice } from '../core/models';
import { Preferences } from '../core/preferences';
import { ProjectsStore } from '../core/projects';
import { RangeHold } from '../core/range-hold';
import { valueOr } from '../core/value-or';
import { Session } from '../core/session';
import { Theme, ThemeChoice } from '../core/theme';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideMonitor, lucideMoon, lucideSun, lucideTowerControl } from '@ng-icons/lucide';

const THEME_ICONS = { lucideSun, lucideMoon, lucideMonitor };

const THEME_OPTIONS: Record<ThemeChoice, { label: string; icon: keyof typeof THEME_ICONS }> = {
  light: { label: 'Light', icon: 'lucideSun' },
  dark: { label: 'Dark', icon: 'lucideMoon' },
  system: { label: 'System', icon: 'lucideMonitor' },
};

@Component({
  selector: 'app-shell',
  imports: [
    DatePipe,
    FormsModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    HlmButton,
    HlmBadge,
    HlmSelectImports,
    HlmComboboxImports,
    HlmDropdownMenuImports,
    NgIconComponent,
  ],
  providers: [provideIcons({ lucideTowerControl, ...THEME_ICONS })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
})
export class Shell {
  readonly session = inject(Session);
  readonly filters = inject(GlobalFilters);
  readonly projectsStore = inject(ProjectsStore);
  readonly changelogSeen = inject(ChangelogSeen);
  readonly theme = inject(Theme);
  readonly rangeHold = inject(RangeHold);
  private readonly preferences = inject(Preferences);
  readonly pageWidthClass = computed(() =>
    this.preferences.pageWidth() === 'centred' ? 'max-w-[96rem]' : '',
  );
  readonly themeChoices: readonly ThemeChoice[] = ['light', 'dark', 'system'];
  readonly themeOptions = THEME_OPTIONS;
  readonly currentThemeOption = computed(() => THEME_OPTIONS[this.theme.choice()]);
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  readonly shownFilters = shownGlobalFilters();

  private readonly environmentsResource = httpResource<string[]>(
    () => ({
      url: `${API_BASE}/projects/environments`,
      params: { project: this.filters.project() },
    }),
    { defaultValue: [] },
  );

  readonly environments = valueOr(this.environmentsResource, []);

  readonly environmentsShown = computed(
    () => this.shownFilters().has('environments') && this.environments().length > 0,
  );

  readonly filterRowShown = computed(
    () =>
      this.shownFilters().has('projects') ||
      this.shownFilters().has('range') ||
      this.environmentsShown(),
  );

  private readonly resetNoticeResource = httpResource<PasswordResetNotice | null>(
    () => `${API_BASE}/auth/password-reset-notice`,
  );
  private readonly loadedResetNotice = valueOr(this.resetNoticeResource, null);
  private readonly resetNoticeDismissed = signal(false);

  readonly resetNotice = computed(() => {
    if (this.resetNoticeDismissed()) return null;
    const notice = this.loadedResetNotice();
    return notice?.after_session_began ? notice : null;
  });

  dismissResetNotice(): void {
    this.resetNoticeDismissed.set(true);
  }

  private readonly outpostVersionResource = httpResource<OutpostVersion>(
    () => `${API_BASE}/outpost-version`,
  );

  readonly outpostVersion = computed(() =>
    this.outpostVersionResource.hasValue()
      ? this.outpostVersionResource.value().outpost_version
      : null,
  );

  private selectionChanged = false;

  readonly projectLabel = (id: number): string => this.projectsStore.name(id);

  readonly ranges = RANGES;

  readonly rangeLabel = (value: string): string =>
    this.ranges.find((r) => r.value === value)?.label ?? value;

  constructor() {
    effect(() => {
      if (this.environmentsResource.status() !== 'resolved') return;
      const intersection = this.environments();
      untracked(() => {
        if (!this.selectionChanged) return;
        const current = this.filters.environments();
        const pruned = current.filter((env) => intersection.includes(env));
        if (pruned.length !== current.length) this.filters.setEnvironments(pruned);
      });
    });
  }

  onProjectsChange(ids: number[] | null | undefined): void {
    this.selectionChanged = true;
    this.filters.setProjects(ids ?? []);
  }

  onRangeChange(value: RangeKey | null | undefined): void {
    if (value != null) this.filters.setRange(value);
  }

  toggleEnvironment(env: string): void {
    const current = this.filters.environments();
    this.filters.setEnvironments(
      current.includes(env) ? current.filter((e) => e !== env) : [...current, env],
    );
  }

  skipToMain(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
