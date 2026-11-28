#!/usr/bin/env node
// =====================================================================
// MoodTide A43: failure test. Stops the LOCAL database for 30 seconds while the API keeps running, and checks
// that the API answers with clean errors (JSON, no crash, no endless wait) and recovers by itself.
//
// Start the API first, in another PowerShell window, from moodtide-backend/server. The test sends a few requests a
// second, so the rate limit must be off for this local run:
//     $env:RATE_LIMIT_DISABLED = "true"; npm start        (or: node src/index.js)
// Then run, from the same folder:
//
//   node scripts/failure-run.mjs
//
// Flags: --url http://localhost:4000   --baseline 10 --down 30 --recover 40 (seconds)
//        --container moodtide-db       (the Docker container name)   --no-docker (do not run docker; for trying the script)
//
// It only works on a LOCAL API with a LOCAL Docker database. Neon cannot be stopped from here.
// The database is always started again at the end, even if you press Ctrl+C.
// =====================================================================
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdirSync, appendFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { parseArgs, intArg, sleep } from './lib/loadstats.js';

const args = parseArgs(process.argv.slice(2));
const BASE = String(args.url || 'http://localhost:4000').replace(/\/$/, '');
const CONTAINER = String(args.container || 'moodtide-db');
const NO_DOCKER = Boolean(args['no-docker']);
const BASELINE = intArg(args, 'baseline', 10, 1, 120);
const DOWN = intArg(args, 'down', 30, 1, 300);
const RECOVER = intArg(args, 'recover', 40, 5, 300);
const TICK_MS = 500;
const RESULTS = fileURLToPath(new URL('../../../docs/failure-results.md', import.meta.url));

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE)) { console.error('This test only runs against a local API (localhost).'); process.exit(1); }
if (process.env.DATABASE_URL && !NO_DOCKER) {
  console.error('DATABASE_URL is set, so the API uses a hosted database and stopping Docker would change nothing. Unset it and use the local DB_* settings.');
  process.exit(1);
}

const docker = (cmd) => { if (!NO_DOCKER) execFileSync('docker', [cmd, CONTAINER], { stdio: 'pipe' }); };
let dbStopped = false;
function restoreDb() { if (dbStopped) { try { docker('start'); console.log('\nDatabase started again.'); } catch (e) { console.error('COULD NOT START THE DATABASE: run  docker start ' + CONTAINER); } dbStopped = false; } }
process.on('SIGINT', () => { restoreDb(); process.exit(130); });

async function call(name, method, path, { headers = {}, body } = {}) {
  const t0 = performance.now();
  try {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    let json = false; try { JSON.parse(text); json = true; } catch { /* not JSON */ }
    return { name, status: res.status, ms: Math.round(performance.now() - t0), json };
  } catch (e) {
    return { name, status: 0, ms: Math.round(performance.now() - t0), json: false, err: e.cause?.code || e.name };
  }
}

