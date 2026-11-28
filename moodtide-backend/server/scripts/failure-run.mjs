#!/usr/bin/env node
// =====================================================================
// MoodTide A43: what does the API do while the database is DOWN?
//
// Put this file in:  moodtide-backend/server/scripts/failure-run.mjs
// Run from:          moodtide-backend/server
//
//   node scripts/failure-run.mjs --url http://localhost:4000
//
// It asks three things every second for 80 seconds:
//   GET  /api/health                     (should say the database is down, not crash)
//   GET  /api/songs?limit=5              (needs the database)
//   GET  /api/songs?q=<random>           (needs the database, and is never cached)
// Timeline (you do the middle part by hand, in a second window):
//   0 to 15 s    database is up   -> everything normal
//   at 15 s      the script tells you to STOP the database   (docker stop moodtide-db)
//   15 to 45 s   database is down -> answers must be clean errors, quickly
//   at 45 s      the script tells you to START the database  (docker start moodtide-db)
//   45 to 80 s   the API must recover on its own, without a restart
//
// A CLEAN error = an HTTP answer (500 or 503, JSON with an error message) in under 10 seconds.
// A BAD answer  = no answer at all (connection refused or reset, timeout, HTML crash page).
// Use it on your own computer. Do not stop the hosted Neon database: real testers use it.
// =====================================================================
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const BASE = String(opt('url', 'http://localhost:4000')).replace(/\/$/, '');
const STOP_AT = Number(opt('stop-at', 15)), START_AT = Number(opt('start-at', 45)), END_AT = Number(opt('end', 80));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(name, path, init = {}) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(BASE + path, { ...init, signal: ctl.signal });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { name, status: res.status, ms: Date.now() - t0, json, html: !json && /<html|<!doctype/i.test(text) };
  } catch (e) {
    return { name, status: 0, ms: Date.now() - t0, error: e.name === 'AbortError' ? 'no answer in 12 s' : (e.cause?.code || e.message) };
  } finally { clearTimeout(timer); }
}
const CALLS = [
  () => ask('health', '/api/health'),
  () => ask('songs', '/api/songs?limit=5'),
  () => ask('search', `/api/songs?q=${encodeURIComponent('a' + Math.random().toString(36).slice(2, 5))}&limit=5`),
];
const isGood = (r) => r.status > 0 && r.status < 500;
const isError = (r) => r.status >= 500 || r.status === 0;
const isClean = (r) => r.status >= 500 && r.json && (r.json.error || r.json.message || r.json.status) && r.ms < 10000;

console.log(`Failure test against ${BASE}. It takes about ${END_AT} seconds. Keep this window open.\n`);
const start = Date.now();
const rows = []; let phase = 'up', stopped = false, started = false;
while ((Date.now() - start) / 1000 < END_AT) {
  const sec = Math.round((Date.now() - start) / 1000);
  if (!stopped && sec >= STOP_AT) { stopped = true; phase = 'down'; console.log('\n>>> NOW: in a second window run   docker stop moodtide-db\n'); }
  if (!started && sec >= START_AT) { started = true; phase = 'back'; console.log('\n>>> NOW: in the second window run   docker start moodtide-db\n'); }
  const results = await Promise.all(CALLS.map((c) => c()));
  for (const r of results) rows.push({ ...r, phase, sec });
  console.log(`${String(sec).padStart(3)} s  ${phase.padEnd(4)}  ` + results.map((r) => `${r.name} ${r.status || 'NONE'} ${r.ms}ms${r.error ? ' (' + r.error + ')' : ''}`).join('   '));
  await sleep(1000);
}

const part = (p) => rows.filter((r) => r.phase === p);
const down = part('down'), back = part('back'), up = part('up');
const downClean = down.filter((r) => isClean(r)).length;
const downBad = down.filter((r) => isError(r) && !isClean(r));
const slowest = Math.max(0, ...down.map((r) => r.ms));
const lastBack = back.slice(-6);
const recovered = lastBack.length > 0 && lastBack.every((r) => isGood(r));
// The test only means something if the database really was unreachable: songs and search must have failed at least once.
const sawOutage = down.some((r) => r.name !== 'health' && isError(r));
const okBefore = up.length > 0 && up.filter((r) => r.name !== 'login').every((r) => r.status === 200);

console.log('\n================ RESULT ================');
console.log(`Before the stop:   ${okBefore ? 'ok (health and songs answered 200)' : 'NOT ok: the API was not healthy before the test, so the rest means little'}`);
console.log(`While down:        ${down.length} answers, ${downClean} clean errors, ${downBad.length} bad; slowest ${slowest} ms`);
if (!sawOutage) console.log('                   songs and search NEVER failed, so the database was not really down for this server.');
for (const r of downBad.slice(0, 5)) console.log(`   bad: ${r.name} at ${r.sec} s -> ${r.status || 'NONE'} ${r.error || (r.html ? 'HTML page' : 'no JSON error body')} (${r.ms} ms)`);
console.log(`After the start:   ${recovered ? 'recovered on its own, no restart needed' : 'NOT recovered in the last 6 seconds (see the lines above)'}`);
if (!sawOutage) {
  console.log('\nINCONCLUSIVE: no result. Either docker stop was not run in time, or this server is not using the Docker database');
  console.log('(a DATABASE_URL in .env or in this window sends it to Neon). Fix that and run the test again.');
  process.exit(2);
}
const pass = okBefore && downBad.length === 0 && slowest < 10000 && recovered;
console.log(`\n${pass ? 'PASS: clean errors while the database was down, and it recovered by itself.' : 'FAIL: see the lines above. Paste this output to Claude.'}`);
process.exit(pass ? 0 : 1);
