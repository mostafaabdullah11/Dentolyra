// Load check with synthetic data: many people using the clinic at once, reading what they really read.
//   node deploy/load.mjs http://localhost:5190 [people=40] [seconds=30]
// Refuses to run against a server that is not in demo mode. Exit code 1 when a limit is broken.
// Every simulated person comes from one address, so the server needs raised RateLimits__* (rehearse.mjs sets them).
import { performance } from 'node:perf_hooks';

const [base, people = '40', seconds = '30'] = process.argv.slice(2);
if (!base) throw new Error('Usage: load.mjs <url> [people] [seconds]');
const LIMITS = { p95: 500, p99: 1500, errors: 0 };
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo#Clinic2026';

const info = await (await fetch(`${base}/api/public/clinic`)).json();
if (!info.demo) throw new Error('This server is not in demo mode. Load tests run against synthetic data only.');

async function signIn(name) {
  const res = await fetch(`${base}/api/auth/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DentalClinic' },
    body: JSON.stringify({ email: `${name}@dentalclinic.test`, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`Sign-in of ${name} answered ${res.status}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
const cookies = { doctor: await signIn('layla.ahmed'), reception: await signIn('sara.ahmed'), manager: await signIn('mona.farid') };
const read = async (path, who) => (await fetch(base + path, { headers: who ? { Cookie: cookies[who] } : {} })).json();
const patients = await read('/api/patients?q=a', 'reception');
const mine = await read('/api/doctor/patients?q=a', 'doctor');
if (!patients.length || !mine.length) throw new Error('No demo patients found.');
const doctors = await read('/api/public/doctors');
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const steps = [
  [6, 'public', () => `/api/public/slots?doctorId=${pick(doctors).id}&date=${day(1 + Math.floor(Math.random() * 20))}`],
  [2, 'public', () => '/api/public/doctors'],
  [6, 'reception', () => `/api/appointments?date=${day(0)}`],
  [5, 'reception', () => `/api/patients?q=${pick(['ma', 'ha', 'al', 'om', 'P-10'])}`],
  [4, 'reception', () => `/api/patients/${pick(patients).patient.id}`],
  [2, 'reception', () => '/api/reception/follow-ups'],
  [5, 'doctor', () => `/api/doctor/queue?date=${day(0)}`],
  [3, 'doctor', () => `/api/doctor/patients/${pick(mine).patient.id}/record`],
  [2, 'doctor', () => `/api/doctor/patients/${pick(mine).patient.id}/chart`],
  [3, 'doctor', () => '/api/messages/count'],
  [2, 'manager', () => '/api/reports/overview'],
].flatMap(([weight, who, url]) => Array(weight).fill([who, url]));

const times = [];
const failures = new Map();
const end = performance.now() + Number(seconds) * 1000;
async function person() {
  while (performance.now() < end) {
    const [who, url] = pick(steps);
    const path = url();
    const start = performance.now();
    let status;
    try {
      const res = await fetch(base + path, { headers: cookies[who] ? { Cookie: cookies[who] } : {} });
      status = res.status;
      await res.arrayBuffer();
    } catch (e) {
      status = e.message;
    }
    times.push(performance.now() - start);
    if (status !== 200) {
      const key = `${status} ${path.replace(/[0-9a-f-]{36}|\d{4}-\d\d-\d\d/g, '*')}`;
      failures.set(key, (failures.get(key) ?? 0) + 1);
    }
    await new Promise((r) => setTimeout(r, 100 + Math.random() * 300)); // people read before they click
  }
}
await Promise.all(Array.from({ length: Number(people) }, person));
times.sort((a, b) => a - b);
const at = (p) => Math.round(times[Math.min(times.length - 1, Math.ceil(times.length * p) - 1)]);
const result = {
  people: Number(people), requests: times.length, perSecond: Math.round(times.length / Number(seconds)),
  p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), errors: [...failures.values()].reduce((a, b) => a + b, 0),
};
console.log(JSON.stringify(result));
for (const [what, n] of failures) console.log(`  ${n} × ${what}`);
const broken = Object.entries(LIMITS).filter(([k, limit]) => result[k] > limit).map(([k, limit]) => `${k} ${result[k]} > ${limit}`);
if (broken.length) {
  console.error('Outside the limits: ' + broken.join(', '));
  process.exit(1);
}
console.log('OK: within the limits.');
