import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closedPort,
  httpServer,
  httpsServer,
  privateAuthority,
  proxyServer,
  silentServer,
} from '../testing/servers.js';
import { trustNodeAndOperatingSystem } from './certificates.js';
import { ConnectionError } from './connection-error.js';
import { HttpClient, type HttpOptions } from './http-client.js';

function client(options: Partial<HttpOptions> & { systemCertificates?: string[] } = {}) {
  const { systemCertificates = [], ...rest } = options;
  return new HttpClient({
    env: {},
    trust: trustNodeAndOperatingSystem((store) => (store === 'system' ? systemCertificates : [])),
    ...rest,
  });
}

async function failure(attempt: Promise<unknown>): Promise<ConnectionError> {
  const error = await attempt.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ConnectionError);
  return error as ConnectionError;
}

describe('connecting directly', () => {
  it('sends the path, query and headers', async () => {
    const url = await httpServer((request, response) =>
      response
        .writeHead(201, { 'x-seen': 'yes' })
        .end(`${request.url} ${request.headers['x-key']}`),
    );

    const answer = await client().get(new URL('/issues?status=unresolved', url), { 'x-key': '1' });

    expect(answer).toMatchObject({ status: 201, body: '/issues?status=unresolved 1' });
    expect(answer.headers['x-seen']).toBe('yes');
  });

  it('says it went without a proxy when the Installation refuses the connection', async () => {
    const url = await closedPort();

    const error = await failure(client().get(url, {}));

    expect(error.message).toBe(
      `Could not reach ${url.host} directly, without a proxy: the connection was refused.`,
    );
  });

  it('gives up on a server that accepts the request and never answers', async () => {
    const url = await silentServer();

    const error = await failure(client({ answerTimeoutMs: 100 }).get(url, {}));

    expect(error.message).toContain('no answer within');
    expect(error.message).toContain('directly, without a proxy: no answer within 0.1 seconds.');
  });

  it('gives up on an answer that stops halfway', async () => {
    const url = await httpServer((_, response) => response.writeHead(200).write('half'));

    const error = await failure(client({ answerTimeoutMs: 100 }).get(url, {}));

    expect(error.message).toContain('no answer within');
  });

  it('rejects with the reason of the caller that cancelled it', async () => {
    const url = await silentServer();
    const cancelled = new AbortController();
    const answer = client().get(url, {}, cancelled.signal);
    cancelled.abort(new Error('left the screen'));

    await expect(answer).rejects.toThrow('left the screen');
  });
});

