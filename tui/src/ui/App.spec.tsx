import type { IncomingMessage, ServerResponse } from 'node:http';
import { json } from 'node:stream/consumers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EVERYTHING, type Filter } from '../filter.js';
import { trustNodeAndOperatingSystem } from '../net/certificates.js';
import { HttpClient } from '../net/http-client.js';
import type { FiltersByInstallation } from '../remembered-filters.js';
import type { SignIn, StartingPoint } from '../sign-in.js';
import { httpServer } from '../testing/servers.js';
import { openTerminal, type Terminal } from '../testing/terminal.js';
import type { Issue, IssuePeek, IssueStatus, LogRecord, Project } from '../tui-api.js';
import { App } from './App.js';
import { ColorEnabled } from './color.js';

const TOKEN = 'outpost_good';
const DOWN = '\x1b[B';
const UP = '\x1b[A';
const ESCAPE = '\x1b';

const outpost = {
  issues: [] as Issue[],
  hasMore: false,
  expired: new Set<string>(),
  failWith: undefined as number | undefined,
  mayChangeStatus: true,
  peeks: new Map<number, Partial<IssuePeek>>(),
  statuses: new Map<number, IssueStatus>(),
  changes: [] as string[],
  refuseChangesWith: undefined as number | undefined,
  answerIsLost: false,
  beforeChange: () => Promise.resolve(),
  projects: [] as Project[],
  environmentNames: new Map<number, string[]>(),
  newestIssueId: 0,
  logs: [] as LogRecord[],
  hasMoreLogs: false,
  beforeRecentLogs: () => Promise.resolve(),
  tails: new Set<ServerResponse>(),
  requests: [] as string[],
  version: '1.2.3',
};

const NO_BROWSER_URL = 'Open this in a browser:';

let url: string;
let saved: SignIn[];
let opened: string[];
let hasBrowser: boolean;
let whileOpening: () => Promise<void>;
let savedFilters: FiltersByInstallation[];
let titles: number[];
let alerts: number[];

function issue(id: number, title: string, more: Partial<Issue> = {}): Issue {
  return {
    id,
    project_id: 1,
    title,
    level: 'error',
    event_count: 1_234,
    last_seen: new Date(Date.now() - 180_000 - id * 100).toISOString(),
    ...more,
  };
}

function peekOf(id: number): IssuePeek {
  return {
    id,
    message: `message of ${id}`,
    culprit: null,
    event_count: 1,
    users_affected: 0,
    first_seen: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    last_seen: new Date(Date.now() - 180_000).toISOString(),
    environments: [],
    release: null,
    trace_id: null,
    in_app_frames: [],
    ...outpost.peeks.get(id),
  };
}

async function changeStatus(
  id: number,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { status } = (await json(request)) as { status: IssueStatus };
  outpost.changes.push(`${id} ${status}`);
  await outpost.beforeChange();
  if (outpost.refuseChangesWith) {
    response.writeHead(outpost.refuseChangesWith).end();
    return;
  }
  const previous_status = outpost.statuses.get(id) ?? 'unresolved';
  outpost.statuses.set(id, status);
  if (outpost.answerIsLost) {
    response.destroy();
    return;
  }
  response.end(JSON.stringify({ status, previous_status }));
}

function logRecord(id: string, body: string, more: Partial<LogRecord> = {}): LogRecord {
  return {
    id,
    project_id: 1,
    environment: 'production',
    release: null,
    timestamp: new Date().toISOString(),
    trace_id: null,
    level: 'warn',
    body,
    attributes: {},
    size: 0,
    ...more,
  };
}

function arrive(...records: LogRecord[]): void {
  outpost.logs.push(...records);
  for (const tail of outpost.tails) {
    tail.write(records.map((record) => `data:${JSON.stringify(record)}\n\n`).join(''));
  }
}

async function answerLogs(params: URLSearchParams, response: ServerResponse): Promise<void> {
  if (params.get('live')) {
    response.writeHead(200, { 'content-type': 'text/event-stream' }).write(':connected\n\n');
    outpost.tails.add(response);
    response.on('close', () => outpost.tails.delete(response));
    return;
  }
  await outpost.beforeRecentLogs();
  const logs = outpost.logs.slice(-100).reverse();
  response.end(JSON.stringify({ logs, has_more: outpost.hasMoreLogs }));
}

function environmentsOf(projectIds: readonly number[]) {
  const perProject = [...outpost.environmentNames]
    .filter(([id]) => projectIds.length === 0 || projectIds.includes(id))
    .map(([, names]) => names);
  const existing = [...new Set(perProject.flat())];
  return {
    existing,
    shared: existing.filter((name) => perProject.every((names) => names.includes(name))),
  };
}

function lastRequest(path: string, live = false): string | undefined {
  return outpost.requests
    .filter((url) => url.startsWith(`/api/tui/${path}?`) && url.includes('live=true') === live)
    .at(-1);
}

function answer(request: IncomingMessage, response: ServerResponse): void {
  const { pathname, searchParams } = new URL(request.url ?? '', 'http://outpost.test');
  outpost.requests.push(request.url ?? '');
  const issueId = Number(/^\/api\/tui\/issues\/(\d+)$/.exec(request.url ?? '')?.[1]);
  const token = request.headers.authorization?.replace('Bearer ', '');
  if (outpost.failWith) {
    response.writeHead(outpost.failWith).end();
  } else if (token && outpost.expired.has(token)) {
    response
      .writeHead(401, { 'www-authenticate': 'Bearer error_description="The access token expired"' })
      .end();
  } else if (token !== TOKEN) {
    response.writeHead(401, { 'www-authenticate': 'Bearer' }).end();
  } else if (issueId && request.method === 'PATCH') {
    void changeStatus(issueId, request, response);
  } else if (issueId) {
    response.end(JSON.stringify(peekOf(issueId)));
  } else if (pathname === '/api/tui/projects') {
    response.end(JSON.stringify(outpost.projects));
  } else if (pathname === '/api/tui/environments') {
    response.end(JSON.stringify(environmentsOf(searchParams.getAll('project').map(Number))));
  } else if (pathname === '/api/tui/logs') {
    void answerLogs(searchParams, response);
  } else if (pathname === '/api/tui/issues' && searchParams.get('status') === 'unresolved') {
    const projects = searchParams.getAll('project').map(Number);
    response.end(
      JSON.stringify({
        issues: outpost.issues.filter(
          ({ id, project_id }) =>
            (outpost.statuses.get(id) ?? 'unresolved') === 'unresolved' &&
            (projects.length === 0 || projects.includes(project_id)),
        ),
        has_more: outpost.hasMore,
        can_change_status: outpost.mayChangeStatus,
        newest_issue_id: Math.max(outpost.newestIssueId, ...outpost.issues.map(({ id }) => id)),
      }),
    );
  } else {
    response.end(JSON.stringify({ outpost_version: outpost.version }));
  }
}

