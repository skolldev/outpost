const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const host = new RegExp(`^${label}(?:\\.${label})*$`, 'i');

export function password() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function installation({ platform, mode, database, url, email, dbHost, adminPassword, dbPassword }, templates) {
  const local = mode === 'local';
  const kube = platform === 'kubernetes';
  const external = kube || database === 'external';
  if (email.length > 254 || !/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@[a-z0-9.-]+$/i.test(email) || !host.test(email.split('@')[1])) {
    throw new Error('Enter an admin email such as you@example.com.');
  }
  if (external && (dbHost.length > 253 || !host.test(dbHost))) {
    throw new Error('Enter the PostgreSQL host name without a protocol or port.');
  }
  const match = local ? /^http:\/\/localhost:(\d{1,5})\/?$/.exec(url) : /^https:\/\/([a-z0-9.-]+)\/?$/i.exec(url);
  if (local && (!match || !/^[1-9]/.test(match[1]) || Number(match[1]) > 65535)) {
    throw new Error('Use http://localhost with a port from 1 to 65535, such as http://localhost:8080.');
  }
  if (!local && (!match || !host.test(match[1]) || match[1].length > 253 || !match[1].includes('.') || /^\d+$/.test(match[1].split('.').at(-1)))) {
    throw new Error('Use an HTTPS host such as https://outpost.example.com without a path or port.');
  }
  const address = url.replace(/\/$/, '').toLowerCase();
  const port = local ? match[1] : '8080';
  const template = templates[platform][mode][external ? 'external' : 'bundled'];
  const values = {
    ADMIN_EMAIL: email, ADMIN_PASSWORD: adminPassword, DB_PASSWORD: dbPassword,
    DB_HOST: dbHost, PUBLIC_URL: address, HOST: match[1].toLowerCase(), PORT: port,
  };
  const yaml = template.replace(/@@([A-Z_]+)@@/g, (_, key) => values[key]);
  const commands = kube
    ? ['kubectl apply -f outpost.yaml', 'kubectl rollout status deployment/outpost']
    : ['docker compose up -d'];
  if (local && kube) commands.push(`kubectl port-forward service/outpost ${port}:8080`);
  else commands.push(`curl -i ${address}/readyz`);
  return { yaml, commands: commands.join('\n'), address, filename: kube ? 'outpost.yaml' : 'compose.yml' };
}
