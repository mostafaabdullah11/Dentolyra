// Run from any directory with Node 24. Never print an interpolated Compose model or a secret.
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const file = join(import.meta.dirname, '.env');
const mode = process.argv[2] ?? 'check';
const secret = () => randomBytes(32).toString('hex');
const hostname = /^(?:[a-z0-9][a-z0-9-]*\.)+ts\.net$/;
function insist(condition, message) {
  if (!condition) throw new Error(message);
}

function generate(site) {
  insist(hostname.test(site ?? ''), 'Use the fully qualified Tailscale host name ending in .ts.net.');
  return {
    SITE_ADDRESS: site, CADDY_TLS: 'internal', SEED_SYNTHETIC_DATA: 'false', REQUIRE_TWO_STEP: 'true',
    DB_PASSWORD: secret(), OTP_HASH_KEY: secret(), STORAGE_CURRENT_KEY: 'k1',
    STORAGE_KEY_K1: randomBytes(32).toString('base64'), BACKUP_PASSPHRASE: secret(),
    BACKUP_DIR: '/srv/dentolyra/backups', METRICS_TOKEN: secret(), CLINIC_TIMEZONE: 'Africa/Cairo',
    EMAIL_PROVIDER: 'None',
  };
}

function validate(model) {
  const { api, db, caddy, nightly, ops } = model.services;
  insist(model.name === 'dentolyra-private', 'Keep the deployment separate from staging.');
  insist(api && db && caddy && nightly && ops, 'Missing an application or backup service.');
  const app = api.environment;
  const site = caddy.environment.SITE_ADDRESS;
  insist(hostname.test(site) && app.Clinic__PublicUrl === 'https://' + site, 'Check the VPN host and HTTPS URL.');
  const fixed = {
    ASPNETCORE_ENVIRONMENT: 'Production', Database__SeedDemoData: 'false', Database__ResetOnStartup: 'false',
    Clinic__DemoMode: 'false', Clinic__RejectDemoData: 'true', Clinic__SetupInBrowser: 'false',
    Auth__RequireTwoStep: 'true', Sessions__CookieSecure: 'Always',
  };
  for (const [key, expected] of Object.entries(fixed)) insist(app[key] === expected, 'Invalid release setting ' + key);
  const ports = Object.values(model.services).flatMap(s => s.ports ?? []);
  insist(ports.length === 1 && caddy.ports?.[0]?.host_ip === '127.0.0.1' &&
    Number(ports[0].published) === 5191 && Number(ports[0].target) === 8081, 'Unexpected port exposure.');
  insist(caddy.volumes.some(v => v.target === '/etc/caddy/Caddyfile' && v.read_only && /private[\\/]Caddyfile$/.test(v.source)), 'Missing private gateway rules.');
  insist(model.volumes.pgdata.name === 'dentolyra-private_pgdata', 'Unexpected database volume.');
  const keys = [db.environment.POSTGRES_PASSWORD, app.Otp__HashKey, nightly.environment.DENTAL_BACKUP_PASSPHRASE, app.Ops__MetricsToken];
  insist(keys.every(k => /^[a-f0-9]{64}$/i.test(k) && !/^(.)\1+$/.test(k)) && new Set(keys).size === keys.length,
    'Generate separate random secrets with init.');
  const storage = app['Storage__Keys__' + app.Storage__CurrentKey];
  insist(storage && Buffer.from(storage, 'base64').length === 32, 'Missing 32-byte active storage key.');
  insist(ops.environment.DENTAL_BACKUP_PASSPHRASE === keys[2] &&
    nightly.environment.ConnectionStrings__Clinic === app.ConnectionStrings__Clinic &&
    ops.environment.ConnectionStrings__Clinic === app.ConnectionStrings__Clinic, 'Backup settings differ from the API.');
  insist(nightly.volumes.some(v => v.target === '/backups' && v.type === 'bind' && !v.read_only && v.source !== root && !v.source.startsWith(root + '/')),
    'Configure a writable backup directory outside the source tree.');
  insist(app.Email__Provider === 'None' || (app.Email__Provider === 'Smtp' && app.Email__FromAddress && app.Email__Smtp__Host &&
    ['StartTls', 'SslOnConnect'].includes(app.Email__Smtp__Security)), 'Check the mail provider and encrypted SMTP transport.');
}

function main() {
  if (mode === 'init') {
    const values = generate(process.argv[3]);
    insist(!existsSync(file), 'Private environment already exists. Keep its original keys.');
    writeFileSync(file, Object.entries(values).map(([k,v]) => k + '=' + v).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
    console.log('Created deploy/private/.env. Protect a separate offline copy before starting the clinic.');
    return;
  }
  insist(mode === 'check' || mode === 'sample', 'Use init <host.ts.net>, check, or sample.');
  const sample = mode === 'sample';
  insist(sample || existsSync(file), 'Run init on the deployment host first.');
  const binary = process.env.COMPOSE_BINARY;
  const args = [...(binary ? [] : ['compose']), '--env-file', sample ? 'deploy/staging/.env.example' : file,
    '-f', 'deploy/staging/compose.yaml', '-f', 'deploy/private/compose.yaml', '--profile', 'ops', '--profile', 'nightly',
    'config', '--format', 'json'];
  const env = sample ? { ...process.env, ...generate('dentolyra.example.ts.net') } : process.env;
  const result = spawnSync(binary || 'docker', args, { cwd: root, encoding: 'utf8', env });
  insist(result.status === 0, 'Cannot render private configuration. Check Docker Compose and the environment file.');
  const model = JSON.parse(result.stdout);
  validate(model);
  if (sample) {
    for (const change of [
      m => { m.services.api.environment.Database__SeedDemoData = 'true'; },
      m => { m.services.api.environment.Auth__RequireTwoStep = 'false'; },
      m => { m.services.caddy.ports[0].host_ip = '0.0.0.0'; },
      m => { m.services.db.ports = [{ published: 5432 }]; },
    ]) {
      const bad = structuredClone(model);
      change(bad);
      let rejected = false;
      try { validate(bad); } catch { rejected = true; }
      insist(rejected, 'Unsafe configuration accepted.');
    }
  }
  console.log((sample ? 'Synthetic configuration' : 'Private configuration') + ' passed. No containers or VPN connections were started.');
}

try { main(); }
catch (e) {
  console.error(e instanceof SyntaxError ? 'Invalid Compose output.' : e.message);
  process.exitCode = 1;
}
