import { Routes } from '@angular/router';

import { authGuard } from './core/auth.guard';
import { RELEASES_ROUTES } from './pages/releases/releases.routes';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage),
  },
  {
    path: 'invite/:secret',
    title: 'Accept invitation',
    loadComponent: () => import('./pages/invite/invite').then((m) => m.InvitePage),
  },
  {
    path: 'reset/:secret',
    title: 'Reset password',
    loadComponent: () =>
      import('./pages/reset-password/reset-password').then((m) => m.ResetPasswordPage),
  },
  {
    path: 'unavailable',
    title: 'Outpost unavailable',
    loadComponent: () => import('./pages/unavailable/unavailable').then((m) => m.UnavailablePage),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'issues' },
      {
        path: 'issues',
        title: 'Issues',
        loadComponent: () => import('./pages/issues/issues').then((m) => m.IssuesPage),
      },
      {
        path: 'issues/:id',
        title: 'Issue',
        loadComponent: () => import('./pages/issues/issue-detail').then((m) => m.IssueDetailPage),
      },
      {
        path: 'logs',
        title: 'Logs',
        loadComponent: () => import('./pages/logs/logs').then((m) => m.LogsPage),
      },
      {
        path: 'traces',
        title: 'Traces',
        loadComponent: () => import('./pages/traces/traces').then((m) => m.TracesPage),
      },
      {
        path: 'traces/:traceId',
        title: 'Trace',
        loadComponent: () => import('./pages/traces/trace-detail').then((m) => m.TraceDetailPage),
      },
      {
        path: 'performance',
        title: 'Performance',
        loadComponent: () =>
          import('./pages/performance/performance').then((m) => m.PerformancePage),
      },
      {
        path: 'performance/group',
        title: 'Transaction group',
        loadComponent: () =>
          import('./pages/performance/transaction-group-detail').then(
            (m) => m.TransactionGroupDetailPage,
          ),
      },
      ...RELEASES_ROUTES,
      {
        path: 'uptime',
        title: 'Uptime',
        loadComponent: () => import('./pages/uptime/uptime').then((m) => m.UptimePage),
      },
      {
        path: 'uptime/:id',
        title: 'Uptime monitor',
        loadComponent: () =>
          import('./pages/uptime/uptime-monitor').then((m) => m.UptimeMonitorPage),
      },
      {
        path: 'account',
        title: 'Account',
        loadComponent: () => import('./pages/account/account').then((m) => m.AccountPage),
      },
      {
        path: 'preferences',
        title: 'Preferences',
        loadComponent: () =>
          import('./pages/preferences/preferences').then((m) => m.PreferencesPage),
      },
      {
        path: 'settings',
        loadChildren: () =>
          import('./pages/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
      {
        path: 'changelog',
        title: 'Changelog',
        loadComponent: () => import('./pages/changelog/changelog').then((m) => m.ChangelogPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