function open(
  start: StartingPoint,
  options: {
    fromVariable?: boolean;
    version?: string;
    color?: boolean;
    save?: (signIn: SignIn) => Promise<void>;
    columns?: number;
    rows?: number;
    refreshEveryMs?: number;
    filters?: FiltersByInstallation;
    saveFilter?: (installation: string, filter: Filter) => Promise<void>;
  } = {},
): Terminal {
  return openTerminal(
    <ColorEnabled value={options.color ?? true}>
      <App
        version={options.version ?? '1.2.3'}
        start={start}
        tokenComesFromVariable={options.fromVariable ?? false}
        http={new HttpClient({ env: {}, trust: trustNodeAndOperatingSystem(() => []) })}
        save={options.save ?? ((signIn) => Promise.resolve(void saved.push(signIn)))}
        filters={options.filters ?? {}}
        saveFilter={
          options.saveFilter ??
          ((installation, filter) =>
            Promise.resolve(void savedFilters.push({ [installation]: filter })))
        }
        attention={{
          showUnseen: (newIssues) => titles.push(newIssues),
          alert: (newIssues) => alerts.push(newIssues),
        }}
        openInBrowser={(page) => {
          if (hasBrowser) {
            opened.push(page);
          }
          return whileOpening().then(() => hasBrowser);
        }}
        refreshEveryMs={options.refreshEveryMs ?? 100}
      />
    </ColorEnabled>,
    options,
  );
}

function holdChanges(): () => void {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  outpost.beforeChange = () => held;
  return () => release?.();
}

function selectedLine(terminal: Terminal): string | undefined {
  return terminal
    .frame()
    .split('\n')
    .find((line) => line.startsWith('›'));
}

beforeEach(async () => {
  Object.assign(outpost, {
    issues: [issue(1, 'Checkout failed'), issue(2, 'Cart is empty'), issue(3, 'Timeout')],
    hasMore: false,
    expired: new Set(),
    failWith: undefined,
    mayChangeStatus: true,
    peeks: new Map(),
    statuses: new Map(),
    changes: [],
    refuseChangesWith: undefined,
    answerIsLost: false,
    beforeChange: () => Promise.resolve(),
    projects: [{ id: 1, slug: 'shop', name: 'Shop API' }],
    environmentNames: new Map(),
    newestIssueId: 0,
    logs: [],
    hasMoreLogs: false,
    beforeRecentLogs: () => Promise.resolve(),
    tails: new Set(),
    requests: [],
    version: '1.2.3',
  });
  savedFilters = [];
  titles = [];
  alerts = [];
  saved = [];
  opened = [];
  hasBrowser = true;
  whileOpening = () => Promise.resolve();
  url = (await httpServer(answer)).origin;
});

describe('signing in', () => {
  it('asks for the URL and a token, saves them and shows the Issues', async () => {
    const terminal = open({});
    await terminal.shows('Which Outpost do you want to watch?');

    await terminal.press(url);
    await terminal.press('\r');
    await terminal.shows(`${url}/settings/api-tokens?preset=tui`);
    expect(saved).toEqual([]);
    await terminal.press(`\x1b[200~ ${TOKEN}\n\x1b[201~`);
    expect(terminal.frame()).toContain(`API Token: ${'•'.repeat(TOKEN.length)}`);
    expect(terminal.frame()).not.toContain(TOKEN);
    await terminal.press('\r');

    await terminal.shows('Checkout failed');
    expect(saved).toEqual([{ url, token: TOKEN }]);
  });

  it('asks only for the URL when OUTPOST_TOKEN is set, and does not save that token', async () => {
    const terminal = open({ token: TOKEN }, { fromVariable: true });

    await terminal.press(url);
    await terminal.press('\r');

    await terminal.shows('Checkout failed');
    expect(saved).toEqual([{ url }]);
  });

  it('opens the token page on request', async () => {
    const terminal = open({ url });

    await terminal.press('\r');

    expect(opened).toEqual([`${url}/settings/api-tokens?preset=tui`]);
  });

  it('keeps a refused token out of the file and says why', async () => {
    const terminal = open({ url });

    await terminal.press('outpost_wrong');
    await terminal.press('\r');

    await terminal.shows('Outpost does not know this API Token.');
    expect(saved).toEqual([]);
  });

  it('stays on the URL when nothing like Outpost answers there', async () => {
    const other = await httpServer((_, response) => response.end('<html>'));
    const terminal = open({});

    await terminal.press('ftp://outpost.test');
    await terminal.press('\r');
    await terminal.shows('That is not a URL.');
    await terminal.press('\x15');
    await terminal.press(other.origin);
    await terminal.press('\r');

    await terminal.shows('not like an Outpost this program can use');
    expect(terminal.frame()).toContain('Which Outpost do you want to watch?');
  });

  it('goes back to the URL with Escape', async () => {
    const terminal = open({ url });

    await terminal.press(ESCAPE);

    await terminal.shows('Which Outpost do you want to watch?');
  });

  it('says when the sign-in could not be saved', async () => {
    const terminal = open({ url }, { save: () => Promise.reject(new Error('disk is full')) });

    await terminal.press(TOKEN);
    await terminal.press('\r');

    await terminal.shows('disk is full');
  });

  it('returns to the token step when the token expires while watching', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    outpost.expired.add(TOKEN);

    await terminal.shows('This API Token has expired.');
    expect(terminal.frame()).toContain('Paste an API Token');
    expect(terminal.frame()).not.toContain('OUTPOST_TOKEN');
  });

  it('points at OUTPOST_TOKEN when that is the refused one', async () => {
    const terminal = open({ url, token: 'outpost_revoked' }, { fromVariable: true });

    await terminal.shows('may have been revoked');
    await terminal.shows('from OUTPOST_TOKEN');
  });
});

