import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { Session } from '../../core/session';

interface SettingsTab {
  path: string;
  label: string;
  adminOnly: boolean;
}

@Component({
  selector: 'app-settings',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings.html',
})
export class SettingsPage {
  private readonly session = inject(Session);

  private readonly allTabs: readonly SettingsTab[] = [
    { path: 'projects', label: 'Projects', adminOnly: true },
    { path: 'uptime-monitors', label: 'Uptime monitors', adminOnly: true },
    { path: 'notification-channels', label: 'Notification channels', adminOnly: true },
    { path: 'data-retention', label: 'Data retention', adminOnly: true },
    { path: 'api-tokens', label: 'API tokens', adminOnly: false },
    { path: 'outpost-users', label: 'Users', adminOnly: true },
    { path: 'system-health', label: 'System health', adminOnly: true },
  ];

  readonly tabs = computed(() =>
    this.session.isAdmin() ? this.allTabs : this.allTabs.filter((tab) => !tab.adminOnly),
  );
}
