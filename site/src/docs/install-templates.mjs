import { parse, parseAllDocuments, stringify } from 'yaml';

export function installTemplates(compose, manifest) {
  function docker(local, external) {
    const file = parse(compose);
    const app = file.services.outpost;
    app.ports = [local ? '127.0.0.1:@@PORT@@:8080' : '127.0.0.1:8080:8080'];
    app.environment.OUTPOST_PUBLIC_URL = '@@PUBLIC_URL@@';
    app.environment.OUTPOST_ADMIN_EMAIL = '@@ADMIN_EMAIL@@';
    app.environment.OUTPOST_ADMIN_PASSWORD = '@@ADMIN_PASSWORD@@';
    if (external) {
      delete file.services.db;
      delete file.volumes;
      delete app.depends_on;
      app.environment.OUTPOST_DB_URL = 'jdbc:postgresql://@@DB_HOST@@:5432/outpost';
      app.environment.OUTPOST_DB_PASSWORD = '${OUTPOST_DB_PASSWORD:?Set OUTPOST_DB_PASSWORD}';
    } else {
      file.services.db.environment.POSTGRES_PASSWORD = '@@DB_PASSWORD@@';
      app.environment.OUTPOST_DB_PASSWORD = '@@DB_PASSWORD@@';
    }
    return stringify(file);
  }

  function kubernetes(local) {
    const docs = parseAllDocuments(manifest).map(doc => doc.toJS());
    const resource = kind => docs.find(doc => doc.kind === kind);
    resource('Secret').stringData['admin-password'] = '@@ADMIN_PASSWORD@@';
    const env = resource('Deployment').spec.template.spec.containers[0].env;
    const variable = name => env.find(item => item.name === name);
    variable('OUTPOST_DB_URL').value = 'jdbc:postgresql://@@DB_HOST@@:5432/outpost';
    variable('OUTPOST_PUBLIC_URL').value = '@@PUBLIC_URL@@';
    variable('OUTPOST_ADMIN_EMAIL').value = '@@ADMIN_EMAIL@@';
    const ingress = resource('Ingress').spec;
    ingress.tls[0].hosts = ['@@HOST@@'];
    ingress.rules[0].host = '@@HOST@@';
    return docs.filter(doc => !local || doc.kind !== 'Ingress').map(doc => stringify(doc)).join('---\n');
  }

  return {
    compose: {
      local: { bundled: docker(true, false), external: docker(true, true) },
      production: { bundled: docker(false, false), external: docker(false, true) },
    },
    kubernetes: {
      local: { external: kubernetes(true) },
      production: { external: kubernetes(false) },
    },
  };
}