describe('connecting through a proxy', () => {
  it('tunnels https to the Installation', async () => {
    const authority = privateAuthority();
    const url = await httpsServer(authority.issue('localhost'), (_, response) =>
      response.end('in'),
    );
    const proxy = await proxyServer();

    const answer = await client({
      env: { HTTPS_PROXY: proxy.url.href },
      systemCertificates: [authority.certificate],
    }).get(url, {});

    expect(answer.body).toBe('in');
    expect(proxy.requests).toEqual([`CONNECT ${url.host}`]);
  });

  it('hands http requests to the proxy whole', async () => {
    const url = await httpServer((request, response) => response.end(request.url));
    const proxy = await proxyServer();

    const answer = await client({ env: { HTTP_PROXY: proxy.url.href } }).get(
      new URL('/a?b=c', url),
      {},
    );

    expect(answer.body).toBe('/a?b=c');
    expect(proxy.requests).toEqual([`GET ${url.origin}/a?b=c`]);
  });

  it('leaves the proxy alone for a host in NO_PROXY', async () => {
    const url = await httpServer((_, response) => response.end('in'));
    const proxy = await proxyServer();

    const env = { HTTP_PROXY: proxy.url.href, NO_PROXY: '127.0.0.1' };

    expect((await client({ env }).get(url, {})).body).toBe('in');
    expect(proxy.requests).toEqual([]);
  });

  it('reaches a proxy that itself speaks https', async () => {
    const authority = privateAuthority();
    const identity = authority.issue('localhost');
    const url = await httpsServer(identity, (_, response) => response.end('in'));
    const proxy = await proxyServer({ identity });

    const answer = await client({
      env: { HTTPS_PROXY: proxy.url.href },
      systemCertificates: [authority.certificate],
    }).get(url, {});

    expect(answer.body).toBe('in');
    expect(proxy.requests).toEqual([`CONNECT ${url.host}`]);
  });

  it.each(['https', 'http'])('signs in to the proxy for %s', async (scheme) => {
    const authority = privateAuthority();
    const url =
      scheme === 'https'
        ? await httpsServer(authority.issue('localhost'), (_, response) => response.end('in'))
        : await httpServer((_, response) => response.end('in'));
    const proxy = await proxyServer({ credentials: 'ana:s3cret' });
    const through = (userinfo: string) => {
      const address = `http://${userinfo}${proxy.url.host}`;
      return client({
        env: { HTTPS_PROXY: address, HTTP_PROXY: address },
        systemCertificates: [authority.certificate],
      }).get(url, {});
    };

    expect((await through('ana:s3cret@')).body).toBe('in');
    const refused = await failure(through('ana:wr0ng@'));
    expect(refused.message).toContain('the proxy asks for a user name and password, or refused');
    expect(refused.message).toContain(`through the proxy http://${proxy.url.host}`);
    expect(refused.message).not.toContain('wr0ng');
  });

  it('passes on why the proxy refused the tunnel', async () => {
    const proxy = await proxyServer({ refuseWith: 403 });

    const error = await failure(
      client({ env: { HTTPS_PROXY: proxy.url.href } }).get(new URL('https://outpost.test'), {}),
    );

    expect(error.message).toBe(
      `Could not reach outpost.test through the proxy http://${proxy.url.host} (HTTPS_PROXY): the proxy answered 403 Forbidden.`,
    );
  });

  it('names the proxy when the proxy is down', async () => {
    const proxy = await closedPort();

    const error = await failure(
      client({ env: { HTTPS_PROXY: proxy.href } }).get(new URL('https://outpost.test'), {}),
    );

    expect(error.message).toBe(
      `Could not reach outpost.test through the proxy http://${proxy.host} (HTTPS_PROXY): the connection was refused.`,
    );
  });

  it('gives up on a proxy that accepts the connection and never answers', async () => {
    const proxy = await silentServer();
    const env = { HTTPS_PROXY: `http://ana:s3cret@${proxy.host}` };

    const error = await failure(
      client({ env, connectTimeoutMs: 100 }).get(new URL('https://outpost.test'), {}),
    );

    expect(error.message).toContain('no answer within');
    expect(error.message).toBe(
      `Could not reach outpost.test through the proxy http://${proxy.host} (HTTPS_PROXY): no answer within 0.1 seconds.`,
    );
  });

  it('gives up within a few seconds unless told otherwise', async () => {
    const proxy = await silentServer();
    const started = performance.now();

    await failure(
      client({ env: { HTTPS_PROXY: proxy.href } }).get(new URL('https://outpost.test'), {}),
    );

    expect(performance.now() - started).toBeLessThan(6_000);
  }, 10_000);
});

