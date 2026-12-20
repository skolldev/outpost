import { Routes } from '@angular/router';

import { authGuard } from './core/auth.guard';
import { showsGlobalFilters } from './core/filter-scope';
import { RELEASES_ROUTES } from './pages/releases/releases.routes';
import { UnavailablePage } from './pages/unavailable/unavailable';

const ALL_GLOBAL_FILTERS = showsGlobalFilters('projects', 'environments', 'range');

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
    component: UnavailablePage,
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
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () => import('./pages/issues/issues').then((m) => m.IssuesPage),
      },
      {
        path: 'issues/:id',
        title: 'Issue',
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () => import('./pages/issues/issue-detail').then((m) => m.IssueDetailPage),
      },
      {
        path: 'logs',
        title: 'Logs',
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () => import('./pages/logs/logs').then((m) => m.LogsPage),
      },
      {
        path: 'traces',
        title: 'Traces',
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () => import('./pages/traces/traces').then((m) => m.TracesPage),
      },
      {
        path: 'traces/:traceId',
        title: 'Trace',
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () => import('./pages/traces/trace-detail').then((m) => m.TraceDetailPage),
      },
      {
        path: 'performance',
        title: 'Performance',
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () =>
          import('./pages/performance/performance').then((m) => m.PerformancePage),
      },
      {
        path: 'performance/group',
        title: 'Transaction group',
        data: ALL_GLOBAL_FILTERS,
        loadComponent: () =>
          import('./pages/performance/transaction-group-detail').then(
            (m) => m.TransactionGroupDetailPage,
          ),
      },
      ...RELEASES_ROUTES,
      {
        path: 'uptime',
        title: 'Uptime',
        data: showsGlobalFilters('projects', 'environments'),
        loadComponent: () => import('./pages/uptime/uptime').then((m) => m.UptimePage),
      },
      {
        path: 'uptime/:id',
        title: 'Uptime monitor',
        data: showsGlobalFilters(),
        loadComponent: () =>
          import('./pages/uptime/uptime-monitor').then((m) => m.UptimeMonitorPage),
      },
      {
        path: 'account',
        title: 'Account',
        data: showsGlobalFilters(),
        loadComponent: () => import('./pages/account/account').then((m) => m.AccountPage),
      },
      {
        path: 'preferences',
        title: 'Preferences',
        data: showsGlobalFilters(),
        loadComponent: () =>
          import('./pages/preferences/preferences').then((m) => m.PreferencesPage),
      },
      {
        path: 'settings',
        data: showsGlobalFilters(),
        loadChildren: () =>
          import('./pages/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
      {
        path: 'changelog',
        title: 'Changelog',
        data: showsGlobalFilters(),
        loadComponent: () => import('./pages/changelog/changelog').then((m) => m.ChangelogPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
