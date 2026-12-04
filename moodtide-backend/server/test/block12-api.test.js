/* Block 12 (A57-A62) API integration tests against PostgreSQL.
   Requires db/init/20_block12_shelves_history_context.sql to be applied.
   Location: moodtide-backend/server/test/block12-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { clearShelfCache } from '../src/shelves.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name) {
  const email = `b12.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B12 ${name}`,
    email,
    password: 'b12-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.token, id: res.body.user.user_id };
}

after(async () => {
  clearShelfCache();
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A57-A58 Browse shelves, cache, and More/Less like this', () => {
  test('GET /api/browse/shelves returns 7 shelves, caches on 2nd call, and POST /api/feedback/taste invalidates cache', async () => {
    const u = await newUser('shelves');
    const [song] = await query(`SELECT song_id FROM songs WHERE is_active = true AND content_type = 'music' LIMIT 1`);
    assert.ok(song, 'needs at least 1 active music song in DB');

    const r1 = await request(app).get('/api/browse/shelves').set(auth(u.token));
    assert.equal(r1.status, 200);
    assert.equal(r1.headers['x-shelf-cache'], 'MISS');
    assert.equal(r1.body.shelves.length, 7);

    const r2 = await request(app).get('/api/browse/shelves').set(auth(u.token));
    assert.equal(r2.status, 200);
    assert.equal(r2.headers['x-shelf-cache'], 'HIT');

    const fb = await request(app).post('/api/feedback/taste').set(auth(u.token)).send({
      songId: song.song_id,
      direction: 'less',
      shelfId: 'for_your_mood',
    });
    assert.equal(fb.status, 200, JSON.stringify(fb.body));
    assert.equal(fb.body.ok, true);
    assert.ok(Array.isArray(fb.body.replacement_songs));

    // Cache must be invalidated after feedback
    const r3 = await request(app).get('/api/browse/shelves').set(auth(u.token));
    assert.equal(r3.status, 200);
    assert.equal(r3.headers['x-shelf-cache'], 'MISS');
  });
});

describe('A59 Cursor listening history, pause, and delete', () => {
  test('records plays, paginates with cursor, respects history_paused, and deletes entries', async () => {
    const u = await newUser('hist');
    const songs = await query(`SELECT song_id FROM songs WHERE is_active = true LIMIT 3`);
    assert.ok(songs.length >= 2, 'needs at least 2 active songs in DB');

    for (const s of songs) {
      const p = await request(app).post('/api/plays').set(auth(u.token)).send({
        songId: s.song_id,
        completed: true,
        listenedSec: 120,
        source: 'search',
      });
      assert.equal(p.status, 201);
    }

    // Legacy array response still works with no query params
    const legacy = await request(app).get('/api/history').set(auth(u.token));
    assert.equal(legacy.status, 200);
    assert.ok(Array.isArray(legacy.body));
    assert.equal(legacy.body.length, songs.length);

    // Paged v2 response with limit=2
    const page1 = await request(app).get('/api/history?paged=true&limit=2').set(auth(u.token));
    assert.equal(page1.status, 200);
    assert.equal(page1.body.items.length, 2);
    assert.equal(page1.body.has_more, songs.length > 2);

    if (page1.body.next_cursor) {
      const page2 = await request(app).get(`/api/history?cursor=${page1.body.next_cursor}&limit=2`).set(auth(u.token));
      assert.equal(page2.status, 200);
      assert.equal(page2.body.items.length, songs.length - 2);
    }

    // Pause history -> new play must not insert a history row
    const pause = await request(app).put('/api/profile').set(auth(u.token)).send({ history_paused: true });
    assert.equal(pause.status, 200);
    const pausedPlay = await request(app).post('/api/plays').set(auth(u.token)).send({
      songId: songs[0].song_id,
      completed: true,
      listenedSec: 90,
    });
    assert.equal(pausedPlay.status, 201);
    assert.equal(pausedPlay.body.history_paused, true);

    const afterPause = await request(app).get('/api/history').set(auth(u.token));
    assert.equal(afterPause.body.length, songs.length);

    // Delete single entry, then clear all
    const delOne = await request(app).delete(`/api/history/${afterPause.body[0].history_id}`).set(auth(u.token));
    assert.equal(delOne.status, 200);

    const delAll = await request(app).delete('/api/history').set(auth(u.token));
    assert.equal(delAll.status, 200);
    assert.equal(delAll.body.deleted, songs.length - 1);
  });
});

describe('A60-A61 Context detection & prayer card', () => {
  test('GET /api/context/current, POST /api/context/feedback, and GET /api/context/prayer-card work', async () => {
    const u = await newUser('ctx');

    const cur = await request(app).get('/api/context/current').set(auth(u.token));
    assert.equal(cur.status, 200);
    assert.ok('context' in cur.body);

    const fb = await request(app).post('/api/context/feedback').set(auth(u.token)).send({
      context: 'focus',
      confirmed: false,
    });
    assert.equal(fb.status, 200);
    assert.ok(fb.body.rule.suppressed_until);

    const prayer = await request(app).get('/api/context/prayer-card').set(auth(u.token));
    assert.equal(prayer.status, 200);
    assert.equal(prayer.body.enabled, false);
  });
});
