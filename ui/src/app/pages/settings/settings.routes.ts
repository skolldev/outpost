import { inject } from '@angular/core';
import { Routes } from '@angular/router';

import { adminGuard } from '../../core/admin.guard';
import { Session } from '../../core/session';

export const SETTINGS_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./settings').then((m) => m.SettingsPage),
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: () => (inject(Session).isAdmin() ? 'projects' : 'api-tokens'),
      },
      {
        path: 'projects',
        title: 'Projects',
        canActivate: [adminGuard],
        loadComponent: () => import('./projects/projects').then((m) => m.ProjectsSettings),
      },
      {
        path: 'uptime-monitors',
        title: 'Uptime monitors',
        canActivate: [adminGuard],
        loadComponent: () =>
          import('./uptime-monitors/uptime-monitors').then((m) => m.UptimeMonitorsSettings),
      },
      {
        path: 'notification-channels',
        title: 'Notification channels',
        canActivate: [adminGuard],
        loadComponent: () =>
          import('./notification-channels/notification-channels').then(
            (m) => m.NotificationChannelsSettings,
          ),
      },
      {
        path: 'data-retention',
        title: 'Data retention',
        canActivate: [adminGuard],
        loadComponent: () =>
          import('./data-retention/data-retention').then((m) => m.DataRetentionSettings),
      },
      {
        path: 'system-health',
        title: 'System health',
        canActivate: [adminGuard],
        loadComponent: () =>
          import('./system-health/system-health').then((m) => m.SystemHealthSettings),
      },
      {
        path: 'api-tokens',
        title: 'API tokens',
        loadComponent: () => import('./api-tokens/api-tokens').then((m) => m.ApiTokensSettings),
      },
      {
        path: 'outpost-users',
        title: 'Outpost users',
        canActivate: [adminGuard],
        loadComponent: () =>
          import('./outpost-users/outpost-users').then((m) => m.OutpostUsersSettings),
      },
    ],
  },
];
