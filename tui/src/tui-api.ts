import { filterParams, type Filter, type Param } from './filter.js';
import { levelsFrom, type LowestLevel } from './log-level.js';
import type { Answer, AnswerHead, HttpClient } from './net/http-client.js';
import { eventData } from './net/server-sent-events.js';
import { onOneLine, parseTelemetry } from './terminal-text.js';
import { NEEDS_OUTPOST } from './versions.js';

export interface Project {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
}

export interface Issue {
  readonly id: number;
  readonly project_id: number;
  readonly title: string;
  readonly level: string;
  readonly event_count: number;
  readonly last_seen: string;
}

export interface IssuePage {
  readonly issues: readonly Issue[];
  readonly has_more: boolean;
  readonly can_change_status?: boolean;
  readonly newest_issue_id: number;
}

export interface EnvironmentNames {
  readonly shared: readonly string[];
  readonly existing: readonly string[];
}

export interface LogRecord {
  readonly id: string;
  readonly project_id: number;
  readonly environment: string;
  readonly release: string | null;
  readonly timestamp: string;
  readonly trace_id: string | null;
  readonly level: string;
  readonly body: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly size: number;
}

export interface LogQuery {
  readonly filter: Filter;
  readonly lowestLevel: LowestLevel;
  readonly text: string;
}

export interface RecentLogs {
  readonly oldestFirst: readonly LogRecord[];
  readonly hasMore: boolean;
}

export type IssueStatus = 'unresolved' | 'resolved' | 'muted';

export interface Frame {
  readonly file: string | null;
  readonly line: number | null;
}

export interface IssuePeek {
  readonly id: number;
  readonly message: string;
  readonly culprit: string | null;
  readonly event_count: number;
  readonly users_affected: number;
  readonly first_seen: string;
  readonly last_seen: string;
  readonly environments: readonly string[];
  readonly release: string | null;
  readonly trace_id: string | null;
  readonly in_app_frames: readonly Frame[];
}

export class TokenRefused extends Error {}

export class UnexpectedAnswer extends Error {}

const VERSION = '/api/tui/outpost-version';
const ISSUE_GONE = 'Outpost no longer has this Issue.';

export class TuiApi {
  constructor(
    private readonly http: HttpClient,
    private readonly installation: string,
    private readonly token: string,
  ) {}

  async version(signal?: AbortSignal): Promise<string> {
    const { outpost_version } = await this.get<{ outpost_version: string }>(VERSION, signal);
    return outpost_version;
  }

  projects(signal?: AbortSignal): Promise<readonly Project[]> {
    return this.get('/api/tui/projects', signal);
  }

  environments(projectIds: readonly number[], signal?: AbortSignal): Promise<EnvironmentNames> {
    const projects = projectIds.map((id): Param => ['project', String(id)]);
    return this.get(withParams('/api/tui/environments', projects), signal);
  }

  unresolvedIssues(filter: Filter, signal?: AbortSignal): Promise<IssuePage> {
    const params: Param[] = [['status', 'unresolved'], ...filterParams(filter)];
    return this.get(withParams('/api/tui/issues', params), signal);
  }

  async recentLogs(query: LogQuery, signal?: AbortSignal): Promise<RecentLogs> {
    const page = await this.get<{ logs: readonly LogRecord[]; has_more: boolean }>(
      withParams('/api/tui/logs', logParams(query)),
      signal,
    );
    return {
      oldestFirst: page.logs
        .map((record) => ({ ...record, size: JSON.stringify(record).length }))
        .reverse(),
      hasMore: page.has_more,
    };
  }

