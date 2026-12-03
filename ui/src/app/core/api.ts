import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { API_BASE } from './api-base';
import {
  ApiToken,
  AppUser,
  CreatedInvitation,
  CreatedPasswordReset,
  DataRetentionSetting,
  EventDetail,
  EventPage,
  IssueDetail,
  LogFilters,
  LogPage,
  NotificationChannel,
  NotificationChannelInput,
  NotificationHistoryEntry,
  NotificationTestResult,
  Project,
  ProjectKey,
  SessionUser,
  TokenScope,
  TraceDetail,
  UptimeFailedCheckPage,
  UptimeIncidentHistory,
  UptimeMonitor,
  UptimeMonitorOverview,
  UptimeTestResult,
} from './models';
import { QueryParams, toQueryParams } from './query-params';

function httpParams(params: QueryParams): HttpParams {
  return new HttpParams({ fromObject: params });
}

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private readonly base = API_BASE;

  login(email: string, password: string): Observable<SessionUser> {
    return this.http.post<SessionUser>(`${this.base}/auth/login`, { email, password });
  }

  logout(): Observable<void> {
    return this.http.post<void>(`${this.base}/auth/logout`, {});
  }

  redeemInvitation(secret: string, email: string, password: string): Observable<SessionUser> {
    return this.http.post<SessionUser>(`${this.base}/auth/invitation/redeem`, {
      secret,
      email,
      password,
    });
  }

  redeemPasswordReset(secret: string, password: string): Observable<SessionUser> {
    return this.http.post<SessionUser>(`${this.base}/auth/reset/redeem`, { secret, password });
  }

  me(): Observable<SessionUser> {
    return this.http.get<SessionUser>(`${this.base}/auth/me`);
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http.post<void>(`${this.base}/auth/password`, {
      current_password: currentPassword,
      new_password: newPassword,
    });
  }

  issue(id: number): Observable<IssueDetail> {
    return this.http.get<IssueDetail>(`${this.base}/issues/${id}`);
  }

  updateIssueStatus(id: number, status: 'resolved' | 'unresolved'): Observable<IssueDetail> {
    return this.http.patch<IssueDetail>(`${this.base}/issues/${id}`, { status });
  }

  issueEvents(id: number, environment: string[], cursor?: string): Observable<EventPage> {
    let params = new HttpParams();
    for (const env of environment) params = params.append('environment', env);
    if (cursor) params = params.set('cursor', cursor);
    return this.http.get<EventPage>(`${this.base}/issues/${id}/events`, { params });
  }

  event(id: string): Observable<EventDetail> {
    return this.http.get<EventDetail>(`${this.base}/events/${id}`);
  }

  logs(filters: LogFilters): Observable<LogPage> {
    return this.http.get<LogPage>(`${this.base}/logs`, {
      params: httpParams(toQueryParams<LogFilters>(filters)),
    });
  }

  logTailUrl(filters: LogFilters): string {
    const params = httpParams(toQueryParams<LogFilters>(filters)).set('live', 'true');
    return `${this.base}/logs?${params.toString()}`;
  }

  trace(traceId: string): Observable<TraceDetail> {
    return this.http.get<TraceDetail>(`${this.base}/traces/${encodeURIComponent(traceId)}`);
  }

  projects(): Observable<Project[]> {
    return this.http.get<Project[]>(`${this.base}/projects`);
  }

  createProject(slug: string, name: string, platform: string | null): Observable<Project> {
    return this.http.post<Project>(`${this.base}/projects`, { slug, name, platform });
  }

  renameProject(projectId: number, name: string): Observable<Project> {
    return this.http.patch<Project>(`${this.base}/projects/${projectId}`, { name });
  }

  projectKeys(projectId: number): Observable<ProjectKey[]> {
    return this.http.get<ProjectKey[]>(`${this.base}/projects/${projectId}/keys`);
  }

  createProjectKey(projectId: number): Observable<ProjectKey> {
    return this.http.post<ProjectKey>(`${this.base}/projects/${projectId}/keys`, {});
  }

  setKeyActive(projectId: number, keyId: number, isActive: boolean): Observable<ProjectKey> {
    return this.http.patch<ProjectKey>(`${this.base}/projects/${projectId}/keys/${keyId}`, {
      is_active: isActive,
    });
  }

  tokens(): Observable<ApiToken[]> {
    return this.http.get<ApiToken[]>(`${this.base}/tokens`);
  }

  createToken(body: {
    name: string;
    scopes: TokenScope[];
    personal: boolean;
    expires_in_days: number | null;
  }): Observable<ApiToken> {
    return this.http.post<ApiToken>(`${this.base}/tokens`, body);
  }

  deleteToken(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/tokens/${id}`);
  }

  uptimeMonitors(): Observable<UptimeMonitor[]> {
    return this.http.get<UptimeMonitor[]>(`${this.base}/uptime/monitors`);
  }

  createUptimeMonitor(body: {
    project_id: number;
    environment: string;
    url: string;
    interval_seconds: number;
    timeout_seconds: number;
  }): Observable<UptimeMonitor> {
    return this.http.post<UptimeMonitor>(`${this.base}/uptime/monitors`, body);
  }

  updateUptimeMonitor(
    id: number,
    body: {
      project_id: number;
      environment: string;
      url: string;
      interval_seconds: number;
      timeout_seconds: number;
    },
  ): Observable<UptimeMonitor> {
    return this.http.patch<UptimeMonitor>(`${this.base}/uptime/monitors/${id}`, body);
  }

  deleteUptimeMonitor(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/uptime/monitors/${id}`);
  }

  testUptimeMonitor(url: string, timeoutSeconds: number): Observable<UptimeTestResult> {
    return this.http.post<UptimeTestResult>(`${this.base}/uptime/monitors/test`, {
      url,
      timeout_seconds: timeoutSeconds,
    });
  }

  uptimeMonitorOverview(id: number): Observable<UptimeMonitorOverview> {
    return this.http.get<UptimeMonitorOverview>(`${this.base}/uptime/monitors/${id}/overview`);
  }

  uptimeIncidents(id: number, day: string | null): Observable<UptimeIncidentHistory> {
    const params = day ? new HttpParams().set('day', day) : undefined;
    return this.http.get<UptimeIncidentHistory>(`${this.base}/uptime/monitors/${id}/incidents`, {
      params,
    });
  }

  uptimeFailedChecks(
    id: number,
    filter: { day?: string | null; incidentId?: number; cursor?: string | null },
  ): Observable<UptimeFailedCheckPage> {
    let params = new HttpParams();
    if (filter.day) params = params.set('day', filter.day);
    if (filter.incidentId !== undefined) params = params.set('incident_id', filter.incidentId);
    if (filter.cursor) params = params.set('cursor', filter.cursor);
    return this.http.get<UptimeFailedCheckPage>(
      `${this.base}/uptime/monitors/${id}/failed-checks`,
      {
        params,
      },
    );
  }

  notificationChannels(): Observable<NotificationChannel[]> {
    return this.http.get<NotificationChannel[]>(`${this.base}/notifications/channels`);
  }

  createNotificationChannel(body: NotificationChannelInput): Observable<NotificationChannel> {
    return this.http.post<NotificationChannel>(`${this.base}/notifications/channels`, body);
  }

  updateNotificationChannel(
    id: number,
    body: NotificationChannelInput,
  ): Observable<NotificationChannel> {
    return this.http.patch<NotificationChannel>(`${this.base}/notifications/channels/${id}`, body);
  }

  deleteNotificationChannel(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/notifications/channels/${id}`);
  }

  testNotificationChannel(id: number): Observable<NotificationTestResult> {
    return this.http.post<NotificationTestResult>(
      `${this.base}/notifications/channels/${id}/test`,
      {},
    );
  }

  notificationChannelHistory(id: number): Observable<NotificationHistoryEntry[]> {
    return this.http.get<NotificationHistoryEntry[]>(
      `${this.base}/notifications/channels/${id}/history`,
    );
  }

  users(): Observable<AppUser[]> {
    return this.http.get<AppUser[]>(`${this.base}/users`);
  }

  createInvitation(role: string, note: string | null): Observable<CreatedInvitation> {
    return this.http.post<CreatedInvitation>(`${this.base}/invitations`, { role, note });
  }

  revokeInvitation(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/invitations/${id}`);
  }

  createPasswordReset(userId: number): Observable<CreatedPasswordReset> {
    return this.http.post<CreatedPasswordReset>(`${this.base}/users/${userId}/password-reset`, {});
  }

  revokePasswordReset(userId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/users/${userId}/password-reset`);
  }

  deleteUser(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/users/${id}`);
  }

  dataRetention(): Observable<DataRetentionSetting> {
    return this.http.get<DataRetentionSetting>(`${this.base}/settings/data-retention`);
  }

  updateDataRetention(setting: DataRetentionSetting): Observable<DataRetentionSetting> {
    return this.http.put<DataRetentionSetting>(`${this.base}/settings/data-retention`, setting);
  }
}
