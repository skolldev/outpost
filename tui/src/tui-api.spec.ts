import type { RequestListener } from 'node:http';
import { text } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';
import { EVERYTHING } from './filter.js';
import { trustNodeAndOperatingSystem } from './net/certificates.js';
import { HttpClient } from './net/http-client.js';
import { httpServer, proxyServer } from './testing/servers.js';
import { checkInstallation, TokenRefused, TuiApi, UnexpectedAnswer } from './tui-api.js';

const http = new HttpClient({ env: {}, trust: trustNodeAndOperatingSystem(() => []) });

async function installation(listener: RequestListener): Promise<string> {
  return `${(await httpServer(listener)).origin}/outpost`;
}

async function refusal(listener: RequestListener, token = 'outpost_1'): Promise<unknown> {
  const api = new TuiApi(http, await installation(listener), token);
  return api.unresolvedIssues(EVERYTHING).catch((error: unknown) => error);
}

describe('TuiApi', () => {
  it('sends the token below the path of the Installation', async () => {
    const url = await installation((request, response) =>
      response.end(
        JSON.stringify({ outpost_version: `${request.url} ${request.headers.authorization}` }),
      ),
    );

    expect(await new TuiApi(http, url, 'outpost_1').version()).toBe(
      '/outpost/api/tui/outpost-version Bearer outpost_1',
    );
  });

  it('strips control sequences from a hostile Issue title', async () => {
    const url = await installation((_, response) =>
      response.end(JSON.stringify({ issues: [{ title: '\u001b[2J\u001b]0;owned\u0007boom' }] })),
    );

    expect(
      (await new TuiApi(http, url, 'outpost_1').unresolvedIssues(EVERYTHING)).issues[0]?.title,
    ).toBe('boom');
  });

  it.each([
    [
      'expired',
      401,
      'Bearer error="invalid_token", error_description="The access token expired"',
      'has expired',
    ],
    ['revoked or unknown', 401, 'Bearer error="invalid_token"', 'may have been revoked'],
    [
      'missing the Scope',
      403,
      'Bearer error="insufficient_scope", scope="telemetry:read"',
      'does not have the telemetry:read Scope',
    ],
  ])('says why when the token is %s', async (_, status, challenge, reason) => {
    const error = await refusal((_request, response) =>
      response.writeHead(status, { 'www-authenticate': challenge }).end(),
    );

    expect(error).toBeInstanceOf(TokenRefused);
    expect((error as Error).message).toContain(reason);
  });

  it('refuses a token that cannot be sent without sending it', async () => {
    expect(await refusal(() => expect.unreachable(), 'outpost_\n1')).toBeInstanceOf(TokenRefused);
  });

  it('does not blame the token for a refusal that is not from Outpost', async () => {
    const error = await refusal((_, response) =>
      response.writeHead(401, { 'www-authenticate': 'Basic realm="gateway"' }).end(),
    );

    expect(error).toBeInstanceOf(UnexpectedAnswer);
  });

  it.each([403, 502])('names the proxy that may have answered %i itself', async (status) => {
    const proxy = await proxyServer({ refuseWith: status });
    const proxied = new HttpClient({
      env: { HTTP_PROXY: proxy.url.href },
      trust: trustNodeAndOperatingSystem(() => []),
    });

    const error = await new TuiApi(proxied, 'http://outpost.test', 'outpost_1')
      .version()
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(UnexpectedAnswer);
    expect((error as Error).message).toBe(
      `http://outpost.test answered with an error (${status}). Connected through the proxy http://${proxy.url.host} (HTTP_PROXY).`,
    );
  });

  it('reports an error answer', async () => {
    expect(await refusal((_, response) => response.writeHead(503).end())).toMatchObject({
      message: expect.stringContaining('answered with an error (503)') as string,
    });
  });
});

describe('changing Issue status', () => {
  const change = async (listener: RequestListener) =>
    new TuiApi(http, await installation(listener), 'outpost_1')
      .changeStatus(7, 'muted')
      .catch((error: unknown) => error);

  it('sends the status as JSON and answers with the one before', async () => {
    const received: unknown[] = [];

    const before = await change((request, response) => {
      void text(request).then((body) => {
        received.push(request.method, request.url, request.headers['content-type'], body);
        response.end('{"status": "muted", "previous_status": "unresolved"}');
      });
    });

    expect(before).toBe('unresolved');
    expect(received).toEqual([
      'PATCH',
      '/outpost/api/tui/issues/7',
      'application/json',
      '{"status":"muted"}',
    ]);
  });

  it('keeps a token that may read but not change', async () => {
    const error = await change((_, response) =>
      response.writeHead(403, { 'www-authenticate': 'Bearer error="insufficient_scope"' }).end(),
    );

    expect(error).not.toBeInstanceOf(TokenRefused);
    expect((error as Error).message).toBe('This API Token does not have the issues:write Scope.');
  });

  it('says when the Issue is gone', async () => {
    expect(await change((_, response) => response.writeHead(404).end())).toMatchObject({
      message: 'Outpost no longer has this Issue.',
    });
  });
});

describe('checkInstallation', () => {
  const problem = async (listener: RequestListener) =>
    checkInstallation(http, await installation(listener)).then(
      () => undefined,
      (error: Error) => error.message,
    );

  it('accepts an Outpost, which asks for a token', async () => {
    expect(
      await problem((_, response) =>
        response.writeHead(401, { 'www-authenticate': 'Bearer' }).end(),
      ),
    ).toBeUndefined();
  });

  it('refuses something else', async () => {
    expect(await problem((_, response) => response.end('<html>'))).toContain('Check the URL');
  });

  it('names the oldest Outpost Version it can use where there is no /api/tui', async () => {
    expect(await problem((_, response) => response.writeHead(404).end())).toContain(
      'the Outpost TUI needs Outpost 0.5.0 or newer',
    );
  });

  it('names where a redirect leads', async () => {
    expect(
      await problem((_, response) =>
        response.writeHead(301, { location: 'https://outpost.test/' }).end(),
      ),
    ).toContain('redirects to https://outpost.test/.');
  });
});