describe('an Outpost of another version', () => {
  const ending = (terminal: Terminal) =>
    terminal.exited().then(
      () => 'quit',
      (error: Error) => error.message,
    );

  it('stops when Outpost is too old and names the command that installs the matching TUI', async () => {
    outpost.version = '1.2.3';

    expect(await ending(open({ url, token: TOKEN }, { version: '1.4.0' }))).toBe(
      `${url} runs Outpost 1.2.3, which is too old for this Outpost TUI (1.4.0). Install the matching one:\n\n  npm install -g @skolldev/outpost@1.2`,
    );
  });

  it('stops after signing in, with the sign-in saved for the matching TUI', async () => {
    const terminal = open({ url }, { version: '1.4.0' });

    const ended = ending(terminal);
    await terminal.press(TOKEN);
    await terminal.press('\r');

    expect(await ended).toContain('npm install -g @skolldev/outpost@1.2');
    expect(saved).toEqual([{ url, token: TOKEN }]);
  });

  it('still stops when Outpost could not be reached at first', async () => {
    outpost.failWith = 503;
    const terminal = open({ url, token: TOKEN }, { version: '1.4.0' });
    const ended = ending(terminal);
    await terminal.shows('answered with an error (503)');

    outpost.failWith = undefined;

    expect(await ended).toContain('too old for this Outpost TUI');
  });

  it('keeps working when Outpost is newer', async () => {
    outpost.version = '2.0.0';
    const terminal = open({ url, token: TOKEN }, { version: '1.4.0' });

    await terminal.shows('Checkout failed');
    await expect.poll(() => outpost.requests).toContain('/api/tui/outpost-version');
    await terminal.press('q');

    expect(await ending(terminal)).toBe('quit');
  });
});

describe('the Issue list', () => {
  it('shows title, level as a word, Project, event count and last seen', async () => {
    const terminal = open({ url, token: TOKEN });

    await terminal.shows('3 unresolved Issues');
    expect(selectedLine(terminal)).toMatch(/^› error +Checkout failed +Shop API +1\.2K +3m ago$/);
    expect(terminal.frame()).toContain('live');
  });

  it('says when it shows only the most recent ones', async () => {
    outpost.hasMore = true;

    await open({ url, token: TOKEN }).shows('3 most recently seen unresolved Issues');
  });

  it('says when there are none', async () => {
    outpost.issues = [];

    await open({ url, token: TOKEN }).shows('No unresolved Issues.');
  });

  it.each([
    ['arrows', DOWN, UP],
    ['j and k', 'j', 'k'],
  ])('moves with %s', async (_, down, up) => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press(down);
    await terminal.press(down);
    expect(selectedLine(terminal)).toContain('Timeout');
    await terminal.press(up);
    expect(selectedLine(terminal)).toContain('Cart is empty');
  });

  it('refreshes by itself and keeps the selected Issue selected', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('j');

    outpost.issues = [issue(9, 'Brand new'), ...outpost.issues];

    await terminal.shows('Brand new');
    expect(selectedLine(terminal)).toContain('Cart is empty');
  });

  it('scrolls a list longer than the screen', async () => {
    outpost.issues = Array.from({ length: 30 }, (_, i) => issue(i + 1, `Number ${i + 1}.`));
    const terminal = open({ url, token: TOKEN }, { rows: 10 });
    await terminal.shows('Number 1.');
    expect(terminal.frame()).not.toContain('Number 30.');

    for (let i = 0; i < 29; i++) {
      await terminal.press('j');
    }

    expect(selectedLine(terminal)).toContain('Number 30.');
    expect(terminal.frame()).not.toContain('Number 1.');
    expect(terminal.frame().split('\n').length).toBeLessThan(10);
  });

  it('keeps every Issue on one line in a narrow terminal', async () => {
    outpost.issues = [issue(1, 'A title much longer than fits '.repeat(5)), issue(2, 'Second')];
    const terminal = open({ url, token: TOKEN }, { columns: 50 });

    await terminal.shows('Second');
    const lines = terminal.frame().split('\n');
    expect(lines.findIndex((line) => line.includes('Second'))).toBe(
      lines.findIndex((line) => line.startsWith('›')) + 1,
    );
    expect(selectedLine(terminal)).toMatch(/3m ago$/);
  });

  it('lists every key with ? and hides them again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('?');
    for (const key of [
      '↓ or j',
      '↑ or k',
      'Enter',
      'o ',
      't ',
      'r or e',
      'm ',
      'u ',
      '?',
      'q or Ctrl+C',
    ]) {
      expect(terminal.frame()).toContain(key);
    }
    expect(terminal.frame()).not.toContain('Checkout failed');
    await terminal.press('?');

    expect(terminal.frame()).toContain('Checkout failed');
  });

  it('quits with q', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const exited = vi.fn();
    void terminal.exited().then(exited);

    await terminal.press('q');

    await expect.poll(() => exited.mock.calls.length).toBe(1);
  });

  it('keeps the last Issues while reconnecting and recovers by itself', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('live');

    outpost.failWith = 503;
    await terminal.shows('reconnecting… last updated');
    expect(terminal.frame()).toContain('Checkout failed');
    expect(terminal.frame()).toContain('answered with an error (503)');

    outpost.failWith = undefined;
    await expect.poll(() => terminal.frame()).not.toContain('reconnecting');
    expect(terminal.frame()).toContain('live');
  });

  it('draws a hostile Issue title as plain text on one line', async () => {
    outpost.issues = [
      issue(1, '\x1b[2J\x1b[1;1H\x1b]0;owned\x07pay\r\nload\x9b31m‮'),
      issue(2, 'Second'),
    ];
    const terminal = open({ url, token: TOKEN }, { color: false });

    await terminal.shows('pay load');
    expect(terminal.raw()).not.toMatch(/\x1b\[2J|\x1b\[1;1H|\x1b\]|[\x07\r\x9b]|\p{Bidi_Control}/u);
    expect(terminal.frame()).not.toContain('owned');
  });
});

async function peeking(options: Parameters<typeof open>[1] = {}): Promise<Terminal> {
  const terminal = open({ url, token: TOKEN }, options);
  await terminal.shows('Cart is empty');
  await terminal.press('j');
  await terminal.press('\r');
  await terminal.shows('In-app frames');
  return terminal;
}

