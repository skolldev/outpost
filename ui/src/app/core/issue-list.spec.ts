import { IssueDetail } from './models';
import {
  IssueListView,
  issueListView,
  viewHolding,
  viewLabel,
  viewParams,
  viewRequest,
} from './issue-list';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const DAY = 86_400_000;

const ISSUE: IssueDetail = {
  id: 1,
  project_id: 3,
  title: 'TypeError: cannot read x',
  culprit: 'cart.service.ts',
  level: 'error',
  status: 'unresolved',
  first_seen: '2026-11-01T00:00:00Z',
  last_seen: new Date(NOW - DAY).toISOString(),
  event_count: 1,
  users_affected: 0,
  drops_new_events: false,
  dropped_event_count: 0,
  last_dropped_at: null,
  env_stats: [{ environment: 'prod', event_count: 1, last_seen: '2026-12-05T12:00:00Z' }],
  first_release: null,
  last_release: null,
};

function view(params: Record<string, string | string[]> = {}): IssueListView {
  return issueListView(params);
}

describe('issueListView', () => {
  it('reads the Issues list defaults from an empty URL', () => {
    expect(view()).toEqual({
      project: [],
      environment: [],
      range: '14d',
      status: 'unresolved',
      sort: 'last_seen',
      release: '',
      query: '',
      window: null,
    });
  });
});

describe('a list narrowed to a time window', () => {
  const NARROWED = view({ window: '2026-12-05T10:00:00Z..2026-12-05T10:30:00Z', range: '7d' });

  it('asks for Issues with an Event in the window, not for the range', () => {
    const { params } = viewRequest(NARROWED, NOW);

    expect(params).toMatchObject({
      event_from: '2026-12-05T10:00:00Z',
      event_to: '2026-12-05T10:30:00Z',
    });
    expect(params).not.toHaveProperty('from');
  });

  it('is named by the window instead of the range', () => {
    expect(viewLabel(NARROWED)).toBe('Unresolved, selected time window');
  });

  it('keeps the window for an issue that may have an Event inside it', () => {
    expect(viewHolding(ISSUE, NARROWED, NOW)).toEqual(NARROWED);
  });

  it('keeps the window for an issue last seen exactly at its start', () => {
    const edge = { ...ISSUE, last_seen: '2026-12-05T10:00:00Z' };

    expect(viewHolding(edge, NARROWED, NOW)).toEqual(NARROWED);
  });

  it('drops the window for an issue last seen before it', () => {
    const earlier = { ...ISSUE, last_seen: '2026-12-05T09:59:59Z' };

    expect(viewHolding(earlier, NARROWED, NOW)).toMatchObject({ window: null, range: '7d' });
  });

  it('drops the window for an issue first seen once it had ended', () => {
    const later = { ...ISSUE, first_seen: '2026-12-05T10:30:00Z' };

    expect(viewHolding(later, NARROWED, NOW).window).toBeNull();
  });

  it('keeps an open window for an issue first seen since it began', () => {
    const open = view({ window: '2026-12-05T10:00:00Z..' });
    const later = { ...ISSUE, first_seen: '2026-12-05T11:00:00Z' };

    expect(viewHolding(later, open, NOW)).toEqual(open);
  });
});

