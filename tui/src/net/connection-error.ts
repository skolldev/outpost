import { describeRoute, type Route } from './route.js';

export type FailureKind = 'failed' | 'timeout' | 'certificate';

export class ConnectionError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
  ) {
    super(message);
  }
}

interface Attempt {
  readonly target: URL;
  readonly peer: URL;
  readonly route: Route;
  readonly timedOutAfterMs?: number;
}

const REASONS: Readonly<Record<string, string>> = {
  ECONNREFUSED: 'the connection was refused',
  ECONNRESET: 'the connection was closed',
  EPIPE: 'the connection was closed',
  ENOTFOUND: 'there is no host with that name',
  EAI_AGAIN: 'the host name could not be looked up',
  EHOSTUNREACH: 'the host is unreachable',
  ENETUNREACH: 'the network is unreachable',
  ETIMEDOUT: 'no answer',
};

const UNTRUSTED = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_UNTRUSTED',
]);

const INVALID: Readonly<Record<string, string>> = {
  CERT_HAS_EXPIRED: 'has expired',
  CERT_NOT_YET_VALID: 'is not valid yet',
  ERR_TLS_CERT_ALTNAME_INVALID: 'belongs to a different host',
};

export function explain(error: unknown, attempt: Attempt): ConnectionError {
  if (error instanceof ConnectionError) {
    return error;
  }
  const code = codeOf(error);
  const certificate = certificateProblem(code, attempt.peer);
  if (certificate) {
    return new ConnectionError(
      'certificate',
      `${certificate} Connected ${describeRoute(attempt.route)}.`,
    );
  }
  const unreachable = `Could not reach ${attempt.target.host} ${describeRoute(attempt.route)}`;
  if (attempt.timedOutAfterMs !== undefined) {
    return new ConnectionError(
      'timeout',
      `${unreachable}: no answer within ${attempt.timedOutAfterMs / 1_000} seconds.`,
    );
  }
  return new ConnectionError('failed', `${unreachable}: ${reasonFor(error, code)}.`);
}

function reasonFor(error: unknown, code: string | undefined): string {
  return (
    (code && REASONS[code]) || code || (error instanceof Error ? error.message : 'unknown error')
  );
}

function certificateProblem(code: string | undefined, peer: URL): string | undefined {
  if (code && UNTRUSTED.has(code)) {
    return (
      `The certificate of ${peer.host} is not trusted. If your company runs its own certificate authority, ` +
      'add it to your operating system or name its file in NODE_EXTRA_CA_CERTS.'
    );
  }
  return code && INVALID[code] ? `The certificate of ${peer.host} ${INVALID[code]}.` : undefined;
}

function codeOf(error: unknown): string | undefined {
  const first = error instanceof AggregateError ? error.errors[0] : error;
  const code = (first as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}
