#!/usr/bin/env node
// =====================================================================
// MoodTide A39: make invite codes for the closed beta, or list the ones that can still be used.
//
// Put this file in:  moodtide-backend/server/scripts/create-invites.mjs
// Run it from:       moodtide-backend/server
//
//   node scripts/create-invites.mjs --count 10                       10 single-use codes
//   node scripts/create-invites.mjs --count 1 --max-uses 5 --days 14 --note "class group"
//   node scripts/create-invites.mjs --list                           codes that can still be used
//
// Flags: --count 1..50 (default 1)   --max-uses 1..100 (default 1)   --days 1..365 (default: never expires)
//        --note "text"   who the code is for (shown in the list)
// Codes only work for sign-up when BETA_INVITE_REQUIRED=true on the server (see docs/beta-operations.md).
// =====================================================================
import 'dotenv/config';
import { runScript, query, withTx } from './lib/db.js';
import { getFlags } from './lib/flags.js';
import { createInvites } from '../src/beta.js';

const f = getFlags();

async function main() {
  if (f.has('list')) {
    const rows = await query(
      `SELECT code, note, max_uses - used_count AS left_over, expires_at::date::text AS expires
       FROM invites WHERE is_active AND used_count < max_uses AND (expires_at IS NULL OR expires_at > now())
       ORDER BY created_at, code`);
    if (!rows.length) return console.log('No usable invite codes. Make some with: node scripts/create-invites.mjs --count 10');
    for (const r of rows) console.log(`${r.code}   ${r.left_over} left   ${r.expires ? `expires ${r.expires}` : 'no expiry'}   ${r.note ?? ''}`);
    return;
  }
  const days = f.int('days', 0, 0, 365);
  const made = await withTx((tx) => createInvites({
    count: f.int('count', 1, 1, 50), maxUses: f.int('max-uses', 1, 1, 100),
    expiresInDays: days || null, note: f.opt('note', '') || null,
  }, tx));
  for (const m of made) console.log(`${m.code}   ${m.max_uses} use${m.max_uses === 1 ? '' : 's'}   ${m.expires_at ? `expires ${new Date(m.expires_at).toISOString().slice(0, 10)}` : 'no expiry'}`);
  console.log(`\n${made.length} code${made.length === 1 ? '' : 's'} created.`);
}

runScript(main);