describe('the peek', () => {
  it('shows what it takes to judge an Issue', async () => {
    outpost.peeks.set(2, {
      message: 'TypeError: cart is empty\nwhile paying',
      culprit: 'CartService.pay',
      event_count: 1_234,
      users_affected: 37,
      environments: ['production', 'staging'],
      release: 'shop@2.1.0',
      in_app_frames: [
        { file: 'src/cart/pay.ts', line: 42 },
        { file: 'src/native.ts', line: null },
      ],
    });

    const frame = (await peeking()).frame();

    expect(frame).toContain('TypeError: cart is empty');
    expect(frame).toContain('while paying');
    expect(frame).toMatch(/Culprit +CartService\.pay/);
    expect(frame).toMatch(/Events +1\.2K, affecting 37 Application Users/);
    expect(frame).toMatch(/Seen +first 3d ago, last 3m ago/);
    expect(frame).toMatch(/Environments +production, staging/);
    expect(frame).toMatch(/Release +shop@2\.1\.0/);
    expect(frame).toMatch(/^ +src\/cart\/pay\.ts:42$/m);
    expect(frame).toMatch(/^ +src\/native\.ts$/m);
    expect(frame).not.toContain('Checkout failed');
  });

  it('says when no frame is in-app', async () => {
    expect((await peeking()).frame()).toContain('The latest Event has no in-app frames.');
  });

  it('keeps the line number of a path longer than the terminal', async () => {
    outpost.peeks.set(2, {
      in_app_frames: [{ file: `${'deep/'.repeat(30)}pay.ts`, line: 42 }],
    });

    expect((await peeking({ columns: 60 })).frame()).toMatch(/…\S*deep\/pay\.ts:42$/m);
  });

  it.each([24, 15])('fits %i rows, whatever the message', async (rows) => {
    outpost.peeks.set(2, {
      message: `${'endless '.repeat(500)}\n`.repeat(50),
      release: 'v1',
      trace_id: 'abc',
      in_app_frames: [1, 2, 3].map((line) => ({ file: 'pay.ts', line })),
    });

    const frame = (await peeking({ rows, columns: 80 })).frame();

    expect(frame.split('\n').length).toBeLessThan(rows);
    expect(frame).toContain('endless');
    expect(frame).toMatch(/Release +v1/);
    expect(frame).toContain('pay.ts:3');
    expect(frame).toContain('Esc returns');
  });

  it('wraps a message in wide characters without losing any', async () => {
    const message = Array.from({ length: 70 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('');
    outpost.peeks.set(2, { message });

    const frame = (await peeking({ columns: 80 })).frame();

    expect(frame.replace(/\s/g, '')).toContain(message);
  });

  it('draws a hostile Event as plain text', async () => {
    const hostile = '\x1b]0;owned\x07\x1b[2Jsafe\x9b31m';
    outpost.peeks.set(2, {
      message: hostile,
      culprit: hostile,
      release: hostile,
      environments: [hostile],
      in_app_frames: [{ file: hostile, line: 1 }],
    });

    const terminal = await peeking({ color: false });

    expect(terminal.raw()).not.toMatch(/\x1b\[2J|\x1b\]|[\x07\x9b]/);
    expect(terminal.frame()).not.toContain('owned');
    expect(terminal.frame()).toContain('safe:1');
  });

  it('returns to the same selection with Escape, also after a refresh', async () => {
    const terminal = await peeking();
    outpost.issues = [issue(9, 'Brand new'), ...outpost.issues];
    await terminal.shows('4 unresolved Issues');
    await terminal.press('j');

    await terminal.press(ESCAPE);

    expect(selectedLine(terminal)).toContain('Cart is empty');
    expect(terminal.frame()).not.toContain('In-app frames');
  });

  it('closes the list of keys first', async () => {
    const terminal = await peeking();
    await terminal.press('?');
    expect(terminal.frame()).not.toContain('In-app frames');

    await terminal.press(ESCAPE);
    expect(terminal.frame()).toContain('In-app frames');
  });

  it('says why when it cannot load, and recovers', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.failWith = 503;
    await terminal.press('\r');
    await terminal.shows('answered with an error (503)');

    outpost.failWith = undefined;

    await terminal.shows('message of 1');
  });

  it('does nothing without an Issue', async () => {
    outpost.issues = [];
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('No unresolved Issues.');

    for (const key of ['\r', 'o', 'r', 'm']) {
      await terminal.press(key);
    }

    expect(terminal.frame()).toContain('No unresolved Issues.');
    expect(opened).toEqual([]);
    expect(outpost.changes).toEqual([]);
  });
});

describe('opening the browser', () => {
  it('opens the selected Issue from the list and from the peek', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('o');
    await terminal.press('j');
    await terminal.press('\r');
    await terminal.press('o');

    expect(opened).toEqual([`${url}/issues/1`, `${url}/issues/2`]);
    expect(terminal.frame()).not.toContain(NO_BROWSER_URL);
  });

  it('opens the Trace of the latest Event', async () => {
    outpost.peeks.set(2, { trace_id: 'abc/../1' });
    const terminal = await peeking();
    expect(terminal.frame()).toMatch(/Trace +t opens it/);

    await terminal.press('t');

    expect(opened).toEqual([`${url}/traces/abc%2F..%2F1`]);
  });

  it('offers no Trace when there is none', async () => {
    const terminal = await peeking();
    expect(terminal.frame()).not.toMatch(/Trace +t opens it/);

    await terminal.press('t');

    expect(opened).toEqual([]);
  });

  it('shows the whole URL where no browser can be opened', async () => {
    hasBrowser = false;
    outpost.peeks.set(2, { trace_id: 'abc' });
    const terminal = await peeking();

    await terminal.press('o');
    await terminal.shows(`${NO_BROWSER_URL} ${url}/issues/2`);
    await terminal.press('t');
    await terminal.shows(`${NO_BROWSER_URL} ${url}/traces/abc`);
  });
});

