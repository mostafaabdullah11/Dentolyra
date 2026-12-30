// Rehearses the first production day on this computer, without Docker and without touching any other database:
//   node deploy/rehearse.mjs            (needs dotnet, node, npm and PostgreSQL 18 tools; about two minutes)
// 1. builds the release exactly as the Dockerfile does   2. starts it in Production mode on an empty database
// 3. creates the first account and signs in              4. checks headers, health, metrics and the demo guard
// 5. nightly backup, restore into a new database, start the release on the restored copy, sign in there
// 6. starts a separate demo copy and runs the load check
// Its databases are called dental_clinic_rehearsal_* and are dropped at the end. Port 5190 only.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'dental-rehearsal-'));
const PORT = 5190;
const URL_ = `http://localhost:${PORT}`;
const stamp = Date.now().toString(36);
const names = { first: `dental_clinic_rehearsal_${stamp}`, restored: `dental_clinic_rehearsal_${stamp}_r`, demo: `dental_clinic_rehearsal_${stamp}_d` };
const server = process.env.REHEARSAL_PG ?? 'Host=localhost;Port=5432;Username=dental_clinic;Password=dental_clinic_dev_only';
const connection = (db) => `${server};Database=${db}`;
const secret = () => randomBytes(32).toString('base64');
const metricsToken = secret();
const base = {
  ...process.env, ASPNETCORE_ENVIRONMENT: 'Production', ASPNETCORE_URLS: URL_, Otp__HashKey: secret(), Storage__CurrentKey: 'k1', Storage__Keys__k1: secret(),
  Database__MigrateOnStartup: 'true', Ops__MetricsToken: metricsToken, DENTAL_BACKUP_PASSPHRASE: secret(), DataProtection__KeysPath: join(work, 'keys'), DOTNET_CLI_UI_LANGUAGE: 'en',
};

