import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Api } from './api';
import { Feedback, Outcome, UNDO_WINDOW_MS } from './feedback';
import { IssueDetail, IssueState } from './models';
import { SelfMonitoring } from './self-monitoring';

export const UNRESOLVED: IssueState = { status: 'unresolved', drops_new_events: false };
export const RESOLVED: IssueState = { status: 'resolved', drops_new_events: false };
export const MUTED: IssueState = { status: 'muted', drops_new_events: false };
export const DROPPING: IssueState = { status: 'muted', drops_new_events: true };

export interface StatusSubject extends IssueState {
  readonly id: number;
}

type OnUpdated = (updated: readonly IssueDetail[]) => void;

interface LastChange {
  readonly before: readonly StatusSubject[];
  readonly onUpdated: OnUpdated;
  readonly toast: string | number;
  readonly expiresAt: number;
}

@Injectable({ providedIn: 'root' })
export class IssueStatusChanges {
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  private readonly monitoring = inject(SelfMonitoring);
  private last: LastChange | null = null;

  readonly pending = signal(false);

  async change(
    issues: readonly StatusSubject[],
    target: IssueState,
    onUpdated: OnUpdated,
  ): Promise<Outcome | null> {
    if (this.pending() || issues.length === 0) return null;
    const updated = await this.apply(
      issues.map((issue) => ({ ...target, id: issue.id })),
      onUpdated,
    );
    if (updated.length === 0) return null;
    const changedIds = new Set(updated.map((issue) => issue.id));
    const before = issues.filter((issue) => changedIds.has(issue.id));
    const outcome = statusOutcome(target, before);
    const toast = this.feedback.undoable(outcome, () => void this.undo());
    this.last = { before, onUpdated, toast, expiresAt: Date.now() + UNDO_WINDOW_MS };
    return outcome;
  }

  canUndo(): boolean {
    return this.last !== null && Date.now() < this.last.expiresAt;
  }

  async undo(): Promise<Outcome | null> {
    const last = this.last;
    if (!last || !this.canUndo() || this.pending()) return null;
    this.last = null;
    this.feedback.dismiss(last.toast);
    const updated = await this.apply(last.before, last.onUpdated);
    if (updated.length === 0) return null;
    const outcome = undoneOutcome(updated.length);
    this.feedback.success(`${outcome.message} ${outcome.consequence}`);
    return outcome;
  }

  private async apply(
    targets: readonly StatusSubject[],
    onUpdated: OnUpdated,
  ): Promise<IssueDetail[]> {
    this.pending.set(true);
    const results = await Promise.allSettled(
      targets.map(({ id, status, drops_new_events }) =>
        firstValueFrom(this.api.updateIssue(id, { status, drops_new_events })),
      ),
    );
    this.pending.set(false);
    const updated = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    this.monitoring.log('info', 'Issue status changed', {
      status: targets[0].status,
      drops_new_events: targets[0].drops_new_events,
      issues: updated.length,
      failed: targets.length - updated.length,
    });
    if (updated.length < targets.length) {
      this.feedback.error(
        targets.length === 1
          ? 'Couldn’t change the issue’s status. Try again.'
          : `Couldn’t change the status of ${targets.length - updated.length} of ${targets.length} issues. Try again.`,
      );
    }
    if (updated.length > 0) onUpdated(updated);
    return updated;
  }
}

export function statusOutcome(target: IssueState, from: readonly IssueState[]): Outcome {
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
