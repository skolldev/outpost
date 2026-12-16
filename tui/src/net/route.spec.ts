import { describe, expect, it } from 'vitest';
import { describeRoute, ProxyVariableError, routeTo, type ProcessEnv } from './route.js';

const HTTPS = 'https://outpost.corp.example';

function proxyFor(target: string, env: ProcessEnv): string | undefined {
  return routeTo(new URL(target), env).proxy?.url.host;
}

describe('routeTo', () => {
  it('connects directly when no proxy variable is set', () => {
    expect(proxyFor(HTTPS, {})).toBeUndefined();
    expect(proxyFor(HTTPS, { HTTPS_PROXY: ' ' })).toBeUndefined();
  });

  it.each([
    [HTTPS, 'HTTPS_PROXY'],
    [HTTPS, 'https_proxy'],
    ['http://outpost.corp.example', 'HTTP_PROXY'],
    ['http://outpost.corp.example', 'http_proxy'],
  ])('sends %s through the proxy in %s', (target, variable) => {
    expect(proxyFor(target, { [variable]: 'http://proxy:8080' })).toBe('proxy:8080');
  });

  it('takes the variable that matches the scheme of the Installation', () => {
    const env = { HTTPS_PROXY: 'http://secure:1', HTTP_PROXY: 'http://plain:2' };
    expect(proxyFor(HTTPS, env)).toBe('secure:1');
    expect(proxyFor('http://outpost.corp.example', env)).toBe('plain:2');
  });

  it('reads a proxy written without a scheme', () => {
    expect(proxyFor(HTTPS, { HTTPS_PROXY: 'proxy.corp.example:3128' })).toBe(
      'proxy.corp.example:3128',
    );
  });

  it.each([
    ['*', HTTPS],
    ['outpost.corp.example', HTTPS],
    ['corp.example', HTTPS],
    ['.corp.example', HTTPS],
    ['*.corp.example', HTTPS],
    ['OUTPOST.corp.example', HTTPS],
    ['other.example, outpost.corp.example', HTTPS],
    ['other.example outpost.corp.example', HTTPS],
    ['outpost.corp.example:443', HTTPS],
    ['10.1.2.3', 'https://10.1.2.3:8443'],
    ['10.0.0.0/8', 'https://10.1.2.3:8443'],
    ['[::1]:8443', 'https://[::1]:8443'],
    ['fd00::/8', 'https://[fd12::1]'],
  ])('skips the proxy when NO_PROXY is %s', (noProxy, target) => {
    expect(proxyFor(target, { HTTPS_PROXY: 'http://proxy:8080', NO_PROXY: noProxy })).toBe(
      undefined,
    );
  });

  it.each([
    ['', HTTPS],
    ['example.org', HTTPS],
    ['post.corp.example', HTTPS],
    ['outpost.corp.example:8443', HTTPS],
    ['10.0.0.0/8', 'https://11.1.2.3'],
    ['10.0.0.0/99', 'https://10.1.2.3'],
    ['10.0.0.0/', 'https://10.1.2.3'],
    ['2.3', 'https://10.1.2.3'],
  ])('keeps the proxy when NO_PROXY is "%s"', (noProxy, target) => {
    expect(proxyFor(target, { HTTPS_PROXY: 'http://proxy:8080', NO_PROXY: noProxy })).toBe(
      'proxy:8080',
    );
  });

  it('names the proxy and its variable without its credentials', () => {
    const route = routeTo(new URL(HTTPS), { https_proxy: 'http://ana:s%40crt@proxy:8080' });

    expect(describeRoute(route)).toBe('through the proxy http://proxy:8080 (https_proxy)');
    expect(route.proxy?.authorization).toBe(`Basic ${btoa('ana:s@crt')}`);
  });

  it('names the variable but not its value when it cannot be used', () => {
    const route = (value: string) => () => routeTo(new URL(HTTPS), { HTTPS_PROXY: value });

    expect(route('http://ana:s3cret@pro xy')).toThrow(ProxyVariableError);
    expect(route('http://ana:s3cret@pro xy')).toThrow('HTTPS_PROXY is not a valid proxy address.');
    expect(route('http://ana:123#x@proxy:8080')).toThrow(
      'HTTPS_PROXY is not a valid proxy address. Percent-encode special characters in its password.',
    );
    expect(route('socks5://ana:s3cret@proxy')).toThrow(
      'HTTPS_PROXY names a socks5:// proxy. Outpost can use http:// and https:// proxies.',
    );
  });
});
