/* Block 17 (A89-A92) API integration tests against PostgreSQL.
   Location: moodtide-backend/server/test/block17-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name, isAdmin = false) {
  const email = `b17.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B17 ${name}`,
    email,
    password: 'b17-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  if (isAdmin) {
    await query(`UPDATE users SET role_id = 'rol_1' WHERE user_id = @id`, { id: res.body.user.user_id });
    const login = await request(app).post('/api/auth/login').send({ email, password: 'b17-test-password' });
    return { token: login.body.token, id: login.body.user.user_id };
  }
  return { token: res.body.token, id: res.body.user.user_id };
}

after(async () => {
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A92 Phase 2 Online A/B Analytics endpoint', () => {
  test('non-admin gets 403; admin gets ranker_ab, exploration_ab, and mood_conversation stats', async () => {
    const regular = await newUser('reg', false);
    const admin = await newUser('adm', true);

    const denied = await request(app).get('/api/admin/experiments/phase2').set(auth(regular.token));
    assert.equal(denied.status, 403);

    const ok = await request(app).get('/api/admin/experiments/phase2').set(auth(admin.token));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(Array.isArray(ok.body.ranker_ab));
    assert.ok(Array.isArray(ok.body.exploration_ab));
    assert.ok('confirm_rate' in ok.body.mood_conversation);
  });
});
