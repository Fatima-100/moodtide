/* Block 13 (A63-A68) API integration tests against PostgreSQL.
   Requires db/init/21_block13_next_brain.sql to be applied.
   Location: moodtide-backend/server/test/block13-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { computeTransitions } from '../src/transitions.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name) {
  const email = `b13.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B13 ${name}`,
    email,
    password: 'b13-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await query('INSERT INTO user_profile(user_id,habit_learning_enabled) VALUES(@u,true) ON CONFLICT(user_id) DO UPDATE SET habit_learning_enabled=true',{u:res.body.user.user_id});
  return { token: res.body.token, id: res.body.user.user_id };
}

after(async () => {
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A63-A66 Next Song Brain, devotional lock & outcome logging', () => {
  test('POST /api/next returns chosen song + alternates, logs decision, and records outcome', async () => {
    const u = await newUser('brain');
    const [musicSong] = await query(`SELECT song_id FROM songs WHERE is_active = true AND content_type = 'music' LIMIT 1`);
    assert.ok(musicSong, 'needs at least 1 active music song');

    const res = await request(app).post('/api/next').set(auth(u.token)).send({
      current_song_id: musicSong.song_id,
      session_id: `sess_${stamp}`,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.decision_id);
    assert.ok(res.body.next_song?.song_id);
    assert.equal(res.body.next_song.content_type, 'music');
    assert.equal(res.body.content_type_locked, 'music');
    assert.ok(Array.isArray(res.body.alternates));
    assert.ok(res.body.reason);

    // Record quick_skip outcome (< 10s)
    const out = await request(app).post(`/api/next/${res.body.decision_id}/outcome`).set(auth(u.token)).send({
      completed: false,
      listened_sec: 4,
    });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.outcome, 'quick_skip');
  });

  test('devotional/music lock: islamic current song ONLY returns islamic next song', async () => {
    const u = await newUser('islamic');
    const islSongs = await query(`SELECT song_id FROM songs WHERE is_active = true AND content_type = 'islamic' LIMIT 2`);
    if (islSongs.length < 2) return; // skip gracefully if catalog has < 2 islamic songs

    const res = await request(app).post('/api/next').set(auth(u.token)).send({
      current_song_id: islSongs[0].song_id,
      session_id: `isl_${stamp}`,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.content_type_locked, 'islamic');
    assert.equal(res.body.next_song.content_type, 'islamic');
  });

  test('computeTransitions runs cleanly on the database', async () => {
    const r = await computeTransitions();
    assert.ok(typeof r.states === 'number');
    assert.ok(typeof r.globalRows === 'number');
  });
});

describe('A64 & A67 Intent & Explore settings', () => {
  test('GET /api/intent/current and GET/PUT /api/explore/settings work', async () => {
    const u = await newUser('exp');

    const intent = await request(app).get('/api/intent/current').set(auth(u.token));
    assert.equal(intent.status, 200);
    assert.ok(intent.body.intent);

    const g1 = await request(app).get('/api/explore/settings').set(auth(u.token));
    assert.equal(g1.status, 200);
    assert.equal(g1.body.adapts_automatically, true);

    const p1 = await request(app).put('/api/explore/settings').set(auth(u.token)).send({ manual_override: 0.30 });
    assert.equal(p1.status, 200);
    assert.equal(p1.body.mode, 'manual');
    assert.equal(p1.body.manual_override, 0.30);

    const p2 = await request(app).put('/api/explore/settings').set(auth(u.token)).send({ manual_override: null });
    assert.equal(p2.status, 200);
    assert.equal(p2.body.adapts_automatically, true);
  });
});

describe('A68 Music profile stats, styles, weekly insight & song journal', () => {
  test('stats, styles + hide toggle, weekly insight, and journal CRUD all work', async () => {
    const u = await newUser('stats');
    const [song] = await query(`SELECT song_id FROM songs WHERE is_active = true AND content_type = 'music' LIMIT 1`);
    assert.ok(song);

    const stats = await request(app).get('/api/profile/stats').set(auth(u.token));
    assert.equal(stats.status, 200, JSON.stringify(stats.body));
    assert.equal(stats.body.window_days, 30);
    assert.ok(Array.isArray(stats.body.top_genres));

    const styles = await request(app).get('/api/profile/styles').set(auth(u.token));
    assert.equal(styles.status, 200);
    assert.ok(Array.isArray(styles.body.styles));

    const hide = await request(app).put('/api/profile/styles/night_owl/hide').set(auth(u.token)).send({ hidden: true });
    assert.equal(hide.status, 200);
    assert.equal(hide.body.hidden, true);

    const insight = await request(app).get('/api/profile/weekly-insight').set(auth(u.token));
    assert.equal(insight.status, 200);
    assert.ok(insight.body.headline);

    // Song journal CRUD
    const created = await request(app).post('/api/journal').set(auth(u.token)).send({
      song_id: song.song_id,
      note: 'Listened while raining in Lahore',
      mood: 'calm',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.ok(created.body.note_id);

    const listed = await request(app).get('/api/journal').set(auth(u.token));
    assert.equal(listed.status, 200);
    assert.equal(listed.body.count, 1);

    const deleted = await request(app).delete(`/api/journal/${created.body.note_id}`).set(auth(u.token));
    assert.equal(deleted.status, 200);
  });
});