let passed = 0;
function check(what, ok, detail = '') {
  if (!ok) throw new Error(`FAILED: ${what} ${detail}`);
  passed++;
  console.log(`  ok  ${what}`);
}
const step = (text) => console.log(`\n== ${text}`);
function run(command, args, options = {}) {
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' && command === 'npm', ...options });
  if (r.status !== 0) throw new Error(`${command} ${args[0]} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
const ops = (args, db) => run('dotnet', [join(work, 'ops', 'clinic-ops.dll'), ...args], { env: { ...base, ConnectionStrings__Clinic: connection(db) } });

let api;
async function start(db, extra = {}) {
  let log = '';
  api = spawn('dotnet', ['Clinic.Api.dll'], { cwd: join(work, 'api'), env: { ...base, ConnectionStrings__Clinic: connection(db), ...extra } });
  api.stdout.on('data', (d) => (log += d));
  api.stderr.on('data', (d) => (log += d));
  const mine = api;
  for (let i = 0; i < 240; i++) {
    if (mine.exitCode !== null) return { started: false, log };
    try { if ((await fetch(`${URL_}/api/health/db`)).ok) return { started: true, log }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { started: false, log };
}
async function stop() {
  if (!api || api.exitCode !== null) return;
  const gone = new Promise((r) => api.once('exit', r));
  api.kill();
  await gone;
}
const post = (path, body, cookie) => fetch(URL_ + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DentalClinic', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const cookieOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

try {
  try { await fetch(URL_); throw new Error(`Port ${PORT} is in use. Nothing was started.`); } catch (e) { if (e.message.startsWith('Port')) throw e; }

  step('Release build');
  run('dotnet', ['publish', 'src/Clinic.Api', '-c', 'Release', '-v', 'q', '-o', join(work, 'api')]);
  run('dotnet', ['publish', 'src/Clinic.Ops', '-c', 'Release', '-v', 'q', '-o', join(work, 'ops')]);
  run('npm', ['run', 'build', '--', '--outDir', join(work, 'web'), '--emptyOutDir', '--logLevel', 'error'], { cwd: join(root, 'apps/web') });
  cpSync(join(work, 'web'), join(work, 'api', 'wwwroot'), { recursive: true });
  check('API, tools and web app are built', existsSync(join(work, 'api', 'wwwroot', 'index.html')));

  step('Demo accounts cannot reach production by accident');
  const refused = await start(names.first, { Database__SeedDemoData: 'true' });
  check('the server refuses to start with demo data', !refused.started && refused.log.includes('DemoMode'));

  step('First day: empty database in Production mode');
  const first = await start(names.first, { Clinic__RejectDemoData: 'true' });
  check('the server starts and creates its tables', first.started, first.log.slice(-2000));
  const info = await (await fetch(URL_ + '/api/public/clinic')).json();
  check('production is not a demo or a browser setup page', info.demo === false && info.setup === false);
  check('no pending migrations', (await (await fetch(URL_ + '/api/health/db')).json()).pendingMigrations === 0);
  const email = 'rehearsal@example.test';
  const output = ops(['first-account', '--name', 'Rehearsal Lead', '--email', email, '--specialty', 'General Dentistry'], names.first);
  const temporary = output.match(/: (\S+)\s*$/)[1];
  const login = await post('/api/auth/staff/login', { email, password: temporary });
  check('the first account signs in', login.ok);
  check('the session cookie is Secure, HttpOnly and SameSite', login.headers.getSetCookie().every((c) => /secure/i.test(c) && /httponly/i.test(c) && /samesite=(strict|lax)/i.test(c)));
  let cookie = cookieOf(login);
  check('nothing works before a new password is chosen', (await fetch(`${URL_}/api/staff`, { headers: { Cookie: cookie } })).status === 403);
  const password = `Rehearsal-${randomBytes(9).toString('hex')}-A1`;
  const changed = await post('/api/auth/staff/change-password', { currentPassword: temporary, newPassword: password }, cookie);
  check('the password is changed', changed.ok, String(changed.status));
  cookie = cookieOf(changed) || cookie;
  const patients = await fetch(URL_ + '/api/doctor/patients', { headers: { Cookie: cookie } });
  const rows = await patients.json();
  check('no sample patients are present', patients.ok && Array.isArray(rows) && rows.length === 0);
  const ref = await fetch(URL_ + '/api/doctor/drugs?q=ibuprofen', { headers: { Cookie: cookie } });
  check('the packaged medicine reference works in an empty clinic', ref.ok && (await ref.json()).drugs.some(d => d.id === 'ibuprofen'));
  const warning = await post('/api/doctor/drugs/check', { medicines: ['Ibuprofen and warfarin'] }, cookie);
  check('the packaged interaction rules return the expected alert', warning.ok && (await warning.json()).alerts.some(a => a.level === 'high' && a.quotes?.length));
  check('the first visit type is created', (await post('/api/services', { name: 'Check-up', description: '', durationMinutes: 30 }, cookie)).ok);
  check('the public site offers it', (await (await fetch(`${URL_}/api/public/services`)).json()).length === 1);

  step('Security and monitoring');
  const page = await fetch(`${URL_}/staff/login`);
  const h = (n) => page.headers.get(n) ?? '';
  check('the web app answers deep links', page.ok && (await page.text()).includes('<div id="root"'));
  check('security headers are sent', h('content-security-policy').includes("script-src 'self'") && h('x-content-type-options') === 'nosniff' && h('x-frame-options') === 'DENY' && !h('server'), [...page.headers].join(' '));
  check('development tools are absent', (await fetch(`${URL_}/dev/mailbox`)).status === 404);
  check('requests without the CSRF header are refused', (await fetch(`${URL_}/api/services`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' })).status >= 400);
  check('metrics need the token', (await fetch(`${URL_}/metrics`)).status === 401);
  const metrics = async () => (await fetch(`${URL_}/metrics`, { headers: { Authorization: `Bearer ${metricsToken}` } })).text();
  check('metrics are served', (await metrics()).includes('clinic_database_up 1'));

  step('Backup and recovery');
  const folder = join(work, 'backups');
  ops(['nightly', '--dir', folder], names.first);
  const archive = readdirSync(folder)[0];
  check('the nightly backup was restored and compared', !!archive);
  check('monitoring sees it', !(await metrics()).includes('clinic_last_verified_backup_timestamp_seconds 0\n'));
  await stop();
  const began = Date.now();
  ops(['restore', '--in', join(folder, archive), '--target-db', names.restored], names.first);
  const again = await start(names.restored);
  check('the release starts on the restored database', again.started, again.log.slice(-2000));
  check('the same account signs in there', (await post('/api/auth/staff/login', { email, password })).ok);
  console.log(`      recovery took ${((Date.now() - began) / 1000).toFixed(1)} s on this empty clinic (more with real data)`);
  await stop();

  step('Load (synthetic demo copy)');
  const limits = Object.fromEntries(['AuthPerMinute', 'OtpPerMinute', 'BookingPerMinute', 'PublicPerMinute', 'SearchPerMinute'].map((k) => [`RateLimits__${k}`, '100000']));
  const demo = await start(names.demo, { Database__SeedDemoData: 'true', Clinic__DemoMode: 'true', Sessions__CookieSecure: 'SameAsRequest', ...limits });
  check('the demo copy starts', demo.started, demo.log.slice(-2000));
  const load = await new Promise((r) => { const p = spawn(process.execPath, [join(root, 'deploy/load.mjs'), URL_, '40', '30'], { stdio: 'inherit' }); p.once('exit', r); });
  check('40 people at once stay within the limits', load === 0);
  await stop();
  const mismatch = await start(names.demo, { Clinic__RejectDemoData: 'true', Database__SeedDemoData: 'false' });
  check('a private release refuses a previously seeded database', !mismatch.started && mismatch.log.includes('Clinic:RejectDemoData'));
  console.log(`\nREHEARSAL PASSED: ${passed} checks.`);
} catch (e) {
  console.error(`\n${e.message}`);
  process.exitCode = 1;
} finally {
  await stop();
  for (const name of Object.values(names)) spawnSync('psql', ['-w', '-q', '-h', 'localhost', '-U', 'dental_clinic', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`], { env: { ...process.env, PGPASSWORD: process.env.REHEARSAL_PGPASSWORD ?? 'dental_clinic_dev_only' } });
  console.log(`Databases removed. Build output is in ${work}`);
}
