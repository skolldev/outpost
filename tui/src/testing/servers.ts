import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  createServer as createHttpServer,
  request,
  type RequestListener,
  type Server,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import {
  connect,
  createServer as createTcpServer,
  type AddressInfo,
  type Server as TcpServer,
  type Socket,
} from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

export interface Identity {
  readonly key: string;
  readonly cert: string;
}

export interface Authority {
  readonly certificate: string;
  issue(host: string, options?: { expired?: boolean }): Identity;
}

export function privateAuthority(): Authority {
  const directory = mkdtempSync(join(tmpdir(), 'outpost-tui-ca-'));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  const file = (name: string) => join(directory, name);
  const openssl = (...args: string[]) =>
    execFileSync('openssl', args, { cwd: directory, stdio: 'pipe' });
  const read = (name: string) => readFileSync(file(name), 'utf8');
  const newKey = ['-newkey', 'rsa:2048', '-nodes'];

  writeFileSync(
    file('ca.cnf'),
    `[req]
distinguished_name=dn
x509_extensions=extensions
prompt=no
[dn]
CN=Corp CA
[extensions]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign
[ca]
default_ca=authority
[authority]
certificate=ca.pem
private_key=ca.key
database=index.txt
serial=serial
new_certs_dir=.
default_md=sha256
policy=policy
unique_subject=no
[policy]
commonName=supplied
`,
  );
  writeFileSync(file('index.txt'), '');
  writeFileSync(file('serial'), '07\n');
  openssl(
    'req',
    '-x509',
    ...newKey,
    '-days',
    '2',
    '-config',
    file('ca.cnf'),
    '-keyout',
    file('ca.key'),
    '-out',
    file('ca.pem'),
  );

  return {
    certificate: read('ca.pem'),
    issue(host, { expired = false } = {}) {
      writeFileSync(
        file('leaf.ext'),
        `subjectAltName=${/^[\d.]+$/.test(host) ? 'IP' : 'DNS'}:${host}\n`,
      );
      openssl(
        'req',
        ...newKey,
        '-subj',
        `/CN=${host}`,
        '-keyout',
        file('leaf.key'),
        '-out',
        file('leaf.csr'),
      );
      openssl(
        'ca',
        '-batch',
        '-notext',
        '-config',
        file('ca.cnf'),
        '-in',
        file('leaf.csr'),
        ...(expired
          ? ['-startdate', '20200101000000Z', '-enddate', '20200102000000Z']
          : ['-days', '2']),
        '-extfile',
        file('leaf.ext'),
        '-out',
        file('leaf.pem'),
      );
      return { key: read('leaf.key'), cert: read('leaf.pem') };
    },
  };
}

export async function httpServer(listener: RequestListener): Promise<URL> {
  return new URL(`http://127.0.0.1:${await listen(createHttpServer(listener))}`);
}

export async function httpsServer(
  identity: Identity,
  listener: RequestListener,
  host = 'localhost',
): Promise<URL> {
  return new URL(`https://${host}:${await listen(createHttpsServer(identity, listener))}`);
}

export async function silentServer(): Promise<URL> {
  return new URL(`http://127.0.0.1:${await listen(createTcpServer())}`);
}

export async function closedPort(): Promise<URL> {
  const server = createTcpServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return new URL(`http://127.0.0.1:${port}`);
}

export interface RecordingProxy {
  readonly url: URL;
  readonly requests: string[];
}

export async function proxyServer(
  options: { credentials?: string; identity?: Identity; refuseWith?: number } = {},
): Promise<RecordingProxy> {
  const requests: string[] = [];
  const refusal = (authorization: string | undefined) =>
    options.refuseWith ??
    (options.credentials && authorization !== `Basic ${btoa(options.credentials)}`
      ? 407
      : undefined);

  const forward: RequestListener = (incoming, outgoing) => {
    requests.push(`${incoming.method} ${incoming.url}`);
    const refused = refusal(incoming.headers['proxy-authorization']);
    if (refused) {
      outgoing.writeHead(refused).end();
      return;
    }
    incoming.pipe(
      request(incoming.url ?? '', { headers: incoming.headers }, (answer) => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(outgoing);
      }),
    );
  };
  const server: Server = options.identity
    ? createHttpsServer(options.identity, forward)
    : createHttpServer(forward);
  server.on('connect', (incoming, client: Socket) => {
    requests.push(`CONNECT ${incoming.url}`);
    const refused = refusal(incoming.headers['proxy-authorization']);
    if (refused) {
      client.end(`HTTP/1.1 ${refused} Refused\r\n\r\n`);
      return;
    }
    const upstream = connect(Number(incoming.url?.split(':').at(-1)), '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection established\r\n\r\n');
      upstream.pipe(client).pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  const scheme = options.identity ? 'https://localhost' : 'http://127.0.0.1';
  return { url: new URL(`${scheme}:${await listen(server)}`), requests };
}

async function listen(server: TcpServer | Server): Promise<number> {
  const sockets = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    sockets.forEach((socket) => socket.destroy());
    server.close();
  });
  return (server.address() as AddressInfo).port;
}
