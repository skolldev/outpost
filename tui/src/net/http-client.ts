import { request, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import type { SecureContext } from 'node:tls';
import { connect, proxyRefusal, type Connection } from './connect.js';
import { explain } from './connection-error.js';
import { describeRoute, type ProcessEnv } from './route.js';

export interface HttpOptions {
  readonly env: ProcessEnv;
  readonly trust: SecureContext;
  readonly connectTimeoutMs?: number;
  readonly answerTimeoutMs?: number;
  readonly streamIdleTimeoutMs?: number;
}

export interface AnswerHead {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly route: string;
}

export interface Answer extends AnswerHead {
  readonly body: string;
}

export interface StreamedAnswer extends AnswerHead {
  readonly body: IncomingMessage;
}

type Headers = Readonly<Record<string, string>>;

interface Sending {
  readonly method: 'GET' | 'PATCH';
  readonly headers: Headers;
  readonly body?: string;
}

const CONNECT_TIMEOUT_MS = 5_000;
const ANSWER_TIMEOUT_MS = 15_000;
const STREAM_IDLE_TIMEOUT_MS = 60_000;

export class HttpClient {
  constructor(private readonly options: HttpOptions) {}

  get(url: URL, headers: Headers, signal?: AbortSignal): Promise<Answer> {
    return this.answer(url, { method: 'GET', headers }, signal);
  }

  patch(url: URL, headers: Headers, json: unknown, signal?: AbortSignal): Promise<Answer> {
    const body = JSON.stringify(json);
    const contentHeaders = {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(body)),
    };
    return this.answer(
      url,
      { method: 'PATCH', headers: { ...headers, ...contentHeaders }, body },
      signal,
    );
  }

  private answer(url: URL, sending: Sending, signal?: AbortSignal): Promise<Answer> {
    return this.exchange(url, sending, signal, async (message, route) => ({
      ...head(message, route),
      body: await text(message),
    }));
  }

  stream(url: URL, headers: Headers, signal?: AbortSignal): Promise<StreamedAnswer> {
    return this.exchange(url, { method: 'GET', headers }, signal, (message, route) => {
      const idleTimeoutMs = this.options.streamIdleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS;
      message.socket.setTimeout(idleTimeoutMs, () => message.socket.destroy());
      return Promise.resolve({ ...head(message, route), body: message });
    });
  }

  private async exchange<T>(
    url: URL,
    sending: Sending,
    signal: AbortSignal | undefined,
    receive: (message: IncomingMessage, route: string) => Promise<T>,
  ): Promise<T> {
    const connection = await connect(url, {
      env: this.options.env,
      trust: this.options.trust,
      timeoutMs: this.options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
      signal,
    });
    const timeoutMs = this.options.answerTimeoutMs ?? ANSWER_TIMEOUT_MS;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      connection.socket.destroy();
    }, timeoutMs);
    try {
      return await receive(
        await send(url, sending, connection, signal),
        describeRoute(connection.route),
      );
    } catch (error) {
      connection.socket.destroy();
      signal?.throwIfAborted();
      throw explain(error, {
        target: url,
        peer: url,
        route: connection.route,
        timedOutAfterMs: timedOut ? timeoutMs : undefined,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

function head(message: IncomingMessage, route: string): AnswerHead {
  return { status: message.statusCode ?? 0, headers: message.headers, route };
}

function send(
  url: URL,
  { method, headers, body }: Sending,
  { socket, route }: Connection,
  signal: AbortSignal | undefined,
): Promise<IncomingMessage> {
  const path = `${url.pathname}${url.search}`;
  const forwardingProxy = url.protocol === 'http:' ? route.proxy : undefined;
  return new Promise((resolve, reject) => {
    const sent = request({
      method,
      path: forwardingProxy ? `${url.origin}${path}` : path,
      headers: {
        ...headers,
        host: url.host,
        connection: 'close',
        ...(forwardingProxy?.authorization
          ? { 'proxy-authorization': forwardingProxy.authorization }
          : {}),
      },
      createConnection: () => socket,
      signal,
    });
    sent.on('error', reject);
    sent.once('response', (message) => {
      if (forwardingProxy && message.statusCode === 407) {
        reject(new Error(proxyRefusal(407)));
      } else {
        resolve(message);
      }
    });
    sent.end(body);
  });
}
