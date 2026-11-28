#!/usr/bin/env node
// =====================================================================
// MoodTide A43: create the test users for the load test (and remove them afterwards).
//
// Run from: moodtide-backend/server
//
//   node scripts/load-setup.mjs --url https://moodtide.onrender.com --invite MT-XXXX-XXXX     create 50 users
//   node scripts/load-setup.mjs --url http://localhost:4000 --users 10                        a smaller local trial
//   $env:DATABASE_URL = "<neon string>"; node scripts/load-setup.mjs --cleanup                delete them again
//
// Each user: registers (email load.<run>.<n>@example.com, so the beta views ignore it), buys Premium with the
// documented test card (so the Free limit of 5 refreshes a day does not block the test), and makes one check-in
// (so GET /api/suggestions has a batch). The tokens are saved in scripts/.load-users.json: do NOT commit that file.
//
// --invite CODE   the invite code to sign up with, needed while the server has BETA_INVITE_REQUIRED=true.
//                 One code with 50 uses is enough: node scripts/create-invites.mjs --count 1 --max-uses 50 --days 1 --note "load test"
//                 (you can also set the environment variable LOAD_INVITE_CODE instead of the flag)
//
// The script first waits for the server to answer /api/health (a sleeping or restarting Render server needs a
// minute or two) and retries a request that gets a 502, 503 or 504 answer, so a restart does not ruin the setup.
// The server must have RATE_LIMIT_DISABLED=true while this runs (register is limited to 10 per 15 minutes per IP).
// =====================================================================
import { writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, intArg } from './lib/loadstats.js';

const FILE = fileURLToPath(new URL('./.load-users.json', import.meta.url));
const args = parseArgs(process.argv.slice(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_STATUS = new Set([502, 503, 504]);

async function cleanup() {
  await import('dotenv/config');
  const { query, closePool } = await import('../src/db.js');
  try {
    // the pattern is passed as a parameter: written inside the SQL text, the "@example" would be read as a parameter name
    const gone = await query('DELETE FROM users WHERE email LIKE @pattern RETURNING user_id', { pattern: 'load.%@example.com' });
    console.log(`Deleted ${gone.length} load-test users (their check-ins, plays and subscriptions go with them).`);
  } finally { await closePool(); }
  if (existsSync(FILE)) { unlinkSync(FILE); console.log('Removed scripts/.load-users.json'); }
}

/** One request. A network error or a 502/503/504 answer is tried again (up to 6 times, waiting longer each time). */
async function post(base, path, body, token, { retryDelayMs = 4000 } = {}) {
  let last;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
      const text = await res.text();
      let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
      last = { status: res.status, json, text };
      if (!RETRY_STATUS.has(res.status)) return last;
      console.log(`  ${path} answered ${res.status}, trying again (${attempt}/6) ...`);
    } catch (e) {
      last = { status: 0, json: null, text: String(e.message || e) };
      console.log(`  ${path} failed (${last.text}), trying again (${attempt}/6) ...`);
    }
    await sleep(retryDelayMs * attempt);
  }
  return last;
}

/** Wait until /api/health answers ok (a free Render server sleeps, and restarts after every deploy). */
async function waitForServer(base, { maxWaitMs = 4 * 60 * 1000, everyMs = 5000 } = {}) {
  const started = Date.now();
  let announced = false;
  while (Date.now() - started < maxWaitMs) {
    try {
      const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(30000) });
      if (res.ok) { if (announced) console.log('Server is up.'); return; }
    } catch { /* not reachable yet */ }
    if (!announced) { console.log('Waiting for the server to wake up ...'); announced = true; }
    await sleep(everyMs);
  }
  throw new Error(`The server at ${base} did not answer /api/health within ${Math.round(maxWaitMs / 60000)} minutes. Open the Logs tab in Render.`);
}

async function main() {
  if (args.cleanup) return cleanup();
  const base = String(args.url || 'http://localhost:4000').replace(/\/$/, '');
  const count = intArg(args, 'users', 50, 1, 200);
  const invite = String(args.invite || process.env.LOAD_INVITE_CODE || '').trim();
  const run = Date.now().toString(36);
  const users = [];
  await waitForServer(base);
  console.log(`Creating ${count} users on ${base}${invite ? ' with an invite code' : ''} ...`);

  for (let i = 1; i <= count; i++) {
    const email = `load.${run}.${i}@example.com`;
    const password = 'load-test-password';
    const reg = await post(base, '/api/auth/register',
      { username: `Load ${i}`, email, password, ...(invite ? { invite_code: invite } : {}) });
    if (reg.status !== 201) {
      let hint = '';
      if (reg.status === 429) hint = '\n  429 means the rate limit is still on: set RATE_LIMIT_DISABLED=true on the server and let it restart.';
      else if (reg.status === 403 && /invite/i.test(reg.text)) {
        hint = invite
          ? '\n  The invite code was refused: it may be used up (it needs 50 uses), expired or switched off. Make a new one with create-invites.mjs.'
          : '\n  Sign-up needs an invite code right now. Add --invite MT-XXXX-XXXX (make one with: node scripts/create-invites.mjs --count 1 --max-uses 50 --days 1 --note "load test").';
      }
      throw new Error(`register failed for user ${i}: HTTP ${reg.status} ${reg.text.slice(0, 200)}${hint}`);
    }
    const token = reg.json.token;
    const co = await post(base, '/api/billing/checkout',
      { plan_id: 'plan_premium', card_number: '4242 4242 4242 4242', expiry: '12/45', cvc: '123' }, token);
    if (co.status !== 201) throw new Error(`Premium checkout failed for user ${i}: HTTP ${co.status} ${co.text.slice(0, 200)}`);
    const ci = await post(base, '/api/checkins', { mood: 'sad', energy: 3 }, token);
    if (ci.status !== 201) throw new Error(`first check-in failed for user ${i}: HTTP ${ci.status} ${ci.text.slice(0, 200)}`);
    users.push({ email, password, token, user_id: reg.json.user?.user_id });
    if (i % 10 === 0 || i === count) console.log(`  ${i}/${count}`);
  }
  writeFileSync(FILE, JSON.stringify({ base, created: new Date().toISOString(), users }, null, 2));
  console.log(`Done. Saved ${users.length} users to scripts/.load-users.json (keep it out of git).`);
  console.log('When you have finished testing:  node scripts/load-setup.mjs --cleanup   (with DATABASE_URL set for a hosted database)');
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
