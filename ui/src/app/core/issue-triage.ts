import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Api } from './api';
import { Feedback, Outcome, UNDO_WINDOW_MS } from './feedback';
import { IssueDetail, IssueState } from './models';
import { SelfMonitoring } from './self-monitoring';

const UNRESOLVED: IssueState = { status: 'unresolved', drops_new_events: false };
const RESOLVED: IssueState = { status: 'resolved', drops_new_events: false };
const MUTED: IssueState = { status: 'muted', drops_new_events: false };
const DROPPING: IssueState = { status: 'muted', drops_new_events: true };

export interface TriageSubject extends IssueState {
  readonly id: number;
}

export type TriageAction = 'resolve' | 'mute';

export interface TriagePlan {
  readonly issues: readonly TriageSubject[];
  readonly target: IssueState;
  readonly outcome: Outcome;
}

export interface TriageChange {
  readonly issues: readonly IssueDetail[];
  readonly outcome: Outcome;
}

type TriageListener = (change: TriageChange) => void;

interface LastChange {
  readonly before: readonly TriageSubject[];
  readonly toast: string | number;
  readonly expiresAt: number;
}

interface Sent {
  readonly updated: readonly IssueDetail[];
  readonly failedIds: ReadonlySet<number>;
}

@Injectable({ providedIn: 'root' })
export class IssueTriage {
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  private readonly monitoring = inject(SelfMonitoring);
  private readonly listeners = new Set<TriageListener>();
  private readonly sending = signal(false);
  private last: LastChange | null = null;

  readonly pending = this.sending.asReadonly();

  onChanged(listener: TriageListener): void {
    this.listeners.add(listener);
    inject(DestroyRef).onDestroy(() => this.listeners.delete(listener));
  }

  plan(issues: readonly TriageSubject[], action: TriageAction): TriagePlan | null {
    return action === 'resolve' ? resolvePlan(issues) : mutePlan(issues);
  }

  async apply({ issues, target }: TriagePlan): Promise<void> {
    if (this.pending() || issues.length === 0) return;
    const { updated, failedIds } = await this.send(
      issues.map((issue) => ({ ...target, id: issue.id })),
    );
    if (failedIds.size > 0) {
      this.feedback.error(
        issues.length === 1
          ? 'Couldn’t change the issue’s status. Try again.'
          : `Couldn’t change the status of ${failedIds.size} of ${issues.length} issues. Try again.`,
      );
    }
    if (updated.length === 0) return;
    const before = issues.filter((issue) => !failedIds.has(issue.id));
    const outcome = statusOutcome(target, before);
    if (this.last) this.feedback.dismiss(this.last.toast);
    this.offerUndo(
      before,
      this.feedback.undoable(outcome, () => void this.undo()),
    );
    this.publish({ issues: updated, outcome });
  }

  setDropping(issue: TriageSubject, drops: boolean): Promise<void> {
    return this.apply(planFor([issue], drops ? DROPPING : MUTED));
  }

  canUndo(): boolean {
    return this.last !== null && Date.now() < this.last.expiresAt;
  }

  async undo(): Promise<void> {
    const last = this.last;
    if (!last || !this.canUndo() || this.pending()) return;
    this.last = null;
    this.feedback.dismiss(last.toast);
    const { updated, failedIds } = await this.send(last.before);
    if (failedIds.size > 0) {
      const message =
        last.before.length === 1
          ? 'Couldn’t undo the status change.'
          : `Couldn’t undo the status change of ${failedIds.size} of ${last.before.length} issues.`;
      this.offerUndo(
        last.before.filter((issue) => failedIds.has(issue.id)),
        this.feedback.error(message, { label: 'Undo', run: () => void this.undo() }),
      );
    }
    if (updated.length === 0) return;
    const outcome = undoneOutcome(updated.length);
    this.feedback.success(`${outcome.message} ${outcome.consequence}`);
    this.publish({ issues: updated, outcome });
  }

  private offerUndo(before: readonly TriageSubject[], toast: string | number): void {
    this.last = { before, toast, expiresAt: Date.now() + UNDO_WINDOW_MS };
  }

  private publish(change: TriageChange): void {
    for (const listener of this.listeners) listener(change);
  }

  private async send(targets: readonly TriageSubject[]): Promise<Sent> {
    this.sending.set(true);
    const results = await Promise.allSettled(
      targets.map(({ id, status, drops_new_events }) =>
        firstValueFrom(this.api.updateIssue(id, { status, drops_new_events })),
      ),
    );
    this.sending.set(false);
    const updated = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    const failedIds = new Set(
      targets.filter((_, index) => results[index].status === 'rejected').map(({ id }) => id),
    );
    this.monitoring.log('info', 'Issue status changed', {
      status: targets[0].status,
      drops_new_events: targets[0].drops_new_events,
      issues: updated.length,
      failed: failedIds.size,
    });
    return { updated, failedIds };
  }
}

function planFor(issues: readonly TriageSubject[], target: IssueState): TriagePlan {
  return { issues, target, outcome: statusOutcome(target, issues) };
}

function resolvePlan(issues: readonly TriageSubject[]): TriagePlan | null {
  const candidates = issues.filter((issue) => issue.status !== 'muted');
  if (candidates.length === 0) return null;
  const open = candidates.filter((issue) => issue.status !== 'resolved');
  return open.length === 0 ? planFor(candidates, UNRESOLVED) : planFor(open, RESOLVED);
}

function mutePlan(issues: readonly TriageSubject[]): TriagePlan | null {
  if (issues.length === 0) return null;
  const audible = issues.filter((issue) => issue.status !== 'muted');
  return audible.length === 0 ? planFor(issues, UNRESOLVED) : planFor(audible, MUTED);
}

function statusOutcome(target: IssueState, from: readonly IssueState[]): Outcome {
  const one = from.length === 1;
  const subject = one ? 'Issue' : `${from.length} issues`;
  const it = one ? 'It' : 'They';
  const itIs = one ? 'It’s' : 'They’re';
  const wasMuted = from.length > 0 && from.every((state) => state.status === 'muted');
  const wasDropping = from.some((state) => state.drops_new_events);
  switch (target.status) {
    case 'resolved':
      return {
        message: `${subject} resolved.`,
        consequence: one
          ? 'It reopens if a new event arrives.'
          : 'Each reopens if a new event arrives.',
      };
    case 'muted':
      if (target.drops_new_events) {
        return {
          message: `${subject} ${one ? 'drops' : 'drop'} new events.`,
          consequence: 'Outpost counts them but doesn’t store them.',
        };
      }
      if (wasMuted && from.every((state) => state.drops_new_events)) {
        return {
          message: `${subject} ${one ? 'stores' : 'store'} new events again.`,
          consequence: `${it} ${one ? 'stays' : 'stay'} muted.`,
        };
      }
      return {
        message: `${subject} muted.`,
        consequence: `New events are still stored. ${it} ${one ? 'stays' : 'stay'} out of Unresolved.`,
      };
    case 'unresolved':
      return {
        message: `${subject} ${wasMuted ? 'unmuted' : 'unresolved'}.`,
        consequence: `${wasDropping ? 'New events are stored again. ' : ''}${itIs} back in the unresolved list.`,
      };
  }
}

function undoneOutcome(count: number): Outcome {
  return {
    message: 'Status change undone.',
    consequence:
      count === 1 ? 'The issue is back as it was.' : `${count} issues are back as they were.`,
  };
}
