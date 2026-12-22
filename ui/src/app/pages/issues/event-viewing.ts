import { DestroyRef, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Api } from '../../core/api';
import { Feedback } from '../../core/feedback';
import { GlobalFilters, environmentPhrase } from '../../core/filters';
import { isNotFound } from '../../core/is-not-found';
import { EventDetail, EventPage } from '../../core/models';
import { SelfMonitoring } from '../../core/self-monitoring';
import { param, urlState } from '../../core/url-state';
import { EventLogs, eventLogs } from './event-logs';

export type EventProblem = 'none' | 'missing' | 'failed';

export interface Neighbours {
  readonly newer: string | null;
  readonly older: string | null;
}

export interface EventViewing {
  readonly event: Signal<EventDetail | null>;
  readonly neighbours: Signal<Neighbours | null>;
  readonly problem: Signal<EventProblem | null>;
  readonly noneFound: Signal<string>;
  readonly isLatest: Signal<boolean>;
  readonly logs: EventLogs;
  goTo(eventId: string): Promise<void>;
  goToLatest(): Promise<void>;
  retry(): void;
}

const LATEST = '';

interface Target {
  readonly issueId: number;
  readonly eventId: string;
  readonly environments: readonly string[];
}

interface Found {
  readonly event: EventDetail;
  readonly neighbours: Neighbours;
}

type Answer = Found | { readonly problem: EventProblem };

export function eventViewing(issueId: Signal<number | null>): EventViewing {
  const api = inject(Api);
  const feedback = inject(Feedback);
  const filters = inject(GlobalFilters);
  const monitoring = inject(SelfMonitoring);
  const url = urlState({ event: param.string() });
  const named = url.select('event');

  const event = signal<EventDetail | null>(null);
  const neighbours = signal<Neighbours | null>(null);
  const problem = signal<EventProblem | null>(null);
  let followed: Target | null = null;
  let pending: Target | null = null;
  let current: object | null = null;
  let refresh: object | null = null;

  const noneFound = computed(() => {
    const where = environmentPhrase(filters.environments());
    return where ? `No events ${where}.` : 'This issue has no stored events.';
  });

  const isLatest = computed(() => {
    const shown = event();
    const around = neighbours();
    const environments = filters.environments();
    if (!shown || !around || around.newer) return false;
    return environments.length === 0 || environments.includes(shown.environment);
  });

  const targetFor = (issue: number, eventId: string): Target => ({
    issueId: issue,
    eventId,
    environments: filters.environments(),
  });

  async function load(target: Target): Promise<Answer | null> {
    const request = (current = {});
    const isCurrent = () => request === current && untracked(issueId) === target.issueId;
    if (!event()) problem.set(null);
    if (target.eventId !== LATEST) return fetchEvent(target, isCurrent);
    let page: EventPage;
    try {
      page = await firstValueFrom(api.issueEvents(target.issueId, [...target.environments]));
    } catch {
      return isCurrent() ? { problem: 'failed' } : null;
    }
    if (!isCurrent()) return null;
    const latest = page.events.at(0);
    if (!latest) return { problem: 'none' };
    const shown = event();
    if (shown?.id === latest.id) {
      const older = page.events.at(1)?.id ?? null;
      return { event: shown, neighbours: { newer: null, older } };
    }
    return fetchEvent({ ...target, eventId: latest.id }, isCurrent);
  }

  async function fetchEvent(
    { issueId: issue, eventId, environments }: Target,
    isCurrent: () => boolean,
  ): Promise<Answer | null> {
    let found: EventDetail;
    try {
      found = await firstValueFrom(api.event(eventId, environments));
    } catch (error) {
      return isCurrent() ? { problem: isNotFound(error) ? 'missing' : 'failed' } : null;
    }
    if (!isCurrent()) return null;
    if (found.issue_id === issue) return { event: found, neighbours: neighboursOf(found) };
    monitoring.log('warn', 'Event belongs to another Issue', {
      issue_id: issue,
      event_issue_id: found.issue_id,
    });
    return { problem: 'missing' };
  }

  function show(answer: Answer, keepShown: boolean): boolean {
    if ('event' in answer) {
      place(answer);
    } else if (event() && keepShown) {
      feedback.error(complaint(answer.problem));
      return false;
    } else {
      place(null);
      problem.set(answer.problem);
    }
    return true;
  }

  function place(found: Found | null): void {
    refresh = null;
    problem.set(null);
    event.set(found?.event ?? null);
    neighbours.set(found?.neighbours ?? null);
  }

  async function refreshNeighbours(shown: EventDetail): Promise<void> {
    const request = (refresh = {});
    neighbours.set(null);
    let found: Neighbours | null;
    try {
      found = neighboursOf(await firstValueFrom(api.event(shown.id, filters.environments())));
    } catch {
      found = null;
    }
    if (request !== refresh) return;
    neighbours.set(found);
    if (!found) {
      feedback.error('Couldn’t load the newer and older events. Reload the page to try again.');
    }
  }

  function complaint(reason: EventProblem): string {
    if (reason === 'none') return noneFound();
    return reason === 'missing'
      ? 'That event isn’t stored any more.'
      : 'Couldn’t load that event. Try again.';
  }

  async function follow(target: Target): Promise<void> {
    const staysOnLatest = followed?.eventId === LATEST && target.eventId === LATEST;
    if (followed && !sameEnvironments(target, followed)) neighbours.set(null);
    followed = target;
    pending = target;
    const answer = await load(target);
    if (!answer) return;
    pending = null;
    if (show(answer, !staysOnLatest)) return;
    const kept = event();
    if (kept && !neighbours()) void refreshNeighbours(kept);
  }

  function followFilter(target: Target): void {
    followed = target;
    const shown = event();
    if (shown) void refreshNeighbours(shown);
  }

  async function goTo(eventId: string): Promise<void> {
    const issue = issueId();
    if (issue === null) return;
    const target = targetFor(issue, eventId);
    if (same(target, pending)) return;
    const answer = await load(target);
    if (!answer) return;
    if (!same(target, targetFor(issue, eventId))) return goTo(eventId);
    if (!show(answer, true)) {
      if (pending) void follow(pending);
      return;
    }
    pending = null;
    followed = target;
    url.set({ event: eventId });
  }

  function clear(): void {
    current = null;
    followed = null;
    pending = null;
    place(null);
  }

  effect(() => {
    const issue = issueId();
    const target = issue === null ? null : targetFor(issue, named());
    untracked(() => {
      if (target?.issueId !== followed?.issueId) clear();
      if (!target || same(target, followed)) return;
      const staysOnNamed = target.eventId !== LATEST && target.eventId === followed?.eventId;
      if (staysOnNamed && !pending) followFilter(target);
      else void follow(target);
    });
  });
  inject(DestroyRef).onDestroy(() => (current = refresh = null));

  return {
    event: event.asReadonly(),
    neighbours: neighbours.asReadonly(),
    problem: problem.asReadonly(),
    noneFound,
    isLatest,
    logs: eventLogs(event),
    goTo,
    goToLatest: () => goTo(LATEST),
    retry() {
      const issue = issueId();
      if (issue !== null) void follow(targetFor(issue, named()));
    },
  };
}

function same(a: Target, b: Target | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameEnvironments(a: Target, b: Target): boolean {
  return JSON.stringify(a.environments) === JSON.stringify(b.environments);
}

function neighboursOf(event: EventDetail): Neighbours {
  return { newer: event.next_event_id, older: event.prev_event_id };
}
