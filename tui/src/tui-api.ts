import type { Answer, HttpClient } from './net/http-client.js';
import { onOneLine, parseTelemetry } from './terminal-text.js';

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

  unresolvedIssues(signal?: AbortSignal): Promise<IssuePage> {
    return this.get('/api/tui/issues?status=unresolved', signal);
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
    if (answer.status === 403 && hasBearerChallenge(answer)) {
      throw new TokenRefused('This API Token does not have the telemetry:read Scope.');
    }
    return this.read(answer, notFound);
  }

  private async authorized(
    send: (headers: Readonly<Record<string, string>>) => Promise<Answer>,
  ): Promise<Answer> {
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

function unknownToken(): TokenRefused {
  return new TokenRefused(
    'Outpost does not know this API Token. It may have been revoked, or its owner deleted.',
  );
}

function asksForToken(answer: Answer): boolean {
  return answer.status === 401 && hasBearerChallenge(answer);
}

function hasBearerChallenge(answer: Answer): boolean {
  return !!answer.headers['www-authenticate']?.startsWith('Bearer');
}

function parsed(installation: string, answer: Answer): unknown {
  try {
    return parseTelemetry(answer.body);
  } catch {
    throw notAnInstallation(installation, answer);
  }
}

function unexpected(installation: string, answer: Answer): UnexpectedAnswer {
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

function notAnInstallation(installation: string, { route }: Answer): UnexpectedAnswer {
  return new UnexpectedAnswer(
    `${installation} answered, but not like an Outpost this program can use. Check the URL, or upgrade that Outpost. Connected ${route}.`,
  );
}