describe('certificates', () => {
  it('trusts an authority only the operating system knows', async () => {
    const authority = privateAuthority();
    const url = await httpsServer(authority.issue('localhost'), (_, response) =>
      response.end('in'),
    );

    const answer = await client({ systemCertificates: [authority.certificate] }).get(url, {});

    expect(answer.body).toBe('in');
  });

  it('checks the certificate of an Installation reached by IP address', async () => {
    const authority = privateAuthority();
    const url = await httpsServer(
      authority.issue('127.0.0.1'),
      (_, response) => response.end('in'),
      '127.0.0.1',
    );

    const answer = await client({ systemCertificates: [authority.certificate] }).get(url, {});

    expect(answer.body).toBe('in');
  });

  it('has its own message for an authority nobody trusts', async () => {
    const url = await httpsServer(privateAuthority().issue('localhost'), () => undefined);

    const error = await failure(client().get(url, {}));

    expect(error.message).toBe(
      `The certificate of ${url.host} is not trusted. If your company runs its own certificate authority, ` +
        'add it to your operating system or name its file in NODE_EXTRA_CA_CERTS. Connected directly, without a proxy.',
    );
  });

  it('says whose certificate it was when the proxy is the one not trusted', async () => {
    const proxy = await proxyServer({ identity: privateAuthority().issue('localhost') });

    const error = await failure(
      client({ env: { HTTPS_PROXY: proxy.url.href } }).get(new URL('https://outpost.test'), {}),
    );

    expect(error.message).toContain(`The certificate of ${proxy.url.host} is not trusted.`);
  });

  it('tells an expired certificate and one for another host apart', async () => {
    const authority = privateAuthority();
    const trusted = client({ systemCertificates: [authority.certificate] });
    const expired = await httpsServer(
      authority.issue('localhost', { expired: true }),
      () => undefined,
    );
    const other = await httpsServer(authority.issue('other.test'), () => undefined);

    expect((await failure(trusted.get(expired, {}))).message).toContain('has expired.');
    expect((await failure(trusted.get(other, {}))).message).toContain(
      'belongs to a different host.',
    );
  });

  describe('when the environment turns checks off', () => {
    beforeEach(() => vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0'));
    afterEach(() => vi.unstubAllEnvs());

    it('still refuses', async () => {
      const url = await httpsServer(privateAuthority().issue('localhost'), () => undefined);

      expect((await failure(client().get(url, {}))).message).toContain('is not trusted');
    });
  });
});

describe('a stream', () => {
  it.each(['direct', 'proxy'])('outlives every timeout while idle, %s', async (way) => {
    const url = await httpServer((_, response) => {
      response.writeHead(200).write('first');
      setTimeout(() => response.end('second'), 400);
    });
    const proxy = await proxyServer();

    const { body } = await client({
      env: way === 'proxy' ? { HTTP_PROXY: proxy.url.href } : {},
      connectTimeoutMs: 100,
      answerTimeoutMs: 100,
    }).stream(url, {});

    expect((await body.toArray()).join(' ')).toBe('first second');
    expect(proxy.requests).toHaveLength(way === 'proxy' ? 1 : 0);
  });

  it('outlives every timeout while idle inside an https tunnel', async () => {
    const authority = privateAuthority();
    const url = await httpsServer(authority.issue('localhost'), (_, response) => {
      response.writeHead(200).write('first');
      setTimeout(() => response.end('second'), 700);
    });
    const proxy = await proxyServer();

    const { body } = await client({
      env: { HTTPS_PROXY: proxy.url.href },
      systemCertificates: [authority.certificate],
      connectTimeoutMs: 500,
      answerTimeoutMs: 100,
    }).stream(url, {});

    expect((await body.toArray()).join(' ')).toBe('first second');
    expect(proxy.requests).toHaveLength(1);
  });

  it('gives up on a server that never starts one', async () => {
    const error = await failure(client({ answerTimeoutMs: 100 }).stream(await silentServer(), {}));

    expect(error.message).toContain('no answer within');
  });

  it('ends when nothing arrives for longer than heartbeats are apart', async () => {
    const url = await httpServer((_, response) => response.writeHead(200).write('first'));
    const { body } = await client({ streamIdleTimeoutMs: 100 }).stream(url, {});

    await expect(body.toArray()).rejects.toThrow();
  });

  it('ends when the caller cancels it', async () => {
    const url = await httpServer((_, response) => response.writeHead(200).write('first'));
    const cancelled = new AbortController();
    const { body } = await client().stream(url, {}, cancelled.signal);
    setTimeout(() => cancelled.abort(), 50);

    await expect(body.toArray()).rejects.toThrow();
  });
});