describe('changing Issue status', () => {
  it.each([
    ['r', 'resolved', 'Resolved'],
    ['e', 'resolved', 'Resolved'],
    ['m', 'muted', 'Muted'],
  ])('%s makes the Issue %s at once', async (key, status, said) => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('j');
    await terminal.press(key);

    expect(terminal.frame()).toContain('r resolves · m mutes');
    await terminal.shows(`${said} “Cart is empty”. u undoes it.`);
    expect(outpost.changes).toEqual([`2 ${status}`]);
    await terminal.shows('2 unresolved Issues');
    expect(selectedLine(terminal)).toContain('Timeout');
  });

  it('takes the Issue out before Outpost has answered', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('r');

    await terminal.shows('Resolving “Checkout failed”…');
    expect(selectedLine(terminal)).toContain('Cart is empty');
    expect(terminal.frame()).toContain('2 unresolved Issues');
    letAnswer();
    await terminal.shows('Resolved “Checkout failed”.');
  });

  it('acts from the peek too and returns to the list', async () => {
    const terminal = await peeking();

    await terminal.press('m');

    await terminal.shows('Muted “Cart is empty”.');
    expect(terminal.frame()).not.toContain('In-app frames');
    expect(outpost.changes).toEqual(['2 muted']);
  });

  it('undoes the last change, then the one before it', async () => {
    outpost.statuses.set(2, 'unresolved');
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    await terminal.press('m');
    await terminal.shows('Muted “Cart is empty”');

    await terminal.press('u');
    await terminal.shows('“Cart is empty” is unresolved again.');
    await terminal.shows('2 unresolved Issues');
    await terminal.press('u');
    await terminal.shows('“Checkout failed” is unresolved again.');
    await terminal.shows('3 unresolved Issues');
    await terminal.press('u');
    await terminal.shows('Nothing to undo.');

    expect(outpost.changes).toEqual(['1 resolved', '2 muted', '2 unresolved', '1 unresolved']);
  });

  it('restores the status the Issue really had, not the one the list showed', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 60_000 });
    await terminal.shows('Checkout failed');
    outpost.statuses.set(1, 'muted');

    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    await terminal.press('u');

    await terminal.shows('“Checkout failed” is muted again.');
    expect(outpost.changes).toEqual(['1 resolved', '1 muted']);
    expect(terminal.frame()).toContain('2 unresolved Issues');
  });

  it('waits for the change it undoes', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.press('u');
    expect(outpost.changes).toEqual(['1 resolved']);

    letAnswer();

    await terminal.shows('“Checkout failed” is unresolved again.');
    expect(outpost.changes).toEqual(['1 resolved', '1 unresolved']);
  });

  it('puts the Issue back and says why when the change fails', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    outpost.refuseChangesWith = 503;

    await terminal.press('m');

    await terminal.shows('Could not mute “Cart is empty”');
    expect(terminal.frame()).toContain('answered with an error (503)');
    expect(terminal.frame()).toContain('2 unresolved Issues');
    outpost.refuseChangesWith = undefined;
    await terminal.press('u');
    await terminal.shows('“Checkout failed” is unresolved again.');
  });

  it('puts back an Issue that the last answer from Outpost did not list', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 400 });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await terminal.press('u');
    await terminal.shows('“Checkout failed” is unresolved again.');
    await terminal.press('k');
    outpost.refuseChangesWith = 503;

    await terminal.press('m');

    await terminal.shows('Could not mute “Checkout failed”');
    expect(terminal.frame()).toContain('3 unresolved Issues');
  });

  it('undoes a change that only looked as if it had failed the first time', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 60_000 });
    await terminal.shows('Checkout failed');
    outpost.answerIsLost = true;
    await terminal.press('r');
    await terminal.shows('Could not resolve “Checkout failed”');
    outpost.answerIsLost = false;
    await terminal.press('k');

    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    await terminal.press('u');

    await terminal.shows('“Checkout failed” is unresolved again.');
    expect(outpost.statuses.get(1)).toBe('unresolved');
  });

  it('keeps saying why a change failed while others succeed, until Escape', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.refuseChangesWith = 404;
    await terminal.press('r');
    await terminal.shows('Could not resolve “Checkout failed”. Outpost no longer has this Issue.');
    outpost.refuseChangesWith = undefined;

    await terminal.press('m');
    await terminal.shows('Muted “Cart is empty”');
    expect(terminal.frame()).toContain('Could not resolve “Checkout failed”');

    await terminal.press(ESCAPE);
    expect(terminal.frame()).not.toContain('Could not resolve');
  });

  it('forgets a failure once the Issue is tried again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.refuseChangesWith = 404;
    await terminal.press('r');
    await terminal.shows('Could not resolve “Checkout failed”');
    outpost.refuseChangesWith = undefined;
    await terminal.press('k');

    await terminal.press('r');

    await terminal.shows('Resolved “Checkout failed”');
    expect(terminal.frame()).not.toContain('Could not resolve');
  });

  it('is not talked over by a browser that opens slowly', async () => {
    let finishOpening: (() => void) | undefined;
    whileOpening = () => new Promise((resolve) => (finishOpening = resolve));
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('o');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');

    finishOpening?.();
    await terminal.press('j');

    expect(terminal.frame()).toContain('Resolved “Checkout failed”');
    expect(terminal.frame()).not.toContain('Opened in the browser.');
  });

  it('can try a failed undo again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    outpost.refuseChangesWith = 404;
    await terminal.press('u');
    await terminal.shows(
      'Could not undo the change to “Checkout failed”. Outpost no longer has this Issue.',
    );
    expect(terminal.frame()).toContain('2 unresolved Issues');

    outpost.refuseChangesWith = undefined;
    await terminal.press('u');

    await terminal.shows('“Checkout failed” is unresolved again.');
  });

  it('finishes a change before it quits, and quits at once when asked twice', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const exited = vi.fn();
    void terminal.exited().then(exited);

    await terminal.press('r');
    await terminal.press('q');
    expect(exited).not.toHaveBeenCalled();
    expect(terminal.frame()).toContain('Finishing the last change. q quits now.');
    letAnswer();
    await expect.poll(() => exited.mock.calls.length).toBe(1);

    holdChanges();
    const impatient = open({ url, token: TOKEN });
    await impatient.shows('Cart is empty');
    const exitedToo = vi.fn();
    void impatient.exited().then(exitedToo);
    await impatient.press('r');
    await impatient.press('q');
    await impatient.press('q');
    await expect.poll(() => exitedToo.mock.calls.length).toBe(1);
  });

  it('finishes an undo that still waits for its change before it quits', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const changesWhenExited = terminal.exited().then(() => [...outpost.statuses]);

    await terminal.press('r');
    await terminal.press('u');
    await terminal.press('q');
    letAnswer();

    expect(await changesWhenExited).toEqual([[1, 'unresolved']]);
  });

  it('stays open and says why when the change it waits for fails', async () => {
    const letAnswer = holdChanges();
    outpost.refuseChangesWith = 503;
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const exited = vi.fn();
    void terminal.exited().then(exited);

    await terminal.press('r');
    await terminal.press('q');
    letAnswer();

    await terminal.shows('Could not resolve “Checkout failed”');
    expect(exited).not.toHaveBeenCalled();
  });

  it('ignores the keys while the list of keys is open or Ctrl is held', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('\x12');
    await terminal.press('?');
    for (const key of ['r', 'm', 'o', '\r']) {
      await terminal.press(key);
    }
    await terminal.press('?');

    expect(outpost.changes).toEqual([]);
    expect(opened).toEqual([]);
    expect(terminal.frame()).toContain('3 unresolved Issues');
  });

  it('is offered to a token that may change status', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('?');

    expect(terminal.frame()).toMatch(/Resolve[^]*Mute[^]*Undo/);
  });

  it('is not offered to a token that may only read', async () => {
    outpost.mayChangeStatus = false;
    const terminal = await peeking();

    for (const key of ['r', 'e', 'm', 'u']) {
      await terminal.press(key);
    }
    expect(terminal.frame()).toContain('In-app frames');
    expect(terminal.frame()).not.toMatch(/resolves|mutes/);
    await terminal.press('?');

    expect(terminal.frame()).toContain('Enter');
    expect(terminal.frame()).not.toMatch(/Resolve|Mute|Undo/);
    expect(outpost.changes).toEqual([]);
  });

  it('asks for a token again when Outpost refuses it', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 60_000 });
    await terminal.shows('Checkout failed');
    outpost.expired.add(TOKEN);

    await terminal.press('r');

    await terminal.shows('This API Token has expired.');
    expect(terminal.frame()).toContain('Paste an API Token');
  });
});

