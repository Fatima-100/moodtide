/* A39: admin endpoints for invite codes and the beta bug log.
   Needs the database with db/init loaded (including 16_beta.sql). Uses temporary users (one made admin), invites and
   bugs, and deletes them. Location: moodtide-backend/server/test/beta-admin.test.js */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, withTx, closePool } from '../src/db.js';
import { claimInvite } from '../src/beta.js';

const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const PASSWORD = 'a39-test-password';
const marker = `a39-${run}`;
const users = [];
let admin, plain;

async function newUser(tag) {
  const email = `a39.${tag}.${run}@a39test.invalid`;
  const reg = await request(app).post('/api/auth/register').send({ username: `A39 ${tag}`, email, password: PASSWORD });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  users.push(reg.body.user.user_id);
  return { id: reg.body.user.user_id, token: reg.body.token, email };
}
async function newAdmin(tag) {
  const u = await newUser(tag);
  await query("UPDATE users SET role_id = (SELECT role_id FROM roles WHERE role_name = 'admin') WHERE user_id = @u", { u: u.id });
  const login = await request(app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { ...u, token: login.body.token };
}
const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const call = (method, u, path, body) => {
  const r = request(app)[method](`/api/admin${path}`);
  if (u) r.set(as(u));
  return body === undefined ? r : r.send(body);
};

describe('A39 admin: invites and bug log', () => {
  before(async () => { admin = await newAdmin('admin'); plain = await newUser('plain'); });
  after(async () => {
    await query('DELETE FROM beta_bugs WHERE reporter = @m', { m: marker });
    await query('DELETE FROM users WHERE user_id = ANY(@ids)', { ids: users });
    await query('DELETE FROM invites WHERE note = @m', { m: marker });
    await closePool();
  });

  test('no login gives 401 and a normal user gives 403 on every endpoint', async () => {
    const calls = [['get', '/invites'], ['post', '/invites'], ['put', '/invites/inv_x'], ['get', '/bugs'], ['post', '/bugs'], ['put', '/bugs/bug_x']];
    for (const [method, path] of calls) {
      assert.equal((await call(method, null, path, method === 'get' ? undefined : {})).status, 401, `${method} ${path} without a login`);
      assert.equal((await call(method, plain, path, method === 'get' ? undefined : {})).status, 403, `${method} ${path} as a normal user`);
    }
  });

  test('POST /invites makes codes with a limit, an expiry and a note; the list shows their state', async () => {
    const r = await call('post', admin, '/invites', { count: 3, max_uses: 2, expires_in_days: 7, note: marker });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.invites.length, 3);
    assert.equal(new Set(r.body.invites.map((i) => i.code)).size, 3);
    for (const i of r.body.invites) {
      assert.match(i.code, /^MT-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      assert.equal(i.max_uses, 2);
      assert.equal(i.used_count, 0);
      const days = (new Date(i.expires_at) - Date.now()) / 86400000;
      assert.ok(days > 6.9 && days <= 7, `${days} days`);
    }
    const log = await query("SELECT user_id FROM audit_log WHERE table_name = 'Invites' AND record_id = @r", { r: r.body.invites[0].invite_id });
    assert.equal(log[0].user_id, admin.id, 'the audit row names the admin');

    const list = await call('get', admin, '/invites?state=usable&limit=200');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const mine = list.body.invites.filter((i) => i.note === marker);
    assert.equal(mine.length, 3);
    assert.ok(mine.every((i) => i.remaining === 2 && i.state === 'usable'));
    assert.ok(Number.isInteger(list.body.total) && list.body.total >= 3);

    const defaults = await call('post', admin, '/invites', { note: marker });
    assert.equal(defaults.status, 201);
    assert.equal(defaults.body.invites.length, 1);
    assert.equal(defaults.body.invites[0].max_uses, 1);
    assert.equal(defaults.body.invites[0].expires_at, null);
  });

  test('PUT /invites/:id switches a code off and on; a switched-off code cannot be used', async () => {
    const made = (await call('post', admin, '/invites', { note: marker })).body.invites[0];
    const off = await call('put', admin, `/invites/${made.invite_id}`, { is_active: false });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.is_active, false);
    await assert.rejects(withTx((tx) => claimInvite(tx, made.code)), (e) => e.status === 403);
    const listed = (await call('get', admin, '/invites?state=disabled&limit=200')).body.invites.find((i) => i.invite_id === made.invite_id);
    assert.equal(listed.state, 'disabled');
    assert.equal((await call('put', admin, `/invites/${made.invite_id}`, { is_active: true })).body.is_active, true);
    assert.equal(await withTx((tx) => claimInvite(tx, made.code)), made.invite_id);
    const used = (await call('get', admin, '/invites?state=used_up&limit=200')).body.invites.find((i) => i.invite_id === made.invite_id);
    assert.equal(used.state, 'used_up');
    assert.equal((await call('put', admin, '/invites/inv_does_not_exist', { is_active: false })).status, 404);
  });

  test('invite requests with bad input are refused with 400', async () => {
    for (const body of [{ count: 0 }, { count: 51 }, { count: 'x' }, { count: 1.5 }, { max_uses: 0 }, { max_uses: 101 },
      { expires_in_days: 0 }, { expires_in_days: 366 }, { note: 'x'.repeat(201) }]) {
      assert.equal((await call('post', admin, '/invites', body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await call('put', admin, '/invites/inv_x', {})).status, 400);
    assert.equal((await call('put', admin, '/invites/inv_x', { is_active: 'yes' })).status, 400);
    for (const q of ['state=bogus', 'limit=0', 'limit=201', 'limit=abc', 'offset=-1']) {
      assert.equal((await call('get', admin, `/invites?${q}`)).status, 400, q);
    }
  });

  test('bug log: add, update, resolve, reopen and list in the right order', async () => {
    const add = (body) => call('post', admin, '/bugs', { reporter: marker, ...body });
    const low = await add({ title: 'Typo on the settings page', severity: 'low', page: 'settings' });
    assert.equal(low.status, 201, JSON.stringify(low.body));
    assert.equal(low.body.status, 'open');
    assert.equal(low.body.resolved_at, null);
    const blocker = await add({ title: 'Cannot play any song', severity: 'blocker', details: 'Android Chrome' });
    const dflt = await add({ title: 'Slow search' });
    assert.equal(dflt.body.severity, 'medium');
    const high = await add({ title: 'Skips twice then stops', severity: 'high' });

    const fixed = await call('put', admin, `/bugs/${high.body.bug_id}`, { status: 'fixed', fixed_in: 'PR #41' });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.equal(fixed.body.status, 'fixed');
    assert.equal(fixed.body.fixed_in, 'PR #41');
    assert.ok(fixed.body.resolved_at);
    assert.equal(fixed.body.title, 'Skips twice then stops', 'other fields are untouched');

    const list = await call('get', admin, '/bugs?limit=200');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const mine = list.body.bugs.filter((b) => b.reporter === marker);
    assert.deepEqual(mine.map((b) => b.title), ['Cannot play any song', 'Slow search', 'Typo on the settings page', 'Skips twice then stops'],
      'open bugs first, worst first; fixed bugs last');
    assert.ok(list.body.total >= 4);
    assert.deepEqual((await call('get', admin, '/bugs?status=fixed&limit=200')).body.bugs.filter((b) => b.reporter === marker).map((b) => b.bug_id), [high.body.bug_id]);
    assert.deepEqual((await call('get', admin, '/bugs?severity=blocker&limit=200')).body.bugs.filter((b) => b.reporter === marker).map((b) => b.bug_id), [blocker.body.bug_id]);

    const reopened = await call('put', admin, `/bugs/${high.body.bug_id}`, { status: 'open' });
    assert.equal(reopened.body.status, 'open');
    assert.equal(reopened.body.resolved_at, null, 'reopening clears the resolved time');
    assert.equal(reopened.body.fixed_in, 'PR #41', 'the note about the fix is kept');
    const dup = await call('put', admin, `/bugs/${low.body.bug_id}`, { status: 'duplicate', severity: 'low', details: 'Same as the settings bug' });
    assert.ok(dup.body.resolved_at);
    assert.equal(dup.body.details, 'Same as the settings bug');
    const log = await query("SELECT count(*) AS n FROM audit_log WHERE table_name = 'Beta_Bugs' AND record_id = @r", { r: high.body.bug_id });
    assert.equal(log[0].n, 3, 'insert, fix and reopen are all in the audit log');
  });

  test('bug log refuses bad input and unknown ids', async () => {
    for (const body of [{}, { title: '' }, { title: '   ' }, { title: 'x'.repeat(201) }, { title: 'ok', severity: 'urgent' },
      { title: 'ok', details: 'x'.repeat(4001) }, { title: 'ok', page: 'x'.repeat(101) }, { title: 'ok', reporter: 'x'.repeat(101) }]) {
      assert.equal((await call('post', admin, '/bugs', body)).status, 400, JSON.stringify(body));
    }
    const one = (await call('post', admin, '/bugs', { title: 'Temporary', reporter: marker })).body;
    for (const body of [{}, { status: 'done' }, { severity: 'urgent' }, { fixed_in: 'x'.repeat(101) }]) {
      assert.equal((await call('put', admin, `/bugs/${one.bug_id}`, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await call('put', admin, '/bugs/bug_does_not_exist', { status: 'fixed' })).status, 404);
    for (const q of ['status=bogus', 'severity=bogus', 'limit=0', 'offset=-1']) {
      assert.equal((await call('get', admin, `/bugs?${q}`)).status, 400, q);
    }
  });
});
