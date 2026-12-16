import { createSecureContext, getCACertificates, type SecureContext } from 'node:tls';

type CertificateStore = 'default' | 'system';

export function trustNodeAndOperatingSystem(
  read: (store: CertificateStore) => string[] = getCACertificates,
): SecureContext {
  return createSecureContext({ ca: [...new Set([...read('default'), ...read('system')])] });
}
