/* Block 11 (A51-A55) API integration tests against PostgreSQL.
   Requires db/init/19_user_profile_v2.sql to be applied. Cleans up temporary users.
   Location: moodtide-backend/server/test/block11-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { setTestMailer } from '../src/mailer.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name) {
  const email = `b11.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B11 ${name}`,
    email,
    password: 'b11-initial-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.token, id: res.body.user.user_id, email };
}

after(async () => {
  setTestMailer(null);
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A51-A52 Profile & under-18 safety gates', () => {
  test('GET /api/profile returns defaults, PUT saves fields, duplicate handle returns 409', async () => {
    const u1 = await newUser('prof1');
    const u2 = await newUser('prof2');
    const handle = `u_${Date.now().toString().slice(-8)}`;

    const g0 = await request(app).get('/api/profile').set(auth(u1.token));
    assert.equal(g0.status, 200);
    assert.equal(g0.body.onboarding_step, 0);
    assert.equal(g0.body.relationship_status, 'prefer_not_to_say');

    const avail1 = await request(app).get(`/api/profile/handle-available?handle=${handle}`).set(auth(u1.token));
    assert.equal(avail1.status, 200);
    assert.equal(avail1.body.available, true);

    const p1 = await request(app).put('/api/profile').set(auth(u1.token)).send({
      handle,
      display_name: 'Fatima Test',
      age_band: '18_24',
      profession: 'student',
      city: 'Lahore',
      adventurousness: 0.75,
    });
    assert.equal(p1.status, 200, JSON.stringify(p1.body));
    assert.equal(p1.body.handle, handle);
    assert.equal(p1.body.is_under_18, false);

    // Duplicate handle rejected with 409
    const p2 = await request(app).put('/api/profile').set(auth(u2.token)).send({ handle });
    assert.equal(p2.status, 409);
  });

  test('under-18 profile enforces privacy & safety rules', async () => {
    const u = await newUser('teen');
    const res = await request(app).put('/api/profile').set(auth(u.token)).send({
      age_band: 'under_18',
      relationship_status: 'in_a_relationship',
      personalise_with_status: true,
      profile_visibility: 'public',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.is_under_18, true);
    assert.equal(res.body.under_18_enforced, true);
    assert.equal(res.body.relationship_status, 'prefer_not_to_say');
    assert.equal(res.body.personalise_with_status, false);
    assert.equal(res.body.profile_visibility, 'friends_only');
  });
});

describe('A52-A53 Multi-step onboarding & cold-start seeding', () => {
  test('taste -> mix -> complete seeds affinities, explore_rate, and creates first batch', async () => {
    const u = await newUser('obv2');
    const genres = (await query(`SELECT genre_id FROM genres WHERE left(genre_id, 8) <> 'gen_isl_' LIMIT 2`)).map((g) => g.genre_id);
    const artists = (await query('SELECT artist_id FROM artists LIMIT 2')).map((a) => a.artist_id);

    const step3 = await request(app).post('/api/onboarding/taste').set(auth(u.token)).send({
      languages: ['urdu'],
      genres,
      artist_ids: artists,
      purposes: ['relax', 'focus'],
      listen_times: ['night'],
      adventurousness: 0.75,
    });
    assert.equal(step3.status, 201, JSON.stringify(step3.body));
    assert.equal(step3.body.onboarding_step, 3);
    assert.equal(step3.body.explore_rate, 0.25);
    assert.equal(step3.body.seed_artists_saved, artists.length);

    const mix = await request(app).get('/api/onboarding/mix').set(auth(u.token));
    assert.equal(mix.status, 200);
    assert.ok(Array.isArray(mix.body.songs));

    const lovedIds = mix.body.songs.slice(0, 3).map((s) => s.song_id);
    const step4 = await request(app).post('/api/onboarding/complete').set(auth(u.token)).send({
      loved_song_ids: lovedIds,
    });
    assert.equal(step4.status, 201, JSON.stringify(step4.body));
    assert.equal(step4.body.onboarding_step, 4);
    assert.ok(step4.body.batch_id);
    assert.equal(step4.body.loved_songs_seeded, lovedIds.length);
  });
});

describe('A54 Password reset & session revocation', () => {
  test('forgot-password -> reset-password revokes old session and allows new login', async () => {
    const u = await newUser('reset');
    let capturedToken = null;
    setTestMailer(async ({ token }) => { capturedToken = token; });

    const f1 = await request(app).post('/api/auth/forgot-password').send({ email: u.email });
    assert.equal(f1.status, 200);
    assert.ok(capturedToken, 'reset token should be sent to mailer');

    // Unknown email still returns 200 (no enumeration)
    const f2 = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    assert.equal(f2.status, 200);

    const r1 = await request(app).post('/api/auth/reset-password').send({
      token: capturedToken,
      new_password: 'new-strong-password',
    });
    assert.equal(r1.status, 200);

    // Old session token is now revoked
    const meOld = await request(app).get('/api/auth/me').set(auth(u.token));
    assert.equal(meOld.status, 401);

    // Reusing reset token fails
    const r2 = await request(app).post('/api/auth/reset-password').send({
      token: capturedToken,
      new_password: 'another-password',
    });
    assert.equal(r2.status, 400);

    // Login with new password works (short session stay_signed_in: false)
    const login = await request(app).post('/api/auth/login').send({
      email: u.email,
      password: 'new-strong-password',
      stay_signed_in: false,
    });
    assert.equal(login.status, 200);
    assert.ok(login.body.token);
  });
});

describe('A55 Unified Home endpoint', () => {
  test('GET /api/home returns greeting, current_mood, mood_weather, and shelves', async () => {
    const u = await newUser('home');
    const res = await request(app).get('/api/home').set(auth(u.token));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.greeting?.title);
    assert.ok(res.body.current_mood?.mood);
    assert.ok(res.body.mood_weather?.label);
    assert.ok(Array.isArray(res.body.shelves));
    assert.ok(res.body.shelves.length >= 2);
  });
});