  async tailLogs(
    query: LogQuery,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<readonly LogRecord[]>> {
    const path = withParams('/api/tui/logs', [['live', 'true'], ...logParams(query)]);
    const answer = await this.authorized((headers) =>
      this.http.stream(
        new URL(`${this.installation}${path}`),
        { ...headers, accept: 'text/event-stream' },
        signal,
      ),
    );
    if (answer.status !== 200 || !answer.headers['content-type']?.startsWith('text/event-stream')) {
      answer.body.destroy();
      throw scopeMissing(answer) ?? unexpected(this.installation, answer);
    }
    return logRecords(answer.body.setEncoding('utf8'));
  }

  peek(issueId: number, signal?: AbortSignal): Promise<IssuePeek> {
    return this.get(`/api/tui/issues/${issueId}`, signal, ISSUE_GONE);
  }

  async changeStatus(
    issueId: number,
    status: IssueStatus,
    signal?: AbortSignal,
  ): Promise<IssueStatus> {
    const answer = await this.authorized((headers) =>
      this.http.patch(
        new URL(`${this.installation}/api/tui/issues/${issueId}`),
        headers,
        { status },
        signal,
      ),
    );
    if (answer.status === 403 && hasBearerChallenge(answer)) {
      throw new Error('This API Token does not have the issues:write Scope.');
    }
    return this.read<{ previous_status: IssueStatus }>(answer, ISSUE_GONE).previous_status;
  }

  private async get<T>(path: string, signal?: AbortSignal, notFound?: string): Promise<T> {
    const answer = await this.authorized((headers) =>
      this.http.get(new URL(`${this.installation}${path}`), headers, signal),
    );
    const refusal = scopeMissing(answer);
    if (refusal) {
      throw refusal;
    }
    return this.read(answer, notFound);
  }

  private async authorized<A extends AnswerHead>(
    send: (headers: Readonly<Record<string, string>>) => Promise<A>,
  ): Promise<A> {
    if (!/^[\x21-\x7e]+$/.test(this.token)) {
      throw unknownToken();
    }
    const answer = await send({
      accept: 'application/json',
      authorization: `Bearer ${this.token}`,
    });
    if (asksForToken(answer)) {
      throw answer.headers['www-authenticate']?.includes('expired')
        ? new TokenRefused('This API Token has expired. Create a new one.')
        : unknownToken();
    }
    return answer;
  }

  private read<T>(answer: Answer, notFound?: string): T {
    if (answer.status === 404 && notFound) {
      throw new Error(notFound);
    }
    if (answer.status !== 200) {
      throw unexpected(this.installation, answer);
    }
    return parsed(this.installation, answer) as T;
  }
}

export async function checkInstallation(
  http: HttpClient,
  installation: string,
  signal?: AbortSignal,
): Promise<void> {
  const answer = await http.get(new URL(`${installation}${VERSION}`), {}, signal);
  if (!asksForToken(answer)) {
    throw unexpected(installation, answer);
  }
}

async function* logRecords(chunks: AsyncIterable<string>): AsyncGenerator<readonly LogRecord[]> {
  for await (const events of eventData(chunks)) {
    yield events.map((data) => ({ ...(parseTelemetry(data) as LogRecord), size: data.length }));
  }
}

export function logParams({ filter, lowestLevel, text }: LogQuery): Param[] {
  return [
    ...filterParams(filter),
    ...levelsFrom(lowestLevel).map((level): Param => ['level', level]),
    ...(text ? [['query', text] satisfies Param] : []),
  ];
}

export function withParams(path: string, params: readonly Param[]): string {
  return params.length ? `${path}?${new URLSearchParams([...params])}` : path;
}

function scopeMissing(answer: AnswerHead): TokenRefused | undefined {
  return answer.status === 403 && hasBearerChallenge(answer)
    ? new TokenRefused('This API Token does not have the telemetry:read Scope.')
    : undefined;
}

function unknownToken(): TokenRefused {
  return new TokenRefused(
    'Outpost does not know this API Token. It may have been revoked, or its owner deleted.',
  );
}

function asksForToken(answer: AnswerHead): boolean {
  return answer.status === 401 && hasBearerChallenge(answer);
}

function hasBearerChallenge(answer: AnswerHead): boolean {
  return !!answer.headers['www-authenticate']?.startsWith('Bearer');
}

function parsed(installation: string, answer: Answer): unknown {
  try {
    return parseTelemetry(answer.body);
  } catch {
    throw notAnInstallation(installation, answer);
  }
}

function unexpected(installation: string, answer: AnswerHead): UnexpectedAnswer {
  const { status, headers, route } = answer;
  if (status >= 300 && status < 400 && headers.location) {
    return new UnexpectedAnswer(
      `${installation} redirects to ${onOneLine(headers.location)}. Use the URL Outpost itself has.`,
    );
  }
  return status === 403 || status >= 500
    ? new UnexpectedAnswer(
        `${installation} answered with an error (${status}). Connected ${route}.`,
      )
    : notAnInstallation(installation, answer);
}

function notAnInstallation(installation: string, { route }: AnswerHead): UnexpectedAnswer {
  return new UnexpectedAnswer(
    `${installation} answered, but not like an Outpost this program can use. Check the URL. If it is an Outpost, upgrade it: ${NEEDS_OUTPOST}. Connected ${route}.`,
  );
}
