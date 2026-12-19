import { Params } from '@angular/router';

import { UptimeIncidentEntry, UptimeMonitorOverview } from '../../core/models';
import { TimeWindow, WINDOW_PARAM, shortestRangeSince } from '../../core/time-window';

const MIN_LEAD_MS = 5 * 60_000;

const FAILURES_TO_OPEN = 3;

export function firstFailure(incident: UptimeIncidentEntry): string | null {
  const first = incident.first_failed_at;
  return first !== null && Date.parse(first) <= Date.parse(incident.opened_at) ? first : null;
}

function incidentWindow(incident: UptimeIncidentEntry, intervalSeconds: number): TimeWindow {
  const first = firstFailure(incident);
  const intervals = first === null ? FAILURES_TO_OPEN : 1;
  const lead = Math.max(MIN_LEAD_MS, intervals * intervalSeconds * 1000);
  return {
    from: new Date(Date.parse(first ?? incident.opened_at) - lead).toISOString(),
    to: incident.closed_at && new Date(incident.closed_at).toISOString(),
  };
}

export function incidentScope(
  incident: UptimeIncidentEntry,
  monitor: UptimeMonitorOverview,
  now: number,
): Params {
  const window = incidentWindow(incident, monitor.interval_seconds);
  return {
    project: [monitor.project_id],
    environment: [monitor.environment],
    range: shortestRangeSince(window.from, now),
    window: WINDOW_PARAM.format(window),
  };
}
