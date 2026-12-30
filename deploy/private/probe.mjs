// Read-only release checks. No credentials, cookies, patient requests or redirects.
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';

const [mode, host] = process.argv.slice(2);
const local = mode === 'loopback';
if ((!local && mode !== 'vpn') || !/^(?:[a-z0-9][a-z0-9-]*\.)+ts\.net$/.test(host ?? '')) {
  console.error('Use node deploy/private/probe.mjs <loopback|vpn> <your-host.your-tailnet.ts.net>');
  process.exit(1);
}

function request(path, expected, authority = host) {
  const url = (local ? 'http://127.0.0.1:5191' : 'https://' + host) + path;
  return new Promise((resolve, reject) => {
    const get = local ? httpGet : httpsGet;
    const req = get(url, { headers: { Host: authority }, signal: AbortSignal.timeout(10000) }, res => {
      res.on('error', reject);
      if (res.statusCode !== expected) {
        res.resume();
        reject(new Error(path + ' returned ' + res.statusCode + ', expected ' + expected));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 512 * 1024) res.destroy(new Error('Unexpected response size for ' + path));
      });
      res.on('end', () => resolve({ headers: res.headers, body }));
    });
    req.on('error', reject);
  });
}

try {
  if (local) await request('/api/health/db', 421, 'unexpected.invalid');
  const db = JSON.parse((await request('/api/health/db', 200)).body);
  if (db.database !== 'reachable' || db.pendingMigrations !== 0) throw new Error('Database migrations or connection need attention.');
  const clinic = JSON.parse((await request('/api/public/clinic', 200)).body);
  if (clinic.demo !== false || clinic.setup !== false) throw new Error('Unexpected demo or browser setup state.');
  const { headers, body } = await request('/staff/login', 200);
  if (!body.includes('Dentolyra') || !body.includes('<div id="root"')) throw new Error('Missing Dentolyra web application.');
  if (!headers['content-security-policy']?.includes("script-src 'self'") || headers['x-frame-options'] !== 'DENY' ||
      headers['x-content-type-options'] !== 'nosniff' || !headers['strict-transport-security'] || headers.server)
    throw new Error('Check HTTPS forwarding and security headers.');
  await request('/api/doctor/drugs', 401);
  for (const path of ['/metrics', '/metrics/', '/dev/mailbox']) await request(path, 404);
  console.log('Dentolyra ' + mode + ' checks passed. Verify roles, mail, device restrictions and backup recovery separately.');
} catch (e) {
  console.error(e instanceof SyntaxError ? 'Invalid API response.' : e.message);
  process.exitCode = 1;
}
