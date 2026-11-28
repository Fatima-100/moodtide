#!/usr/bin/env node
// =====================================================================
// MoodTide A43: load test with autocannon. Login, song list, check-in and suggestions, one after another.
//
// Run from: moodtide-backend/server   (after: npm install --save-dev autocannon, and node scripts/load-setup.mjs)
//
//   node scripts/load-run.mjs --url https://moodtide.onrender.com            50 users, 120 s each (about 9 minutes)
//   node scripts/load-run.mjs --url http://localhost:4000 --duration 15       a short local trial
//   node scripts/load-run.mjs --url ... --only songs,suggestions              only some endpoints
//
// Other flags: --connections 50   --limit 800 (the p95 target in ms)   --no-save (do not write docs/load-results.md)
//
// Before every endpoint the script waits until the server answers /api/health in under a second three times in a row (up to 3 minutes),
// so the backlog of one test cannot spill into the next one. To find where the server stops coping, run the same endpoint
// with fewer users and compare:  node scripts/load-run.mjs --url ... --only songs --connections 10
//
// Times are counted for answers with a 2xx status only. A run where more than 1 percent of requests fail is
// marked INVALID, because the times are then not a speed result (for example 429 means the rate limit is on).
// The server must have RATE_LIMIT_DISABLED=true during the test, and you must remove it afterwards.
// =====================================================================
import autocannon from 'autocannon';
import { readFileSync, mkdirSync, appendFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { parseArgs, intArg, summarise, verdict, sleep } from './lib/loadstats.js';

const args = parseArgs(process.argv.slice(2));
const BASE = String(args.url || 'http://localhost:4000').replace(/\/$/, '');
const CONNECTIONS = intArg(args, 'connections', 50, 1, 500);
const DURATION = intArg(args, 'duration', 120, 5, 900);
const LIMIT_MS = intArg(args, 'limit', 800, 50, 60000);
const USERS_FILE = fileURLToPath(new URL('./.load-users.json', import.meta.url));
const RESULTS = fileURLToPath(new URL('../../../docs/load-results.md', import.meta.url));

if (!existsSync(USERS_FILE)) { console.error('No test users yet. Run: node scripts/load-setup.mjs --url ' + BASE); process.exit(1); }
const saved = JSON.parse(readFileSync(USERS_FILE, 'utf8'));
if (saved.base !== BASE) console.warn(`Warning: the test users were created on ${saved.base}, but you are testing ${BASE}. Tokens will not work there.`);
const users = saved.users;
let n = 0;
const nextUser = () => users[n++ % users.length];
const JSON_HEADERS = { 'content-type': 'application/json' };
const withAuth = (u, extra = {}) => ({ ...JSON_HEADERS, authorization: `Bearer ${u.token}`, ...extra });

const SCENARIOS = {
  login: { title: 'POST /api/auth/login', request: () => ({
    method: 'POST', path: '/api/auth/login', headers: JSON_HEADERS,
    setupRequest(r) { const u = nextUser(); r.body = JSON.stringify({ email: u.email, password: u.password }); return r; } }) },
  songs: { title: 'GET /api/songs?limit=20', request: () => ({ method: 'GET', path: '/api/songs?limit=20' }) },
  checkin: { title: 'POST /api/checkins', request: () => ({
    method: 'POST', path: '/api/checkins', headers: JSON_HEADERS,
    setupRequest(r) {
      const u = nextUser();
      r.headers = withAuth(u);
      r.body = JSON.stringify({ mood: n % 2 ? 'sad' : 'energetic', energy: 1 + (n % 5) });
      return r;
    } }) },
  suggestions: { title: 'GET /api/suggestions', request: () => ({
    method: 'GET', path: '/api/suggestions',
    setupRequest(r) { r.headers = withAuth(nextUser()); return r; } }) },
};

/** A hosted free instance sleeps. Ask /api/health until it answers (up to 90 s) so the cold start is not in the numbers. */
async function warmUp() {
  process.stdout.write('Warming up the server ');
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    try {
      const r = await fetch(BASE + '/api/health', { signal: AbortSignal.timeout(20000) });
      if (r.ok) { console.log('ok'); return; }
    } catch { /* still waking */ }
    process.stdout.write('.');
    await sleep(3000);
  }
  throw new Error(`${BASE}/api/health did not answer OK within 90 s`);
}