describe('colour', () => {
  const RED = '\x1b[31m';
  const ANY_COLOR = /\x1b\[(3|4|9|10)\d+m/;

  it("uses the terminal's own 16 colours", async () => {
    const terminal = open({ url, token: TOKEN });

    await terminal.shows('Checkout failed');
    expect(terminal.raw()).toContain(RED);
    expect(terminal.raw()).toMatch(ANY_COLOR);
    expect(terminal.raw()).not.toMatch(/\x1b\[[34]8;/);
  });

  it('is off under NO_COLOR', async () => {
    const terminal = open({ url, token: TOKEN }, { color: false });

    await terminal.shows('Checkout failed');
    expect(terminal.raw()).not.toMatch(ANY_COLOR);
    expect(selectedLine(terminal)).toContain('Checkout failed');
  });
});

const TAB = '\t';

async function inLogs(options: Parameters<typeof open>[1] = {}): Promise<Terminal> {
  const terminal = open({ url, token: TOKEN }, options);
  await terminal.shows('Checkout failed');
  await expect.poll(() => outpost.tails.size).toBe(1);
  await terminal.press(TAB);
  return terminal;
}

describe('the Log Records', () => {
  it('run below the Issues, each with time, level as a word, Project and text', async () => {
    outpost.logs = [
      logRecord('a', 'first line'),
      logRecord('b', 'second line', { level: 'error' }),
    ];
    const terminal = open({ url, token: TOKEN });

    await terminal.shows('second line');

    const frame = terminal.frame();
    expect(frame).toMatch(/\d\d:\d\d:\d\d warn +Shop API +first line/);
    expect(frame).toMatch(/\d\d:\d\d:\d\d error +Shop API +second line/);
    const order = ['Checkout failed', 'Log Records · warn and above', 'first line', 'second line'];
    expect(order.map((text) => frame.indexOf(text))).toEqual(
      order.map((text) => frame.indexOf(text)).sort((a, b) => a - b),
    );
  });

  it('say when there are none', async () => {
    await open({ url, token: TOKEN }).shows('No matching Log Records in the last 7 days.');
  });

  it('follow the live tail', async () => {
    const terminal = await inLogs();

    arrive(logRecord('a', 'fresh from the tail'));

    await terminal.shows('fresh from the tail');
  });

  it('show a record once that arrives while the recent ones load', async () => {
    let letAnswer: (() => void) | undefined;
    outpost.beforeRecentLogs = () => new Promise((resolve) => (letAnswer = resolve));
    const terminal = open({ url, token: TOKEN });
    await expect.poll(() => outpost.tails.size).toBe(1);
    await expect.poll(() => letAnswer).toBeDefined();
    arrive(logRecord('a', 'in both'));

    letAnswer?.();
    await terminal.shows('in both');
    arrive(logRecord('b', 'later'));

    await terminal.shows('later');
    expect(terminal.frame().split('in both')).toHaveLength(2);
  });

  it('reconnect by themselves and fill in what was missed', async () => {
    outpost.logs = [logRecord('a', 'before')];
    const terminal = await inLogs();
    await terminal.shows('before');

    outpost.failWith = 503;
    outpost.tails.forEach((tail) => tail.destroy());
    await terminal.shows('reconnecting…');
    outpost.logs.push(logRecord('b', 'while away'));
    outpost.failWith = undefined;

    await terminal.shows('while away');
    await expect.poll(() => outpost.tails.size).toBe(1);
    arrive(logRecord('c', 'back again'));
    await terminal.shows('back again');
    expect(terminal.frame().split('before')).toHaveLength(2);
  });

  it('ask for warn and above until the level is changed', async () => {
    const terminal = await inLogs();
    const levels = (live: boolean) =>
      new URLSearchParams(lastRequest('logs', live)?.split('?')[1]).getAll('level').join();
    expect(levels(true)).toBe('fatal,error,warn');

    await terminal.press('l');
    await terminal.shows('info and above');
    await expect.poll(() => levels(true)).toBe('fatal,error,warn,info');
    await expect.poll(() => levels(false)).toBe('fatal,error,warn,info');

    await terminal.press('l');
    await terminal.press('l');
    await terminal.shows('every level');
    await expect.poll(() => levels(true)).toBe('');

    await terminal.press('L');
    await terminal.shows('debug and above');
  });

  it('can be filtered by text', async () => {
    const terminal = await inLogs();

    await terminal.press('/');
    await terminal.press('no');
    await terminal.press(' ');
    await terminal.press('stock');
    await terminal.press('\r');

    await terminal.shows('containing “no stock”');
    await expect.poll(() => lastRequest('logs', true)).toContain('query=no+stock');
    await expect.poll(() => lastRequest('logs')).toContain('query=no+stock');

    await terminal.press('/');
    await terminal.press('zzz');
    await terminal.press(ESCAPE);
    expect(terminal.frame()).toContain('containing “no stock”');
  });

  it('pause when scrolled up, count what arrives and resume at the bottom', async () => {
    outpost.logs = [logRecord('a', 'one'), logRecord('b', 'two')];
    const terminal = await inLogs();
    await terminal.shows('two');

    await terminal.press('k');
    expect(selectedLine(terminal)).toContain('one');
    arrive(logRecord('c', 'three'), logRecord('d', 'four'));

    await terminal.shows('paused, 2 new below');
    expect(terminal.frame()).not.toContain('three');
    await terminal.press('j');
    expect(selectedLine(terminal)).toContain('four');
    expect(terminal.frame()).toContain('three');
    expect(terminal.frame()).not.toContain('paused');

    await terminal.press('k');
    expect(terminal.frame()).toContain('paused, 0 new below');
    await terminal.press('G');
    expect(terminal.frame()).not.toContain('paused');
  });

  it('say that more than the counted ones arrived when some were missed while paused', async () => {
    outpost.logs = [logRecord('a', 'one'), logRecord('b', 'two')];
    const terminal = await inLogs();
    await terminal.shows('two');
    await terminal.press('k');

    outpost.logs = [logRecord('x', 'much later')];
    outpost.hasMoreLogs = true;
    outpost.tails.forEach((tail) => tail.destroy());

    await terminal.shows('paused, 1+ new below');
    expect(terminal.frame()).toContain('two');
    await terminal.press('G');
    expect(terminal.frame()).toContain('much later');
    expect(terminal.frame()).not.toContain('two');
  });

  it('draw a hostile record as plain text on one line', async () => {
    const hostile = '\x1b]0;owned\x07\x1b[2Jpay\r\nload\x9b31m';
    outpost.logs = [
      logRecord('a', hostile, {
        level: hostile,
        attributes: { [hostile]: hostile, deep: [hostile] },
      }),
    ];
    const terminal = await inLogs({ color: false });
    await terminal.shows('pay load');
    expect(terminal.raw()).not.toMatch(/\x1b\[2J|\x1b\]|[\x07\x9b]/);

    await terminal.press('\r');

    await terminal.shows('Attributes');
    expect(terminal.raw()).not.toMatch(/\x1b\[2J|\x1b\]|[\x07\x9b]/);
    expect(terminal.frame()).not.toContain('owned');
  });

  it('lead back to the token step when the token is refused', async () => {
    const terminal = await inLogs({ refreshEveryMs: 1_000 });

    outpost.expired.add(TOKEN);
    outpost.tails.forEach((tail) => tail.destroy());

    await terminal.shows('This API Token has expired.');
  });
});

describe('one Log Record', () => {
  const RECORD = logRecord('a', 'Payment failed\nno stock', {
    level: 'error',
    release: 'shop@2.1.0',
    trace_id: 'abc/1',
    attributes: { 'cart.size': 3, 'http.method': 'POST' },
  });

  it('is shown in full with its Attributes, and holds the tail meanwhile', async () => {
    outpost.logs = [RECORD];
    const terminal = await inLogs();
    await terminal.shows('Payment failed');

    await terminal.press('\r');

    const frame = terminal.frame();
    expect(frame).toMatch(/^Payment failed\s*\n *no stock/m);
    expect(frame).toMatch(/Level +error/);
    expect(frame).toMatch(/Project +Shop API/);
    expect(frame).toMatch(/Environment +production/);
    expect(frame).toMatch(/Release +shop@2\.1\.0/);
    expect(frame).toMatch(/cart\.size 3/);
    expect(frame).toMatch(/http\.method POST/);
    arrive(logRecord('b', 'meanwhile'));
    await terminal.press(ESCAPE);
    await terminal.shows('meanwhile');
    expect(terminal.frame()).not.toContain('paused');
  });

  it('opens its Trace in the browser, when it has one', async () => {
    outpost.logs = [logRecord('z', 'without a Trace'), RECORD];
    const terminal = await inLogs();
    await terminal.shows('Payment failed');
    await terminal.press('\r');
    expect(terminal.frame()).toMatch(/Trace +t opens it/);
    await terminal.press('t');
    expect(opened).toEqual([`${url}/traces/abc%2F1`]);

    await terminal.press(ESCAPE);
    await terminal.press('k');
    await terminal.press('\r');
    await terminal.shows('This Log Record has no Attributes.');
    expect(terminal.frame()).not.toMatch(/Trace +t opens it/);
    await terminal.press('t');
    expect(opened).toHaveLength(1);
  });

  it('scrolls when it is longer than the screen', async () => {
    const body = Array.from({ length: 60 }, (_, i) => `line ${i}.`).join('\n');
    outpost.logs = [logRecord('a', body, { attributes: { last: 'attribute' } })];
    const terminal = await inLogs();
    await terminal.shows('line 0.');
    await terminal.press('\r');
    expect(terminal.frame()).not.toContain('last attribute');

    for (let i = 0; i < 5; i++) {
      await terminal.press('\x1b[6~');
    }

    expect(terminal.frame()).toContain('last attribute');
    expect(terminal.frame()).not.toContain('line 0.');
    await terminal.press('k');
    expect(terminal.frame()).not.toContain('last attribute');
  });
});

describe('the two panes', () => {
  it('fill the screen one at a time with z', async () => {
    outpost.logs = [logRecord('a', 'a record')];
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('a record');

    await terminal.press('z');
    expect(terminal.frame()).toContain('Checkout failed');
    expect(terminal.frame()).not.toContain('a record');
    await terminal.press(TAB);
    expect(terminal.frame()).toContain('a record');
    expect(terminal.frame()).not.toContain('Checkout failed');
    await terminal.press('z');
    expect(terminal.frame()).toContain('a record');
    expect(terminal.frame()).toContain('Checkout failed');
  });

  it('take turns in a small terminal', async () => {
    outpost.logs = [logRecord('a', 'a record')];
    const terminal = await inLogs({ rows: 12 });
    await terminal.shows('a record');
    expect(terminal.frame()).not.toContain('Checkout failed');

    await terminal.press(TAB);

    expect(terminal.frame()).toContain('Checkout failed');
    expect(terminal.frame()).not.toContain('a record');
  });

  it('fit the terminal with more than either can show', async () => {
    outpost.issues = Array.from({ length: 40 }, (_, i) => issue(i + 1, `Number ${i + 1}.`));
    outpost.logs = Array.from({ length: 40 }, (_, i) => logRecord(`${i}`, `record ${i}.`));
    const terminal = open({ url, token: TOKEN });

    await terminal.shows('record 39.');

    expect(terminal.frame().split('\n').length).toBeLessThan(24);
    expect(terminal.frame()).toContain('Number 1.');
    expect(terminal.frame()).not.toContain('record 0.');
    expect(terminal.frame()).toContain('q quits');
  });
});

describe('the filter', () => {
  const SHOP = { id: 1, name: 'Shop API' };
  const BLOG = { id: 2, name: 'Blog' };

  beforeEach(() => {
    outpost.projects = [
      { ...BLOG, slug: 'blog' },
      { ...SHOP, slug: 'shop' },
    ];
    outpost.environmentNames = new Map([
      [1, ['production', 'staging']],
      [2, ['production', 'preview']],
    ]);
    outpost.issues = [issue(1, 'Checkout failed'), issue(2, 'Post lost', { project_id: 2 })];
  });

  const remembering = (filter: Filter) => ({ filters: { [url]: filter } });

  it('narrows Issues, recent Log Records and the live tail, and is saved', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Post lost');
    expect(terminal.frame()).not.toContain('Showing');

    await terminal.press('f');
    await terminal.shows('[ ] production');
    expect(terminal.frame()).not.toContain('staging');
    await terminal.press('j');
    await terminal.press(' ');
    await terminal.shows('[ ] staging');
    expect(terminal.frame()).toContain('[x] Shop API');
    await terminal.press('j');
    await terminal.press(' ');
    expect(terminal.frame()).toContain('[x] production');
    await terminal.press('\r');

    await terminal.shows('Showing Shop API · production');
    await terminal.shows('1 unresolved Issue');
    expect(terminal.frame()).not.toContain('Post lost');
    const narrowed = 'project=1&environment=production';
    expect(lastRequest('issues')).toContain(narrowed);
    await expect.poll(() => lastRequest('logs', true)).toContain(narrowed);
    await expect.poll(() => lastRequest('logs')).toContain(narrowed);
    expect(savedFilters).toEqual([
      { [url]: { projects: [SHOP], environmentNames: ['production'] } },
    ]);
  });

  it('drops an Environment Name the newly selected Projects do not share', async () => {
    const terminal = open(
      { url, token: TOKEN },
      remembering({ projects: [SHOP], environmentNames: ['production', 'staging'] }),
    );
    await terminal.shows('Checkout failed');

    await terminal.press('f');
    await terminal.shows('[x] staging');
    await terminal.press(' ');
    await terminal.press('\r');

    await terminal.shows('Showing Shop API, Blog · production');
    expect(terminal.frame()).not.toContain('staging');
  });

  it('changes nothing when the picker is left with Escape', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Post lost');

    await terminal.press('f');
    await terminal.press(' ');
    await terminal.press(ESCAPE);

    await terminal.shows('Post lost');
    expect(terminal.frame()).not.toContain('Showing');
    expect(savedFilters).toEqual([]);
  });

  it('can be cleared', async () => {
    const terminal = open(
      { url, token: TOKEN },
      remembering({ projects: [SHOP], environmentNames: ['staging'] }),
    );
    await terminal.shows('Showing Shop API · staging');

    await terminal.press('f');
    await terminal.press('x');
    await terminal.press('\r');

    await terminal.shows('Post lost');
    expect(terminal.frame()).not.toContain('Showing');
    expect(savedFilters).toEqual([{ [url]: EVERYTHING }]);
  });

  it('is restored at the start, for the first request already', async () => {
    const terminal = open(
      { url, token: TOKEN },
      remembering({ projects: [SHOP], environmentNames: [] }),
    );

    await terminal.shows('Checkout failed');

    expect(terminal.frame()).toContain('Showing Shop API');
    const narrowed = outpost.requests.filter((path) => /\/(issues|logs)\?/.test(path));
    expect(narrowed.every((path) => path.includes('project=1'))).toBe(true);
    expect(savedFilters).toEqual([]);
  });

  it('drops what no longer exists, says so and saves that', async () => {
    const terminal = open(
      { url, token: TOKEN },
      remembering({
        projects: [{ id: 9, name: 'Old shop' }],
        environmentNames: ['qa', 'staging'],
      }),
    );

    await terminal.shows('removed from the filter: Old shop, qa.');
    await terminal.shows('Checkout failed');
    expect(terminal.frame()).toContain('Showing every Project · staging');
    expect(savedFilters).toEqual([{ [url]: { projects: [], environmentNames: ['staging'] } }]);
  });

  it('keeps an Environment Name that exists, though not in every Project', async () => {
    const terminal = open(
      { url, token: TOKEN },
      remembering({ projects: [SHOP, BLOG], environmentNames: ['staging'] }),
    );

    await terminal.shows('Checkout failed');

    expect(terminal.frame()).toContain('Showing Shop API, Blog · staging');
    expect(savedFilters).toEqual([]);
  });

  it('still applies when it cannot be saved, and says so', async () => {
    const terminal = open(
      { url, token: TOKEN },
      { saveFilter: () => Promise.reject(new Error('disk is full')) },
    );
    await terminal.shows('Post lost');

    await terminal.press('f');
    await terminal.press(' ');
    await terminal.press('\r');

    await terminal.shows('disk is full');
    await terminal.shows('Showing Blog');
  });

  it('travels to the browser from both lists', async () => {
    const terminal = open(
      { url, token: TOKEN },
      remembering({ projects: [SHOP], environmentNames: ['staging'] }),
    );
    await terminal.shows('Checkout failed');

    await terminal.press('o');
    await terminal.press(TAB);
    await terminal.press('o');

    expect(opened).toEqual([
      `${url}/issues/1?project=1&environment=staging`,
      `${url}/logs?project=1&environment=staging&level=fatal&level=error&level=warn`,
    ]);
  });
});

