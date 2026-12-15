/* Batch 2 backend fix tests (F13, F14, F15, F16).
   Location: moodtide-backend/server/test/f13-f16-fixes.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { isTestRuntime } from '../src/ratelimit.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(tag) {
  const email = `f13.${tag}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `F13 ${tag}`,
    email,
    password: 'f13-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.token, id: res.body.user.user_id };
}

async function makeFriends(a, b) {
  const reqRes = await request(app).post('/api/friends/requests').set(auth(a.token)).send({ recipient_id: b.id });
  assert.equal(reqRes.status, 201);
  const accRes = await request(app).put(`/api/friends/requests/${reqRes.body.friendship_id}`).set(auth(b.token)).send({ action: 'accept' });
  assert.equal(accRes.status, 200);
}

after(async () => {
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('F16 ratelimit test-mode detection', () => {
  test('only triggers on NODE_ENV=test or node --test, never on path substrings', () => {
    assert.equal(isTestRuntime({ NODE_ENV: 'production' }, []), false);
    assert.equal(isTestRuntime({}, []), false);
    assert.equal(isTestRuntime({ NODE_ENV: 'test' }, []), true);
    assert.equal(isTestRuntime({ NODE_TEST_CONTEXT: 'child-v8' }, []), true);
    assert.equal(isTestRuntime({}, ['--test']), true);
  });
});

describe('F13-F15 Backend fixes', () => {
  test('F13: DELETE /api/friends/<own id> returns 400 and leaves friendships intact', async () => {
    const a = await newUser('self_a');
    const b = await newUser('self_b');
    await makeFriends(a, b);

    const selfDel = await request(app).delete(`/api/friends/${a.id}`).set(auth(a.token));
    assert.equal(selfDel.status, 400);

    const list = await request(app).get('/api/friends').set(auth(a.token));
    assert.equal(list.status, 200);
    assert.equal(list.body.count, 1);
  });

  test('F14: Free plan playlist copy enforces the daily playlist limit (4th copy returns 402)', async () => {
    const owner = await newUser('copy_owner');
    const copier = await newUser('copier');

    const pl = await request(app).post('/api/playlists').set(auth(owner.token)).send({ name: 'Public Source' });
    assert.equal(pl.status, 201);
    const vis = await request(app).put(`/api/playlists/${pl.body.playlist_id}/visibility`).set(auth(owner.token)).send({ visibility: 'public' });
    assert.equal(vis.status, 200);

    for (let i = 0; i < 3; i++) {
      const c = await request(app).post(`/api/playlists/${pl.body.playlist_id}/copy`).set(auth(copier.token));
      assert.equal(c.status, 201, `Copy ${i + 1} failed: ${JSON.stringify(c.body)}`);
    }

    const fourth = await request(app).post(`/api/playlists/${pl.body.playlist_id}/copy`).set(auth(copier.token));
    assert.equal(fourth.status, 402);
    assert.equal(fourth.body.code, 'LIMIT_REACHED');
  });

  test('F15: Concurrent room joins and queue_add syncs preserve all members and queued songs', async () => {
    const host = await newUser('room_host');
    const guests = await Promise.all([
      newUser('g1'),
      newUser('g2'),
      newUser('g3'),
      newUser('g4'),
      newUser('g5'),
    ]);
    await Promise.all(guests.map((g) => makeFriends(host, g)));

    const roomRes = await request(app).post('/api/rooms').set(auth(host.token)).send({ name: 'Race Safe Room' });
    assert.equal(roomRes.status, 201);
    const roomId = roomRes.body.room_id;

    // 5 friends join concurrently + host joins => all 6 unique members must be retained
    const joinResults = await Promise.all([
      ...guests.map((g) => request(app).post(`/api/rooms/${roomId}/join`).set(auth(g.token))),
      request(app).post(`/api/rooms/${roomId}/join`).set(auth(host.token)),
    ]);
    for (const r of joinResults) assert.equal(r.status, 200, JSON.stringify(r.body));

    const songs = await query('SELECT song_id FROM songs WHERE is_active = true LIMIT 6');
    assert.equal(songs.length, 6);

    // 6 concurrent queue_add sync actions => all 6 items must be retained
    const syncActors = [host, ...guests];
    const queueResults = await Promise.all(
      songs.map((s, idx) =>
        request(app)
          .post(`/api/rooms/${roomId}/sync`)
          .set(auth(syncActors[idx].token))
          .send({ action: 'queue_add', song_id: s.song_id })
      )
    );
    for (const r of queueResults) assert.equal(r.status, 200, JSON.stringify(r.body));

    const latest = await request(app).get(`/api/rooms/${roomId}`).set(auth(host.token));
    assert.equal(latest.status, 200);
    assert.equal(latest.body.members.length, 6);
    assert.equal(latest.body.queue.length, 6);
  });
});