describe('viewHolding', () => {
  it('keeps a list the issue is already in', () => {
    const list = view({ project: '3', environment: 'prod', query: 'CART', status: '' });
    expect(viewHolding(ISSUE, list, NOW)).toEqual(list);
  });

  it('switches to the issue’s own status', () => {
    expect(viewHolding({ ...ISSUE, status: 'muted' }, view(), NOW).status).toBe('muted');
  });

  it('widens to all time for an issue last seen before the range', () => {
    const old = { ...ISSUE, last_seen: new Date(NOW - 15 * DAY).toISOString() };
    expect(viewHolding(old, view(), NOW).range).toBe('all');
    expect(viewHolding(old, view({ range: '30d' }), NOW).range).toBe('30d');
  });

  it('counts an issue last seen exactly at the start of the range as inside it', () => {
    const edge = { ...ISSUE, last_seen: new Date(NOW - 14 * DAY).toISOString() };
    expect(viewHolding(edge, view(), NOW).range).toBe('14d');
  });

  it('keeps the range on the Muted tab, which lists every muted issue whatever the range', () => {
    const quiet = {
      ...ISSUE,
      status: 'muted' as const,
      last_seen: new Date(NOW - 20 * DAY).toISOString(),
    };
    expect(viewHolding(quiet, view({ status: 'muted' }), NOW).range).toBe('14d');
    expect(viewHolding(quiet, view(), NOW)).toMatchObject({ status: 'muted', range: '14d' });
  });

  it('keeps the range on All for an issue that dropped an event within it', () => {
    const dropping = {
      ...ISSUE,
      status: 'muted' as const,
      drops_new_events: true,
      last_seen: new Date(NOW - 20 * DAY).toISOString(),
      last_dropped_at: new Date(NOW - DAY).toISOString(),
    };
    expect(viewHolding(dropping, view({ status: '' }), NOW).range).toBe('14d');
    expect(
      viewHolding({ ...dropping, last_dropped_at: null }, view({ status: '' }), NOW).range,
    ).toBe('all');
  });

  it('widens All to all time for an issue that dropped its last event before the range', () => {
    const dropping = {
      ...ISSUE,
      status: 'muted' as const,
      drops_new_events: true,
      last_seen: new Date(NOW - 20 * DAY).toISOString(),
      last_dropped_at: new Date(NOW - 20 * DAY).toISOString(),
    };
    expect(viewHolding(dropping, view({ status: '' }), NOW).range).toBe('all');
  });

  it('widens to all time for an issue that dropped events within the range but no longer does', () => {
    const once = {
      ...ISSUE,
      status: 'resolved' as const,
      last_seen: new Date(NOW - 20 * DAY).toISOString(),
      last_dropped_at: new Date(NOW - DAY).toISOString(),
    };
    expect(viewHolding(once, view({ status: '' }), NOW).range).toBe('all');
    expect(viewHolding(once, view(), NOW).range).toBe('all');
  });

  it('counts an issue that dropped an event exactly at the start of the range as inside it', () => {
    const dropping = {
      ...ISSUE,
      status: 'muted' as const,
      drops_new_events: true,
      last_seen: new Date(NOW - 20 * DAY).toISOString(),
      last_dropped_at: new Date(NOW - 14 * DAY).toISOString(),
    };
    expect(viewHolding(dropping, view({ status: '' }), NOW).range).toBe('14d');
  });

  it('keeps several environments when the issue is in one of them', () => {
    const list = view({ environment: ['prod', 'staging'] });
    expect(viewHolding(ISSUE, list, NOW).environment).toEqual(['prod', 'staging']);
  });

  it('drops a project, environment or search the issue does not match', () => {
    const list = view({ project: '4', environment: 'staging', query: 'nothing like it' });
    expect(viewHolding(ISSUE, list, NOW)).toMatchObject({
      project: [],
      environment: [],
      query: '',
    });
  });

  it('matches the search against the culprit too', () => {
    expect(viewHolding(ISSUE, view({ query: 'cart.service' }), NOW).query).toBe('cart.service');
    expect(viewHolding({ ...ISSUE, culprit: null }, view({ query: 'cart' }), NOW).query).toBe('');
    expect(viewHolding({ ...ISSUE, culprit: null }, view({ query: 'was' }), NOW).query).toBe('');
  });
});

describe('viewParams', () => {
  it('leaves defaults out of the URL', () => {
    expect(viewParams(view({ status: 'resolved', range: 'all' }))).toEqual({
      project: null,
      environment: null,
      range: 'all',
      status: 'resolved',
      sort: null,
      release: null,
      window: null,
      query: null,
    });
  });
});

describe('viewLabel', () => {
  it('names the status tab, and the range when it is not the default', () => {
    expect(viewLabel(view())).toBe('Unresolved');
    expect(viewLabel(view({ status: 'muted', range: '24h' }))).toBe('Muted, last 24 hours');
    expect(viewLabel(view({ status: '' }))).toBe('All issues');
  });

  it('says the list is filtered by a project, environment or search', () => {
    expect(viewLabel(view({ project: '3' }))).toBe('Unresolved, filtered');
    expect(viewLabel(view({ environment: 'prod', range: 'all' }))).toBe(
      'Unresolved, all time, filtered',
    );
    expect(viewLabel(view({ query: 'cart' }))).toBe('Unresolved, filtered');
  });
});

describe('a list filtered by Release', () => {
  it('asks the server for that Release', () => {
    expect(viewRequest(view({ release: 'shop@2.0.0' }), NOW).params).toMatchObject({
      release: 'shop@2.0.0',
    });
  });

  it('is labelled as filtered', () => {
    expect(viewLabel(view({ release: 'shop@2.0.0' }))).toBe('Unresolved, filtered');
  });

  it('keeps its Release while it holds an issue', () => {
    expect(viewHolding(ISSUE, view({ release: 'shop@2.0.0' }), NOW).release).toBe('shop@2.0.0');
  });
});
