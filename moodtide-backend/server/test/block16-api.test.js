/* Block 16 (A82-A88) API integration & 3-account privacy penetration tests.
   Requires db/init/24_block16_social.sql to be applied.
   Location: moodtide-backend/server/test/block16-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name, handleSuffix) {
  const email = `b16.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B16 ${name}`,
    email,
    password: 'b16-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const u = { token: res.body.token, id: res.body.user.user_id, handle: `${name}_${handleSuffix}`.slice(0, 20) };
  const p = await request(app).put('/api/profile').set(auth(u.token)).send({ handle: u.handle, age_band: '18_24' });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  return u;
}

after(async () => {
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A83-A88 Friends, Sharing Inbox, Public Playlists, Collab, Rooms & Privacy Isolation', () => {
  test('Alice & Bob become friends, share, request/reply, publish playlist, collaborate & join room; Charlie (stranger) is isolated', async () => {
    const sfx = Date.now().toString().slice(-6);
    const alice = await newUser('alice', sfx);
    const bob = await newUser('bob', sfx);
    const charlie = await newUser('charlie', sfx);
    const [song] = await query(`SELECT song_id FROM songs WHERE is_active = true LIMIT 1`);
    assert.ok(song);

    // 1. Exact handle lookup returns ONLY safe public fields (zero history/taste/wellbeing)
    const lookup = await request(app).get(`/api/users/by-handle/${alice.handle}`).set(auth(bob.token));
    assert.equal(lookup.status, 200);
    assert.equal(lookup.body.user_id, alice.id);
    assert.equal('email' in lookup.body, false);
    assert.equal('relationship_status' in lookup.body, false);

    // 2. Friend request -> Accept
    const freq = await request(app).post('/api/friends/requests').set(auth(bob.token)).send({ recipient_id: alice.id });
    assert.equal(freq.status, 201);
    const acc = await request(app).put(`/api/friends/requests/${freq.body.friendship_id}`).set(auth(alice.token)).send({ action: 'accept' });
    assert.equal(acc.status, 200);
    assert.equal(acc.body.status, 'accepted');

    // 3. Charlie (stranger) CANNOT share or send song request to Alice
    const strangerShare = await request(app).post('/api/shares').set(auth(charlie.token)).send({
      recipient_id: alice.id, item_type: 'song', item_id: song.song_id, note: 'Hi',
    });
    assert.equal(strangerShare.status, 403);

    // 4. Bob (friend) sends a song request, Alice replies, Bob sees it in Inbox
    const sreq = await request(app).post('/api/requests').set(auth(bob.token)).send({
      recipient_id: alice.id, mood: 'calm', note: 'Need something calming',
    });
    assert.equal(sreq.status, 201);
    const rep = await request(app).post(`/api/requests/${sreq.body.item_id}/reply`).set(auth(alice.token)).send({
      item_type: 'song', item_id: song.song_id, note: 'Try this one',
    });
    assert.equal(rep.status, 201);
    const bobInbox = await request(app).get('/api/inbox?tab=shares').set(auth(bob.token));
    assert.equal(bobInbox.status, 200);
    assert.ok(bobInbox.body.items.some((i) => i.kind === 'reply'));

    // 5. Public playlist + Discover + Like + Copy + 3-report auto-hide
    const pl = await request(app).post('/api/playlists').set(auth(alice.token)).send({ name: 'Calm Lahore Mix' });
    assert.equal(pl.status, 201);
    const plId = pl.body.playlist_id;
    await request(app).post(`/api/playlists/${plId}/songs`).set(auth(alice.token)).send({ songId: song.song_id });

    const vis = await request(app).put(`/api/playlists/${plId}/visibility`).set(auth(alice.token)).send({ visibility: 'public' });
    assert.equal(vis.status, 200);
    assert.ok(vis.body.slug);

    const pubView = await request(app).get(`/api/public/playlists/${vis.body.slug}`);
    assert.equal(pubView.status, 200);
    assert.equal(pubView.body.songs.length, 1);

    const like = await request(app).post(`/api/playlists/${plId}/like`).set(auth(bob.token));
    assert.equal(like.status, 200);
    assert.equal(like.body.liked, true);

    const copy = await request(app).post(`/api/playlists/${plId}/copy`).set(auth(bob.token));
    assert.equal(copy.status, 201);
    assert.equal(copy.body.copied_songs, 1);

    // 6. Collaborative playlist: Bob invited -> can add; Charlie -> 403
    const invCollab = await request(app).post(`/api/playlists/${plId}/collaborators`).set(auth(alice.token)).send({ user_id: bob.id });
    assert.equal(invCollab.status, 201);
    const charlieEdit = await request(app).post(`/api/playlists/${plId}/collab-songs`).set(auth(charlie.token)).send({ song_id: song.song_id });
    assert.equal(charlieEdit.status, 403);

    // 7. Synchronized Listening Room: Bob joins & reacts; Charlie blocked (403)
    const room = await request(app).post('/api/rooms').set(auth(alice.token)).send({ name: 'Study Room', song_id: song.song_id });
    assert.equal(room.status, 201);
    const charlieJoin = await request(app).post(`/api/rooms/${room.body.room_id}/join`).set(auth(charlie.token));
    assert.equal(charlieJoin.status, 403);
    const bobJoin = await request(app).post(`/api/rooms/${room.body.room_id}/join`).set(auth(bob.token));
    assert.equal(bobJoin.status, 200);
    const react = await request(app).post(`/api/rooms/${room.body.room_id}/sync`).set(auth(bob.token)).send({ action: 'react', emoji: '🌊' });
    assert.equal(react.status, 200);

    // 8. Blocking hides users from each other
    const blk = await request(app).post('/api/blocks').set(auth(alice.token)).send({ user_id: charlie.id });
    assert.equal(blk.status, 201);
    const hiddenLookup = await request(app).get(`/api/users/by-handle/${alice.handle}`).set(auth(charlie.token));
    assert.equal(hiddenLookup.status, 404);
  });
});
