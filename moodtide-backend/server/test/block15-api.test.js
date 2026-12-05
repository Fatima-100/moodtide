/* Block 15 (A76-A81) API integration tests against PostgreSQL.
   Requires db/init/23_block15_wellbeing_programs.sql to be applied.
   Location: moodtide-backend/server/test/block15-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name) {
  const email = `b15.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B15 ${name}`,
    email,
    password: 'b15-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.token, id: res.body.user.user_id, email };
}

after(async () => {
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A76-A79 Wellbeing consent, 18+ gate, Q9 safety intercept & deletion', () => {
  test('safety-resources logs ZERO events, Q9 triggers safety without storing a check, and delete removes all data', async () => {
    const u = await newUser('wb');

    const safe = await request(app).get('/api/wellbeing/safety-resources?country=PK').set(auth(u.token));
    assert.equal(safe.status, 200);
    assert.equal(safe.body.safety_triggered, true);
    const [{ n: evCount }] = await query('SELECT count(*)::int AS n FROM events WHERE user_id = @u', { u: u.id });
    assert.equal(evCount, 0, 'safety path must NEVER write to events');

    // Consent as 18+ with keep_raw_answers = false
    const c = await request(app).post('/api/wellbeing/consent').set(auth(u.token)).send({
      age_18_confirmed: true,
      keep_raw_answers: false,
    });
    assert.equal(c.status, 201);

    // 2 heavy gentle checks -> offers Level 2
    const g1 = await request(app).post('/api/wellbeing/gentle').set(auth(u.token)).send({ sleep: 1, energy: 2, connection: 1, overwhelmed: 5 });
    assert.equal(g1.status, 201);
    assert.equal(g1.body.band, 'carrying_a_lot');

    const g2 = await request(app).post('/api/wellbeing/gentle').set(auth(u.token)).send({ sleep: 2, energy: 2, connection: 2, overwhelmed: 4 });
    assert.equal(g2.status, 201);
    assert.equal(g2.body.offer_level_2, true);

    // PHQ-9 with Q9 > 0 immediately activates safety path
    const q9 = await request(app).post('/api/wellbeing/questionnaire').set(auth(u.token)).send({
      level: 'phq9',
      answers: [1, 1, 0, 0, 0, 0, 0, 0, 1],
    });
    assert.equal(q9.status, 200);
    assert.equal(q9.body.safety_triggered, true);

    // Kindness suggestions & dismiss
    const sug = await request(app).get('/api/wellbeing/suggestions').set(auth(u.token));
    assert.equal(sug.status, 200);
    assert.ok(sug.body.suggestions.length <= 2);

    const dis = await request(app).post('/api/wellbeing/suggestions/breathing_break/dismiss').set(auth(u.token)).send({ mode: 'never' });
    assert.equal(dis.status, 200);

    // Admin aggregate view hides groups < 10 users
    const adminView = await query('SELECT * FROM v_admin_wellbeing_summary');
    assert.ok(adminView.every((r) => r.users >= 10));

    // One-tap delete removes everything
    const del = await request(app).delete('/api/wellbeing/data').set(auth(u.token));
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted_checks, 2);
  });

  test('under-18 user is blocked from Level 2 questionnaires', async () => {
    const u = await newUser('teen');
    await request(app).put('/api/profile').set(auth(u.token)).send({ age_band: 'under_18' });
    const c = await request(app).post('/api/wellbeing/consent').set(auth(u.token)).send({ age_18_confirmed: true });
    assert.equal(c.status, 201);
    assert.equal(c.body.age_18_confirmed, false);

    const q = await request(app).post('/api/wellbeing/questionnaire').set(auth(u.token)).send({ level: 'phq2', answers: [1, 1] });
    assert.equal(q.status, 403);
  });
});

describe('A80 7-Day Goal Programs (Free preview vs Premium)', () => {
  test('Free user can preview Day 1 of 7-Day Calm, hits 402 on Day 2 and on Premium-only programs', async () => {
    const u = await newUser('prog');
    const list = await request(app).get('/api/programs').set(auth(u.token));
    assert.equal(list.status, 200);
    assert.ok(list.body.programs.length >= 3);

    // Premium-only program (Deep Focus Week) returns 402
    const blocked = await request(app).post('/api/programs/prog_focus_7/enroll').set(auth(u.token));
    assert.equal(blocked.status, 402);
    assert.equal(blocked.body.code, 'LIMIT_REACHED');

    // 7-Day Calm has Day 1 free preview
    const enroll = await request(app).post('/api/programs/prog_calm_7/enroll').set(auth(u.token));
    assert.equal(enroll.status, 201);

    const day1 = await request(app).post('/api/programs/prog_calm_7/complete-day').set(auth(u.token)).send({ day: 1 });
    assert.equal(day1.status, 200);

    const day2 = await request(app).post('/api/programs/prog_calm_7/complete-day').set(auth(u.token)).send({ day: 2 });
    assert.equal(day2.status, 402);
  });
});

describe('A81 Privacy & Data Control Center', () => {
  test('overview, settings toggle, full JSON export, and password-confirmed account deletion work', async () => {
    const u = await newUser('priv');
    const ov = await request(app).get('/api/privacy/overview').set(auth(u.token));
    assert.equal(ov.status, 200);
    assert.ok('counts' in ov.body);

    const set = await request(app).put('/api/privacy/settings').set(auth(u.token)).send({ history_paused: true });
    assert.equal(set.status, 200);
    assert.equal(set.body.settings.history_paused, true);

    const exp = await request(app).get('/api/privacy/export').set(auth(u.token));
    assert.equal(exp.status, 200);
    assert.equal(exp.body.account.user_id, u.id);

    // Wrong password rejected
    const badDel = await request(app).delete('/api/privacy/account').set(auth(u.token)).send({ password: 'wrong' });
    assert.equal(badDel.status, 401);

    // Right password deletes user cleanly
    const goodDel = await request(app).delete('/api/privacy/account').set(auth(u.token)).send({ password: 'b15-test-password' });
    assert.equal(goodDel.status, 200);
    assert.equal(goodDel.body.deleted, true);

    const rows = await query('SELECT 1 FROM users WHERE user_id = @u', { u: u.id });
    assert.equal(rows.length, 0);
  });
});