async function main() {
  const email = `failtest.${Date.now()}@example.com`;
  const password = 'failtest-password';
  const reg = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'Failure Test', email, password }) }).catch((e) => { throw new Error(`The API is not reachable at ${BASE}. Start it first. (${e.cause?.code || e.message})`); });
  if (reg.status !== 201) throw new Error(`register failed: HTTP ${reg.status} ${(await reg.text()).slice(0, 200)}`);
  const token = (await reg.json()).token;
  await call('setup', 'POST', '/api/checkins', { headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ mood: 'sad', energy: 3 }) });

  const probes = () => Promise.all([
    call('health', 'GET', '/api/health'),
    call('songs', 'GET', '/api/songs?limit=5'),
    call('suggestions', 'GET', '/api/suggestions', { headers: { authorization: `Bearer ${token}` } }),
    call('login', 'POST', '/api/auth/login', { body: JSON.stringify({ email, password }) }),
  ]);

  const records = [];
  const t0 = Date.now();
  let downAt = null, upAt = null;
  async function phase(label, seconds, onStart) {
    console.log(`\n== ${label} (${seconds} s) ==`);
    if (onStart) onStart();
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      const tick = Date.now();
      const rs = await probes();
      for (const r of rs) records.push({ phase: label, t: (tick - t0) / 1000, ...r });
      console.log(`  ${((tick - t0) / 1000).toFixed(1).padStart(5)} s  ` + rs.map((r) => `${r.name}:${r.status || r.err}(${r.ms}ms)`).join('  '));
      await sleep(Math.max(0, TICK_MS - (Date.now() - tick)));
    }
  }

  try {
    await phase('baseline', BASELINE);
    await phase('database stopped', DOWN, () => { docker('stop'); dbStopped = true; downAt = (Date.now() - t0) / 1000; });
    await phase('database started again', RECOVER, () => { docker('start'); dbStopped = false; upAt = (Date.now() - t0) / 1000; });
  } finally { restoreDb(); }

  // ---------- judge ----------
  const by = (ph) => records.filter((r) => r.phase === ph);
  const down = by('database stopped');
  const dead = records.filter((r) => r.status === 0);
  const unclean = down.filter((r) => r.status > 0 && !r.json);
  const slowest = Math.max(0, ...down.map((r) => r.ms));
  const goodAnswers = down.filter((r) => r.status >= 500 && r.json).length;
  const falseOk = down.filter((r) => r.name === 'health' && r.status === 200).length;
  const ticks = [...new Set(by('database started again').map((r) => r.t))];
  let recoveredAt = null, streak = 0;
  for (const t of ticks) {
    const ok = by('database started again').filter((r) => r.t === t).every((r) => r.status >= 200 && r.status < 300);
    streak = ok ? streak + 1 : 0;
    if (streak === 3) { recoveredAt = t; break; }
  }
  const recoverSec = recoveredAt === null || upAt === null ? null : Math.max(0, Math.round(recoveredAt - upAt));

  const checks = [
    ['The API never stopped answering (no crash, no hang over 20 s)', dead.length === 0, dead.length ? `${dead.length} requests got no answer (${[...new Set(dead.map((r) => r.err))].join(', ')})` : ''],
    ['Every answer while the database was down was JSON', unclean.length === 0, unclean.length ? `${unclean.length} answers were not JSON` : ''],
    ['Errors while it was down are 5xx JSON answers', goodAnswers > 0, goodAnswers ? `${goodAnswers} clean 5xx answers` : 'no 5xx answers seen: did the database really stop?'],
    ['/api/health did not say OK while the database was down', falseOk === 0, falseOk ? `${falseOk} false OK answers` : ''],
    ['No request waited longer than 10 s', slowest <= 10000, `slowest ${slowest} ms`],
    [`The API recovered by itself after the database came back`, recoverSec !== null, recoverSec !== null ? `about ${recoverSec} s` : `not within ${RECOVER} s`],
  ];
  const lines = [`## Failure test, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '',
    `Local API ${BASE}, database container "${CONTAINER}" stopped for ${DOWN} s${NO_DOCKER ? ' (NOT really: --no-docker)' : ''}.`, '',
    '| Check | Result | Detail |', '|---|---|---|',
    ...checks.map(([name, pass, detail]) => `| ${name} | ${pass ? 'PASS' : 'FAIL'} | ${detail} |`), ''];
  console.log('\n' + lines.join('\n'));
  mkdirSync(dirname(RESULTS), { recursive: true });
  appendFileSync(RESULTS, (existsSync(RESULTS) ? '\n' : '# Failure test results (A43)\n\n') + lines.join('\n'));
  console.log('Saved to docs/failure-results.md');

  // remove the test user (the database is back now)
  try {
    const { query, closePool } = await import('../src/db.js');
    await query('DELETE FROM users WHERE email = @e', { e: email }); await closePool();
  } catch (e) { console.warn(`Could not delete the test user ${email}: ${e.message}`); }
  if (checks.some(([, pass]) => !pass)) process.exitCode = 2;
}

main().catch((e) => { restoreDb(); console.error(e.message || e); process.exitCode = 1; });
