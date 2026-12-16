import { request, STATUS_CODES } from 'node:http';
import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { connect as connectTls, type SecureContext } from 'node:tls';
import { ConnectionError, explain } from './connection-error.js';
import {
  hostOf,
  portOf,
  ProxyVariableError,
  routeTo,
  type Environment,
  type Route,
} from './route.js';

export interface ConnectOptions {
  readonly env: Environment;
  readonly trust: SecureContext;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

export interface Connection {
  readonly socket: Socket;
  readonly route: Route;
}

export async function connect(target: URL, options: ConnectOptions): Promise<Connection> {
  const route = plannedRoute(target, options.env);
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const stop = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
  const opened = new Set<Socket>();
  const track = <S extends Socket>(socket: S): S => {
    opened.add(socket);
    return socket;
  };
  let peer = route.proxy?.url ?? target;
  try {
    let socket = track(await openTcp(peer, stop));
    if (peer.protocol === 'https:') {
      socket = track(await openTls(socket, peer, options.trust, stop));
    }
    if (route.proxy && target.protocol === 'https:') {
      await openTunnel(socket, target, route.proxy.authorization, stop);
      peer = target;
      socket = track(await openTls(socket, target, options.trust, stop));
    }
    return { socket, route };
  } catch (error) {
    opened.forEach((socket) => socket.destroy());
    options.signal?.throwIfAborted();
    throw explain(error, {
      target,
      peer,
      route,
      timedOutAfterMs: deadline.aborted ? options.timeoutMs : undefined,
    });
  }
}

export function proxyRefusal(status: number): string {
  return status === 407
    ? 'the proxy asks for a user name and password, or refused the ones in its address'
    : `the proxy answered ${status} ${STATUS_CODES[status] ?? ''}`.trimEnd();
}

function plannedRoute(target: URL, env: Environment): Route {
  try {
    return routeTo(target, env);
  } catch (error) {
    if (error instanceof ProxyVariableError) {
      throw new ConnectionError('failed', error.message);
    }
    throw error;
  }
}

function openTcp(to: URL, stop: AbortSignal): Promise<Socket> {
  const socket = connectTcp({
    host: hostOf(to),
    port: portOf(to),
    autoSelectFamilyAttemptTimeout: 1_000,
  });
  return settled(socket, 'connect', stop);
}

function openTls(over: Socket, to: URL, trust: SecureContext, stop: AbortSignal): Promise<Socket> {
  const host = hostOf(to);
  const socket = connectTls({
    socket: over,
    host,
    ...(isIP(host) ? {} : { servername: host }),
    secureContext: trust,
    rejectUnauthorized: true,
    ALPNProtocols: ['http/1.1'],
  });
  return settled(socket, 'secureConnect', stop);
}

function openTunnel(
  over: Socket,
  to: URL,
  authorization: string | undefined,
  stop: AbortSignal,
): Promise<void> {
  const authority = `${to.hostname}:${portOf(to)}`;
  return new Promise((resolve, reject) => {
    const tunnel = request({
      method: 'CONNECT',
      path: authority,
      headers: {
        host: authority,
        ...(authorization ? { 'proxy-authorization': authorization } : {}),
      },
      createConnection: () => over,
      signal: stop,
    });
    tunnel.once('connect', ({ statusCode = 0 }) => {
      if (statusCode >= 200 && statusCode < 300) {
        resolve();
      } else {
        reject(new Error(proxyRefusal(statusCode)));
      }
    });
    tunnel.once('error', reject);
    tunnel.end();
  });
}

function settled<S extends Socket>(
  socket: S,
  ready: 'connect' | 'secureConnect',
  stop: AbortSignal,
): Promise<S> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      stop.removeEventListener('abort', aborted);
      socket.off('error', failed).off('close', closed).off(ready, succeeded);
      settle();
    };
    const fail = (reason: unknown) =>
      finish(() => {
        socket.on('error', () => undefined).destroy();
        reject(reason);
      });
    const aborted = () => fail(stop.reason);
    const failed = (error: Error) => fail(error);
    const closed = () => fail(new Error('the connection was closed'));
    const succeeded = () => finish(() => resolve(socket));
    socket.once('error', failed).once('close', closed).once(ready, succeeded);
    if (stop.aborted) {
      aborted();
    } else {
      stop.addEventListener('abort', aborted, { once: true });
    }
  });
}
