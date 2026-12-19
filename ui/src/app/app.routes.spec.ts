import { Route } from '@angular/router';

import { routes } from './app.routes';
import { SETTINGS_ROUTES } from './pages/settings/settings.routes';

function pages(table: Route[]): Route[] {
  return table.flatMap((route) => [
    ...(route.loadComponent && !route.children ? [route] : []),
    ...pages(route.children ?? []),
  ]);
}

describe('the route table', () => {
  it('names the browser tab of every page', () => {
    const titles = Object.fromEntries(
      [...pages(routes), ...pages(SETTINGS_ROUTES[0].children!)].map((r) => [r.path, r.title]),
    );

    expect(titles).toEqual({
      login: 'Sign in',
      'invite/:secret': 'Accept invitation',
      'reset/:secret': 'Reset password',
      unavailable: 'Outpost unavailable',
      issues: 'Issues',
      'issues/:id': 'Issue',
      logs: 'Logs',
      traces: 'Traces',
      'traces/:traceId': 'Trace',
      performance: 'Performance',
      'performance/group': 'Transaction group',
      releases: 'Releases',
      'releases/release': 'Release',
      uptime: 'Uptime',
      'uptime/:id': 'Uptime monitor',
      account: 'Account',
      preferences: 'Preferences',
      changelog: 'Changelog',
      projects: 'Projects',
      'uptime-monitors': 'Uptime monitors',
      'notification-channels': 'Notification channels',
      'data-retention': 'Data retention',
      'api-tokens': 'API tokens',
      'outpost-users': 'Outpost users',
    });
  });
});
