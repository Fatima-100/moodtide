/* A40: skip-aware next picks. The catalog test runs in a transaction that is rolled back; the HTTP test
   uses a temporary user and deletes it. Needs the database with some songs.
   Location: moodtide-backend/server/test/next.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, withTx, closePool } from '../src/db.js';
import { insertEvents, parseEvents } from '../src/events.js';
import { generateNext, toListens, findSkipStreak, isLikeSkipped, choosePicks } from '../src/next.js';

const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const email = `a40.${run}@example.com`;
const listens = (pattern) => [...pattern].map((c, i) => ({ song_id: `s${i}`, skipped: c === 'x' }));

after(async () => {
  await query('DELETE FROM users WHERE email = @e', { e: email });
  await closePool();
});

describe('A40 skip rule', () => {
  test('events become listens, and a skip wins over other events for the same song', () => {
    const got = toListens([
      { song_id: 'a', event_type: 'skip' }, { song_id: 'a', event_type: 'play_end' },
      { song_id: 'b', event_type: 'play_end' }, { song_id: 'a', event_type: 'play_end' }]);
    assert.deepEqual(got.map((l) => [l.song_id, l.skipped]), [['a', true], ['b', false], ['a', false]]);
  });

  test('on after two skips in a row, for the next 3 listens', () => {
    assert.equal(findSkipStreak(listens('')), null);
    assert.equal(findSkipStreak(listens('x')), null);
    assert.equal(findSkipStreak(listens('x.x')), null, 'not in a row');
    assert.deepEqual(findSkipStreak(listens('..xx')), ['s2', 's3']);
    assert.deepEqual(findSkipStreak(listens('xxx')), ['s0', 's1', 's2']);
    assert.deepEqual(findSkipStreak(listens('xx..')), ['s0', 's1'], 'two listens later it is still on');
    assert.equal(findSkipStreak(listens('xx...')), null, 'three listens later it is off');
    assert.deepEqual(findSkipStreak(listens('xx.x')), ['s0', 's1']);
    assert.equal(findSkipStreak(listens('xx.x.')), null, 'one lone skip does not restart it');
  });

  test('similar means a shared genre, or energy within 0.15', () => {
    const skipped = [{ genres: ['g1'], energy: 0.9 }];
    assert.ok(isLikeSkipped({ genres: ['g1', 'g2'], energy: 0.1 }, skipped));
    assert.ok(isLikeSkipped({ genres: [], energy: 0.75 }, skipped));
    assert.ok(!isLikeSkipped({ genres: ['g2'], energy: 0.74 }, skipped));
  });

  test('exploration takes 1 of 5 places, or 2 of 5 under the rule', () => {
    const ranked = Array.from({ length: 20 }, (_, i) => ({ id: i, total: 20 - i, explore: i >= 10 }));
    const byScore = (a, b) => b.total - a.total;
    assert.deepEqual(choosePicks(ranked, 5, 0.2, byScore).map((s) => s.id), [0, 1, 2, 3, 10]);
    assert.deepEqual(choosePicks(ranked, 5, 0.4, byScore).map((s) => s.id), [0, 1, 2, 10, 11]);
    assert.equal(choosePicks(ranked.slice(0, 10), 5, 0.4, byScore).length, 5, 'filled when nothing is left to explore');
    // the only familiar songs are like the skipped ones: they do not get reserved places
    const marked = ranked.map((s) => ({ ...s, similar: !s.explore }));
    assert.deepEqual(choosePicks(marked, 5, 0.4, byScore).map((s) => s.id), [0, 1, 2, 10, 11]);
    const demoted = marked.map((s) => (s.similar ? { ...s, total: -s.id } : s));
    assert.deepEqual(choosePicks([...demoted].sort(byScore), 5, 0.4, byScore).map((s) => s.id), [10, 11, 12, 13, 14]);
  });
});

describe('A40 next picks', () => {
  test('two skips of fast songs bring calmer next picks, with the rule saved as the reason', async () => {
    const rollback = new Error('rollback');
    await assert.rejects(() => withTx(async (tx) => {
      const user = `a40_${run}`, artist = `a40_a_${run}`;
      await query(`INSERT INTO users (user_id, role_id, username, email, password_hash, experiment_group)
                   VALUES (@u, 'rol_2', 'A40 test', @e, 'x', 'B')`, { u: user, e: `${user}@example.com` }, tx);
      await query('INSERT INTO user_profile(user_id,habit_learning_enabled) VALUES(@u,true)',{u:user},tx);
      await query("INSERT INTO artists (artist_id, name) VALUES (@a, 'A40 artist')", { a: artist }, tx);
      const add = async (name, energy) => {
        const id = `a40_${name}_${run}`;
        await query('INSERT INTO songs (song_id, artist_id, title, duration_sec) VALUES (@s, @a, @s, 200)', { s: id, a: artist }, tx);
        await query(`INSERT INTO song_features (song_id, energy, happiness, tempo, danceability, acousticness)
                     VALUES (@s, @e, 0.72, 140, 0.5, 0.5)`, { s: id, e: energy }, tx);
        return id;
      };
      const fast = [];
      for (let i = 0; i < 12; i++) fast.push(await add(`fast${i}`, 0.9));
      for (let i = 0; i < 8; i++) await add(`calmer${i}`, 0.7);
      // the user feels energetic, so fast songs rank high to begin with
      await query("INSERT INTO mood_scores (score_id, user_id, detected_mood, mood_score, time_of_day) VALUES (@s, @u, 'energetic', 80, 'morning')",
        { s: `a40_ms_${run}`, u: user }, tx);

      const pick = async (sessionId, after) => {
        const { batchId, rule } = await generateNext(user, { sessionId, after, limit: 5 }, tx);
        const songs = await query(
          `SELECT sg.suggestion_id, s.song_id, f.energy FROM suggestions sg JOIN songs s ON s.song_id = sg.song_id
           JOIN song_features f ON f.song_id = s.song_id WHERE sg.batch_id = @b ORDER BY sg.rank_position`, { b: batchId }, tx);
        return { batchId, rule, songs, energy: songs.reduce((a, s) => a + s.energy, 0) / songs.length };
      };

      const before = await pick('calm-session', null);
      assert.equal(before.rule, null);

      const skip = (song) => ({ event_type: 'skip', song_id: song, session_id: 'skippy', value: 4 });
      await insertEvents(user, parseEvents([skip(fast[0]), skip(fast[1])]), tx);
      const next = await pick('skippy', fast[1]);

      assert.deepEqual(next.rule.skipped_song_ids, [fast[0], fast[1]]);
      assert.equal(next.songs.length, 5);
      assert.ok(next.songs.every((s) => s.energy < 0.75), `still fast: ${next.songs.map((s) => s.energy)}`);
      assert.ok(next.energy < before.energy, `not calmer: ${before.energy} -> ${next.energy}`);
      assert.ok(next.songs.every((s) => s.song_id !== fast[0] && s.song_id !== fast[1]));
      assert.ok(next.batchId.startsWith('nxt_'));
      const reasons = await query(
        `SELECT DISTINCT r.suggestion_id FROM suggestion_reasons r JOIN suggestions s ON s.suggestion_id = r.suggestion_id
         WHERE s.batch_id = @b AND r.reason_type = 'skip_rule'`, { b: next.batchId }, tx);
      assert.equal(reasons.length, 5, 'every pick records the rule');
      throw rollback;
    }), (e) => e === rollback);
  });

  test('GET /api/suggestions/next works over HTTP and leaves the main list alone', async () => {
    assert.equal((await request(app).get('/api/suggestions/next?session=a')).status, 401);
    const reg = await request(app).post('/api/auth/register').send({ username: 'A40 HTTP', email, password: 'a40-test-password' });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    await request(app).put('/api/me/habits').set('Authorization','Bearer '+reg.body.token).send({enabled:true}).expect(200);
    const get = (url) => request(app).get(url).set('Authorization', `Bearer ${reg.body.token}`);

    assert.equal((await get('/api/suggestions/next')).status, 400);
    assert.equal((await get(`/api/suggestions/next?session=${'x'.repeat(65)}`)).status, 400);
    assert.equal((await get('/api/suggestions/next?session=a&after=1&after=2')).status, 400);

    const made = await request(app).post('/api/suggestions/generate').set('Authorization', `Bearer ${reg.body.token}`);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const two = (await get('/api/suggestions')).body.suggestions.slice(0, 2).map((s) => s.song_id);
    const sent = await request(app).post('/api/events').set('Authorization', `Bearer ${reg.body.token}`)
      .send({ session_id: 'http', events: two.map((id) => ({ event_type: 'skip', song_id: id })) });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));

    const res = await get(`/api/suggestions/next?session=http&after=${encodeURIComponent(two[1])}&limit=3`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.rule.name, 'skip_streak');
    assert.equal(res.body.suggestions.length, 3);
    assert.ok(res.body.suggestions.every((s) => !two.includes(s.song_id) && s.reasons.some((r) => r.reason_type === 'skip_rule')));
    assert.equal((await get('/api/suggestions')).body.batch.batch_id, made.body.batch_id);
  });
});
