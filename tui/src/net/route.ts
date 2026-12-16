import { BlockList, isIP } from 'node:net';

export type ProcessEnv = Readonly<Record<string, string | undefined>>;

export interface Proxy {
  readonly url: URL;
  readonly variable: string;
  readonly authorization?: string;
}

export type Route = { readonly proxy: Proxy } | { readonly proxy?: undefined };

export class ProxyVariableError extends Error {}

export function routeTo(target: URL, env: ProcessEnv): Route {
  const name = target.protocol === 'https:' ? 'HTTPS_PROXY' : 'HTTP_PROXY';
  const variable = [name, name.toLowerCase()].find((candidate) => env[candidate]?.trim());
  if (!variable || bypassesProxy(target, env['NO_PROXY'] || env['no_proxy'] || '')) {
    return {};
  }
  return { proxy: parseProxy(variable, env[variable]?.trim() ?? '') };
}

export function describeRoute(route: Route): string {
  return route.proxy
    ? `through the proxy ${route.proxy.url.protocol}//${route.proxy.url.host} (${route.proxy.variable})`
    : 'directly, without a proxy';
}

export function portOf(url: URL): number {
  return Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
}

export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

function parseProxy(variable: string, value: string): Proxy {
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  if (!URL.canParse(address)) {
    throw new ProxyVariableError(`${variable} is not a valid proxy address.`);
  }
  const url = new URL(address);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ProxyVariableError(
      `${variable} names a ${url.protocol}// proxy. Outpost can use http:// and https:// proxies.`,
    );
  }
  if (`${url.pathname}${url.search}${url.hash}`.includes('@')) {
    throw new ProxyVariableError(
      `${variable} is not a valid proxy address. Percent-encode special characters in its password.`,
    );
  }
  if (!url.username && !url.password) {
    return { url, variable };
  }
  const credentials = `${decoded(url.username)}:${decoded(url.password)}`;
  return {
    url,
    variable,
    authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
  };
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function bypassesProxy(target: URL, noProxy: string): boolean {
  const host = hostOf(target).toLowerCase().replace(/\.$/, '');
  const port = portOf(target);
  return noProxy
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .some((entry) => entry === '*' || matches(entry, host, port));
}

function matches(entry: string, host: string, port: number): boolean {
  if (entry.includes('/')) {
    return inSubnet(entry, host);
  }
  const withPort = /^(\[.+\]|[^:]+):(\d+)$/.exec(entry);
  if (withPort && Number(withPort[2]) !== port) {
    return false;
  }
  const name = (withPort?.[1] ?? entry).replace(/^\[|\]$/g, '').replace(/^\*?\./, '');
  return host === name || (!isIP(host) && host.endsWith(`.${name}`));
}

function inSubnet(entry: string, host: string): boolean {
  const [network = '', prefix = ''] = entry.split('/');
  const family = isIP(network);
  const bits = Number(prefix);
  if (
    !family ||
    isIP(host) !== family ||
    !/^\d+$/.test(prefix) ||
    bits > (family === 4 ? 32 : 128)
  ) {
    return false;
  }
  const type = family === 4 ? 'ipv4' : 'ipv6';
  const subnet = new BlockList();
  subnet.addSubnet(network, bits, type);
  return subnet.check(host, type);
}
