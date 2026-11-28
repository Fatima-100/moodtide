/* A39: invite codes at sign-up. Needs the database with db/init loaded (including 16_beta.sql).
   Uses temporary users and invites and deletes them. Only 7 sign-up requests are sent over HTTP, because the
   sign-up route allows 10 attempts per 15 minutes per address; the other rules are tested on claimInvite directly.
   Location: moodtide-backend/server/test/beta-invites.test.js */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, withTx, closePool } from '../src/db.js';
import { claimInvite, makeCode, normalizeCode } from '../src/beta.js';

delete process.env.BETA_INVITE_REQUIRED;
const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const emails = [];
const inviteIds = [];

async function addInvite({ maxUses = 1, used = 0, expires = null, active = true } = {}) {
  const id = `inv_a39_${run}_${inviteIds.length}`;
  const code = `MT-T${String(inviteIds.length).padStart(3, '0')}-${run.slice(-4)}`.toUpperCase();
  await query(`INSERT INTO invites (invite_id, code, max_uses, used_count, expires_at, is_active)
    VALUES (@id, @code, @max, @used, @exp, @on)`, { id, code, max: maxUses, used, exp: expires, on: active });
  inviteIds.push(id);
  return { id, code };
}
const usedCount = async (id) => (await query('SELECT used_count FROM invites WHERE invite_id = @id', { id }))[0].used_count;
const userCount = async (email) => (await query('SELECT count(*) AS n FROM users WHERE email = @e', { e: email }))[0].n;
async function register(tag, invite_code) {
  const email = `a39.${tag}.${run}@a39test.invalid`;
  emails.push(email);
  const body = { username: `A39 ${tag}`, email, password: 'a39-test-password' };
  if (invite_code !== undefined) body.invite_code = invite_code;
  const res = await request(app).post('/api/auth/register').send(body);
  return { res, email };
}
async function withRequired(fn) {
  process.env.BETA_INVITE_REQUIRED = 'true';
  try { await fn(); } finally { delete process.env.BETA_INVITE_REQUIRED; }
}

describe('A39 invite codes', () => {
  after(async () => {
    await query('DELETE FROM users WHERE email = ANY(@e)', { e: emails });
    await query('DELETE FROM invites WHERE invite_id = ANY(@ids)', { ids: inviteIds });
    await closePool();
  });

  test('codes look like MT-XXXX-XXXX and are not guessable from each other', () => {
    const codes = new Set(Array.from({ length: 200 }, makeCode));
    assert.equal(codes.size, 200);
    for (const c of codes) assert.match(c, /^MT-[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
    assert.equal(normalizeCode('  mt-ab12-cd34 '), 'MT-AB12-CD34');
    assert.equal(normalizeCode(undefined), '');
  });

  test('open sign-up (the default): no code needed', async () => {
    const { res, email } = await register('open', undefined);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(await userCount(email), 1);
    const [u] = await query('SELECT invite_id FROM users WHERE email = @e', { e: email });
    assert.equal(u.invite_id, null);
  });

  test('open sign-up with a valid code: the place is used and the user remembers the invite', async () => {
    const inv = await addInvite({ maxUses: 3 });
    const { res, email } = await register('open-code', inv.code);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(await usedCount(inv.id), 1);
    const [u] = await query('SELECT invite_id FROM users WHERE email = @e', { e: email });
    assert.equal(u.invite_id, inv.id);
  });

  test('a code that is sent but wrong is refused even when codes are optional, and no user is created', async () => {
    const { res, email } = await register('open-typo', 'MT-ZZZZ-ZZZZ');
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.match(res.body.error, /invite code/i);
    assert.equal(await userCount(email), 0);
  });

  test('required mode: no code and wrong code are refused, a right code (any case) works once', async () => {
    await withRequired(async () => {
      const none = await register('req-none', undefined);
      assert.equal(none.res.status, 403, JSON.stringify(none.res.body));
      assert.match(none.res.body.error, /required/i);
      assert.equal(await userCount(none.email), 0);

      const bad = await register('req-bad', 'MT-NOPE-NOPE');
      assert.equal(bad.res.status, 403);
      assert.equal(await userCount(bad.email), 0);

      const inv = await addInvite({ maxUses: 1 });
      const ok = await register('req-ok', `  ${inv.code.toLowerCase()} `);
      assert.equal(ok.res.status, 201, JSON.stringify(ok.res.body));
      assert.equal(await usedCount(inv.id), 1);

      const again = await register('req-again', inv.code);
      assert.equal(again.res.status, 403, 'a single-use code cannot be used twice');
      assert.equal(await userCount(again.email), 0);
      assert.equal(await usedCount(inv.id), 1, 'the refused attempt must not use a place');
    });
  });

  test('expired, disabled and used-up codes are refused by claimInvite', async () => {
    const expired = await addInvite({ expires: new Date(Date.now() - 3600_000) });
    const disabled = await addInvite({ active: false });
    const usedUp = await addInvite({ maxUses: 2, used: 2 });
    for (const inv of [expired, disabled, usedUp]) {
      await assert.rejects(withTx((tx) => claimInvite(tx, inv.code)), (e) => e.status === 403);
    }
    const fine = await addInvite({ expires: new Date(Date.now() + 86400_000) });
    assert.equal(await withTx((tx) => claimInvite(tx, fine.code)), fine.id);
    assert.equal(await usedCount(fine.id), 1);
  });

  test('two people racing for the last place: exactly one gets it', async () => {
    const inv = await addInvite({ maxUses: 1 });
    const results = await Promise.allSettled([1, 2, 3].map(() => withTx((tx) => claimInvite(tx, inv.code))));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(await usedCount(inv.id), 1);
  });

  test('if sign-up fails after the invite is claimed, the place is given back', async () => {
    const inv = await addInvite({ maxUses: 1 });
    await assert.rejects(withTx(async (tx) => {
      await claimInvite(tx, inv.code);
      throw new Error('something later in the sign-up failed');
    }), /something later/);
    assert.equal(await usedCount(inv.id), 0);
  });
});
