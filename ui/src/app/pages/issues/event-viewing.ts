import { DestroyRef, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Api } from '../../core/api';
import { Feedback } from '../../core/feedback';
import { GlobalFilters, environmentPhrase } from '../../core/filters';
import { isNotFound } from '../../core/is-not-found';
import { EventDetail } from '../../core/models';
import { SelfMonitoring } from '../../core/self-monitoring';
import { param, urlState } from '../../core/url-state';
import { EventLogs, eventLogs } from './event-logs';

export type EventProblem = 'none' | 'missing' | 'failed';

export interface EventViewing {
  readonly event: Signal<EventDetail | null>;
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

type Answer = { readonly event: EventDetail } | { readonly problem: EventProblem };

const NONE: Answer = { problem: 'none' };

export function eventViewing(issueId: Signal<number | null>): EventViewing {
  const api = inject(Api);
  const feedback = inject(Feedback);
  const filters = inject(GlobalFilters);
  const monitoring = inject(SelfMonitoring);
  const url = urlState({ event: param.string() });
  const named = url.select('event');

  const event = signal<EventDetail | null>(null);
  const problem = signal<EventProblem | null>(null);
  let followed: Target | null = null;
  let requests = 0;

  const noneFound = computed(() => {
    const where = environmentPhrase(filters.environments());
    return where ? `No events ${where}.` : 'This issue has no stored events.';
  });

  const isLatest = computed(() => {
    const shown = event();
    const environments = filters.environments();
    if (!shown || shown.next_event_id) return false;
    return environments.length === 0 || environments.includes(shown.environment);
  });

  const targetFor = (issue: number, eventId: string): Target => ({
    issueId: issue,
    eventId,
    environments: eventId === LATEST ? filters.environments() : [],
  });

  async function load(target: Target): Promise<Answer | null> {
    const request = ++requests;
    const isCurrent = () => request === requests && untracked(issueId) === target.issueId;
    if (!event()) problem.set(null);
    let eventId: string | undefined = target.eventId;
    if (eventId === LATEST) {
      try {
        const page = await firstValueFrom(
          api.issueEvents(target.issueId, [...target.environments]),
        );
        eventId = page.events[0]?.id;
      } catch {
        return isCurrent() ? { problem: 'failed' } : null;
      }
      if (!isCurrent()) return null;
    }
    const answer = eventId ? await fetchEvent(target.issueId, eventId) : NONE;
    return isCurrent() ? answer : null;
  }

  async function fetchEvent(issue: number, eventId: string): Promise<Answer> {
    let found: EventDetail;
    try {
      found = await firstValueFrom(api.event(eventId));
    } catch (error) {
      return { problem: isNotFound(error) ? 'missing' : 'failed' };
    }
    if (found.issue_id === issue) return { event: found };
    monitoring.log('warn', 'Event belongs to another Issue', {
      issue_id: issue,
      event_issue_id: found.issue_id,
    });
    return { problem: 'missing' };
  }

  function show(answer: Answer, keepShown: boolean): void {
    if ('event' in answer) {
      problem.set(null);
      event.set(answer.event);
    } else if (event() && keepShown) {
      feedback.error(complaint(answer.problem));
    } else {
      event.set(null);
      problem.set(answer.problem);
    }
  }

  function complaint(reason: EventProblem): string {
    if (reason === 'none') return noneFound();
    return reason === 'missing'
      ? 'That event isn’t stored any more.'
      : 'Couldn’t load that event. Try again.';
  }

  async function follow(target: Target): Promise<void> {
    const environmentChanged = followed?.eventId === LATEST && target.eventId === LATEST;
    followed = target;
    const answer = await load(target);
    if (answer) show(answer, !environmentChanged);
  }

  async function goTo(eventId: string): Promise<void> {
    const issue = issueId();
    if (issue === null) return;
    const target = targetFor(issue, eventId);
    const answer = await load(target);
    if (!answer) return;
    const leavesUrl = !('event' in answer) && event() !== null;
    show(answer, true);
    if (leavesUrl) return;
    followed = target;
    url.set({ event: eventId });
  }

  function clear(): void {
    requests++;
    followed = null;
    event.set(null);
    problem.set(null);
  }

  effect(() => {
    const issue = issueId();
    const target = issue === null ? null : targetFor(issue, named());
    untracked(() => {
      if (target?.issueId !== followed?.issueId) clear();
      if (target && JSON.stringify(target) !== JSON.stringify(followed)) void follow(target);
    });
  });
  inject(DestroyRef).onDestroy(() => requests++);

  return {
    event: event.asReadonly(),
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