describe('new Issues', () => {
  it('are marked until selected, counted in the title and alerted once', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    expect(terminal.frame()).not.toContain(' new ');
    await expect.poll(() => titles).toEqual([0]);

    outpost.issues = [issue(8, 'Brand new'), issue(9, 'Also new'), ...outpost.issues];

    await terminal.shows('Brand new');
    expect(terminal.frame()).toMatch(/new Brand new/);
    expect(terminal.frame()).toMatch(/new Also new/);
    await expect.poll(() => titles.at(-1)).toBe(2);
    await expect.poll(() => alerts).toEqual([2]);

    await terminal.press('k');
    expect(selectedLine(terminal)).toContain('Also new');
    expect(terminal.frame()).not.toMatch(/new Also new/);
    expect(terminal.frame()).toMatch(/new Brand new/);
    await expect.poll(() => titles.at(-1)).toBe(1);
    await expect.poll(() => alerts).toEqual([2]);
  });

  it('count as selected when resolving another one moves the selection to them', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.issues = [outpost.issues[0] as Issue, issue(8, 'Brand new'), issue(9, 'Also new')];
    await terminal.shows('new Brand new');

    await terminal.press('r');

    expect(selectedLine(terminal)).toContain('Brand new');
    expect(terminal.frame()).not.toContain('new Brand new');
    expect(terminal.frame()).toContain('new Also new');
  });

  it('alert when they arrived while the connection was down, unlike the old ones', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.failWith = 503;
    await terminal.shows('reconnecting… last updated');
    outpost.issues = [issue(8, 'Brand new'), ...outpost.issues];
    outpost.failWith = undefined;

    await terminal.shows('new Brand new');

    expect(terminal.frame()).not.toContain('new Checkout failed');
    await expect.poll(() => alerts).toEqual([1]);
  });

  it('stay new when they land on an empty list nobody is looking at', async () => {
    outpost.issues = [];
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('No unresolved Issues.');

    outpost.issues = [issue(8, 'Brand new')];

    await terminal.shows('new Brand new');
    await expect.poll(() => titles.at(-1)).toBe(1);
    await terminal.press('j');
    expect(terminal.frame()).not.toContain('new Brand new');
    await expect.poll(() => titles.at(-1)).toBe(0);
  });

  it('do not include an old one that a wider filter reveals', async () => {
    outpost.projects.push({ id: 2, slug: 'blog', name: 'Blog' });
    outpost.issues = [issue(1, 'Checkout failed'), issue(2, 'Post lost', { project_id: 2 })];
    const terminal = open(
      { url, token: TOKEN },
      { filters: { [url]: { projects: [{ id: 1, name: 'Shop API' }], environmentNames: [] } } },
    );
    await terminal.shows('Checkout failed');

    await terminal.press('f');
    await terminal.press('x');
    await terminal.press('\r');

    await terminal.shows('Post lost');
    expect(terminal.frame()).not.toContain('new Post lost');
    expect(alerts).toEqual([]);
  });

  it('are still told from old ones after signing in again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.expired.add(TOKEN);
    await terminal.shows('This API Token has expired.');
    outpost.expired.clear();
    outpost.issues = [issue(8, 'Brand new'), ...outpost.issues];

    await terminal.press(TOKEN);
    await terminal.press('\r');

    await terminal.shows('new Brand new');
    expect(terminal.frame()).not.toContain('new Checkout failed');
    await expect.poll(() => alerts).toEqual([1]);
  });
});