/** After a test the server may still be working through requests that the test already gave up on.
    Wait until /api/health answers in under 1 second three times in a row, so the next test starts from a calm server. */
async function settle(maxMs = 180000) {
  const end = Date.now() + maxMs;
  let quick = 0, announced = false;
  while (Date.now() < end) {
    const t0 = Date.now();
    try {
      const r = await fetch(BASE + '/api/health', { signal: AbortSignal.timeout(20000) });
      quick = r.ok && Date.now() - t0 < 1000 ? quick + 1 : 0;
    } catch { quick = 0; }
    if (quick >= 3) { if (announced) console.log(' calm.'); return; }
    if (!announced) { process.stdout.write('Letting the server recover from the last test '); announced = true; }
    process.stdout.write('.');
    await sleep(quick ? 500 : 4000);
  }
  console.log(' (still busy after 3 minutes: the next numbers include the leftover load)');
}

function runScenario(key) {
  const sc = SCENARIOS[key];
  const samples = [];
  return new Promise((resolve, reject) => {
    const inst = autocannon({
      url: BASE, connections: CONNECTIONS, duration: DURATION, timeout: 30,
      requests: [sc.request()],
    }, (err, result) => (err ? reject(err) : resolve({ key, title: sc.title, samples, result })));
    inst.on('response', (_client, status, _bytes, ms) => samples.push({ status, ms }));
  });
}

const fmt = (v) => (v === null || v === undefined ? '-' : Math.round(v));

async function main() {
  const wanted = args.only && args.only !== true ? String(args.only).split(',').map((s) => s.trim()) : Object.keys(SCENARIOS);
  for (const k of wanted) if (!SCENARIOS[k]) throw new Error(`unknown endpoint "${k}". Choose from: ${Object.keys(SCENARIOS).join(', ')}`);
  console.log(`Load test on ${BASE}: ${CONNECTIONS} users, ${DURATION} s per endpoint, target p95 under ${LIMIT_MS} ms.`);
  await warmUp();

  const rows = [];
  for (const key of wanted) {
    await settle();
    console.log(`\n${SCENARIOS[key].title} ...`);
    const r = await runScenario(key);
    const errors = (r.result.errors || 0) + (r.result.timeouts || 0);
    const sum = summarise(r.samples);
    const v = verdict(sum, { errors, limitMs: LIMIT_MS });
    const perSec = Math.round(r.result.requests.average);
    console.log(`  ${sum.total} answers (${perSec}/s), median ${fmt(sum.median)} ms, p95 ${fmt(sum.p95)} ms, p99 ${fmt(sum.p99)} ms, ` +
      `non-2xx ${sum.non2xx}, errors+timeouts ${errors}  ->  ${v.label}`);
    if (sum.non2xx) console.log(`  statuses: ${JSON.stringify(sum.statuses)}`);
    rows.push({ title: r.title, sum, errors, perSec, v });
  }

  const lines = [
    `## Load test, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '',
    `Server: ${BASE}. ${CONNECTIONS} concurrent users, ${DURATION} s per endpoint, one IP, rate limits switched off for the test.`,
    `Times are for 2xx answers. Target: p95 under ${LIMIT_MS} ms.`, '',
    '| Endpoint | Answers | per s | Median ms | p95 ms | p99 ms | Non-2xx | Errors | Result |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---|',
    ...rows.map((r) => `| ${r.title} | ${r.sum.total} | ${r.perSec} | ${fmt(r.sum.median)} | ${fmt(r.sum.p95)} | ${fmt(r.sum.p99)} | ${r.sum.non2xx} | ${r.errors} | ${r.v.label} |`),
    '',
  ];
  console.log('\n' + lines.join('\n'));
  if (!args['no-save']) {
    mkdirSync(dirname(RESULTS), { recursive: true });
    appendFileSync(RESULTS, (existsSync(RESULTS) ? '\n' : '# Load test results (A43)\n\n') + lines.join('\n'));
    console.log(`Saved to docs/load-results.md`);
  }
  if (rows.some((r) => !r.v.pass)) process.exitCode = 2;
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
