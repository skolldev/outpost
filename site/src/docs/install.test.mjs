import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';
import { installation, password } from './install.mjs';
import { installTemplates } from './install-templates.mjs';

const example = name => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8');
const templates = installTemplates(example('compose.yml'), example('kubernetes.yaml'));
const defaults = {
  platform: 'compose', mode: 'local', database: 'bundled', url: 'http://localhost:9000',
  email: 'dev+outpost@example.com', dbHost: 'db.internal', adminPassword: password(), dbPassword: password(),
};
const generate = options => installation({ ...defaults, ...options }, templates);

for (const mode of ['local', 'production']) {
  const local = mode === 'local';
  const url = local ? defaults.url : 'https://errors.example.com';
  for (const database of ['bundled', 'external']) {
    test(mode + ' Compose with ' + database + ' PostgreSQL', () => {
      const { yaml, commands } = generate({ mode, database, url });
      assert.doesNotMatch(yaml, /@@|<strong-password>/);
      const { services, volumes } = parse(yaml);
      const app = services.outpost;
      assert.deepEqual(app.ports, [local ? '127.0.0.1:9000:8080' : '127.0.0.1:8080:8080']);
      assert.equal(app.environment.OUTPOST_ADMIN_EMAIL, defaults.email);
      assert.equal(app.environment.OUTPOST_PUBLIC_URL, url);
      assert.equal(app.environment.OUTPOST_ADMIN_PASSWORD, defaults.adminPassword);
      assert.ok(commands.endsWith(url + '/readyz'));
      if (database === 'external') {
        assert.ok(!services.db && !volumes && !app.depends_on);
        assert.equal(app.environment.OUTPOST_DB_URL, 'jdbc:postgresql://db.internal:5432/outpost');
        assert.match(app.environment.OUTPOST_DB_PASSWORD, /OUTPOST_DB_PASSWORD:\?/);
      } else {
        assert.equal(services.db.environment.POSTGRES_PASSWORD, defaults.dbPassword);
        assert.equal(app.environment.OUTPOST_DB_PASSWORD, defaults.dbPassword);
        assert.notEqual(defaults.dbPassword, defaults.adminPassword);
        assert.equal(app.depends_on.db.condition, 'service_healthy');
      }
    });
  }

  test(mode + ' Kubernetes with external PostgreSQL', () => {
    const { yaml, commands } = generate({ platform: 'kubernetes', mode, url });
    assert.doesNotMatch(yaml, /@@|<strong-password>|<postgres-host>/);
    const [secret, deployment, service, ingress] = parseAllDocuments(yaml).map(doc => doc.toJS());
    assert.equal(secret.stringData['admin-password'], defaults.adminPassword);
    assert.equal(secret.stringData['db-password'], '<database-password>');
    assert.equal(deployment.spec.replicas, 1);
    assert.equal(deployment.spec.strategy.type, 'Recreate');
    const env = deployment.spec.template.spec.containers[0].env;
    assert.equal(env.find(item => item.name === 'OUTPOST_PUBLIC_URL').value, url);
    assert.equal(service.spec.ports[0].port, 8080);
    if (local) {
      assert.equal(ingress, undefined);
      assert.match(commands, /port-forward service\/outpost 9000:8080/);
    } else {
      assert.deepEqual(ingress.spec.tls[0].hosts, ['errors.example.com']);
      assert.equal(ingress.spec.rules[0].host, 'errors.example.com');
    }
  });
}

test('invalid input cannot add configuration or shell commands', () => {
  for (const url of ['http://localhost:0', 'http://localhost:65536', 'http://localhost:8000; echo']) {
    assert.throws(() => generate({ url }), /localhost/);
  }
  for (const url of ['http://example.org', 'https://example.org/app', 'https://bad-.example', 'https://example.org?x']) {
    assert.throws(() => generate({ mode: 'production', url }), /HTTPS/);
  }
  assert.throws(() => generate({ email: 'x"@example.org' }), /email/);
  assert.throws(() => generate({ database: 'external', dbHost: 'db:1234' }), /host/);
});
