#!/usr/bin/env node
// =====================================================================
// MoodTide A43: create the test users for the load test (and remove them afterwards).
//
// Run from: moodtide-backend/server
//
//   node scripts/load-setup.mjs --url https://moodtide.onrender.com            create 50 users
//   node scripts/load-setup.mjs --url http://localhost:4000 --users 10         a smaller local trial
//   $env:DATABASE_URL = "<neon string>"; node scripts/load-setup.mjs --cleanup  delete them again
//
// Each user: registers (email load.<run>.<n>@example.com, so the beta views ignore it), buys Premium with the
// documented test card (so the Free limit of 5 refreshes a day does not block the test), and makes one check-in
// (so GET /api/suggestions has a batch). The tokens are saved in scripts/.load-users.json: do NOT commit that file.
//
// The server must have RATE_LIMIT_DISABLED=true while this runs (register is limited to 10 per 15 minutes per IP).
// =====================================================================
import { writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, intArg } from './lib/loadstats.js';

const FILE = fileURLToPath(new URL('./.load-users.json', import.meta.url));
const args = parseArgs(process.argv.slice(2));

async function cleanup() {
  await import('dotenv/config');
  const { query, closePool } = await import('../src/db.js');
  try {
    const gone = await query(`DELETE FROM users WHERE email LIKE 'load.%@example.com' RETURNING user_id`);
    console.log(`Deleted ${gone.length} load-test users (their check-ins, plays and subscriptions go with them).`);
  } finally { await closePool(); }
  if (existsSync(FILE)) { unlinkSync(FILE); console.log('Removed scripts/.load-users.json'); }
}

async function post(base, path, body, token) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

async function main() {
  if (args.cleanup) return cleanup();
  const base = String(args.url || 'http://localhost:4000').replace(/\/$/, '');
  const count = intArg(args, 'users', 50, 1, 200);
  const run = Date.now().toString(36);
  const users = [];
  console.log(`Creating ${count} users on ${base} ...`);

  for (let i = 1; i <= count; i++) {
    const email = `load.${run}.${i}@example.com`;
    const password = 'load-test-password';
    const reg = await post(base, '/api/auth/register', { username: `Load ${i}`, email, password });
    if (reg.status !== 201) {
      throw new Error(`register failed for user ${i}: HTTP ${reg.status} ${reg.text.slice(0, 200)}\n` +
        '  429 means the rate limit is still on: set RATE_LIMIT_DISABLED=true on the server and let it restart.\n' +
        '  A message about an invite code means sign-up needs a code right now: tell me and I will add a flag.');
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
