/* A41: exploration tuning: explore_rate, the exploration log and the admin metrics.
   Needs the database with db/init loaded (including 17_explore.sql). Uses temporary users and deletes them.
   Never run it against the hosted database. Location: moodtide-backend/server/test/explore.test.js */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, withTx, closePool } from '../src/db.js';
import * as engine from '../src/engine.js';
import {
  exploreCountFor, isRealPlay, maybeRaiseExploreRate, explorationStats,
  EXPLORE_START, EXPLORE_MIN, EXPLORE_MAX,
} from '../src/explore.js';
import { newId } from '../src/util.js';

const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const PASSWORD = 'a41-test-password';
const users = [];
let counter = 0;
let admin, statsUser;

async function newUser(tag) {
  const email = `a41.${tag}.${run}@example.com`;
  const reg = await request(app).post('/api/auth/register').send({ username: `A41 ${tag}`, email, password: PASSWORD });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  users.push(reg.body.user.user_id);
    await query('INSERT INTO user_profile(user_id,habit_learning_enabled) VALUES(@u,true) ON CONFLICT(user_id) DO UPDATE SET habit_learning_enabled=true',{u:reg.body.user.user_id});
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
const rateOf = async (id) => (await query('SELECT explore_rate FROM users WHERE user_id = @u', { u: id }))[0].explore_rate;
const songIds = async (n) => (await query('SELECT song_id FROM songs ORDER BY song_id LIMIT @n', { n })).map((r) => r.song_id);

/** n plays of one song written straight into the history (fast), `daysAgo` days back. They count as real plays. */
async function insertPlays(userId, songId, n, daysAgo = 0) {
  await query(
    `INSERT INTO listening_history (history_id, user_id, song_id, played_at, listened_sec, completed, source)
     SELECT 'his_a41_' || @tag || '_' || g, @u, @s, now() - make_interval(days => @d), 200, true, 'search'
     FROM generate_series(1, @n) g`,
    { tag: `${run}_${counter++}`, u: userId, s: songId, d: daysAgo, n });
}
const realPlay = (userId, songId, extra = {}) =>
  withTx((tx) => engine.recordPlay(tx, userId, { songId, listenedSec: 200, completed: true, ...extra }));
const age = (id, days) => query("UPDATE users SET created_at = now() - make_interval(days => @d) WHERE user_id = @u", { d: days, u: id });
const raise = (id) => withTx((tx) => maybeRaiseExploreRate(tx, id));

describe('A41 exploration tuning', () => {
  before(async () => { admin = await newAdmin('admin'); });
  after(async () => {
    await query('DELETE FROM users WHERE user_id = ANY(@ids)', { ids: users });
    await closePool();
  });

  test('a new user starts at 0.20', async () => {
    const u = await newUser('start');
    assert.equal(await rateOf(u.id), EXPLORE_START);
    assert.equal(EXPLORE_START, 0.2);
  });

  test('the rate decides how many songs of a batch are exploration', () => {
    assert.equal(exploreCountFor(0.2, 20), 4);
    assert.equal(exploreCountFor(0.1, 20), 2);
    assert.equal(exploreCountFor(0.3, 20), 6);
    assert.equal(exploreCountFor(0.15, 20), 3);
    assert.equal(exploreCountFor(0.25, 20), 5);
    assert.equal(exploreCountFor(0.2, 10), 2);
    assert.equal(exploreCountFor(5, 20), 20, 'never more than the batch');
    assert.equal(exploreCountFor(-1, 20), 0);
  });

  test('a skip is not a real play, a 30 second listen or a full play is', () => {
    assert.equal(isRealPlay({ completed: false, listenedSec: 3 }), false);
    assert.equal(isRealPlay({ completed: false, listenedSec: 29.4 }), false);
    assert.equal(isRealPlay({ completed: false, listenedSec: 30 }), true);
    assert.equal(isRealPlay({ completed: true, listenedSec: 5 }), true);
  });

  test('every 20 real plays the rate drops by 0.02, never below 0.10, and skips do not count', async () => {
    const u = await newUser('stepdown');
    const [song] = await songIds(1);
    await insertPlays(u.id, song, 19);
    assert.equal(await rateOf(u.id), 0.2, '19 plays: no change yet');
    await realPlay(u.id, song);                                   // the 20th
    assert.equal(await rateOf(u.id), 0.18);

    for (let i = 0; i < 3; i++) await withTx((tx) => engine.recordPlay(tx, u.id, { songId: song, listenedSec: 3, completed: false }));
    assert.equal(await rateOf(u.id), 0.18, 'skips never move the rate');
    assert.equal((await query('SELECT count(*) AS n FROM listening_history WHERE user_id = @u', { u: u.id }))[0].n, 23);

    await insertPlays(u.id, song, 19);                            // 20 + 19 real plays = 39
    await realPlay(u.id, song);                                   // the 40th
    assert.equal(await rateOf(u.id), 0.16);

    await query('UPDATE users SET explore_rate = 0.11 WHERE user_id = @u', { u: u.id });
    await insertPlays(u.id, song, 19);                            // 59
    await realPlay(u.id, song);                                   // the 60th: 0.11 - 0.02 would be 0.09
    assert.equal(await rateOf(u.id), EXPLORE_MIN);
    await insertPlays(u.id, song, 19);
    await realPlay(u.id, song);                                   // the 80th
    assert.equal(await rateOf(u.id), EXPLORE_MIN, 'stays at the floor');
  });

  test('a week of low variety raises the rate by 0.05, once a week, up to 0.30', async () => {
    const u = await newUser('boost');
    const [song] = await songIds(1);
    await age(u.id, 10);
    await insertPlays(u.id, song, 12, 1);                         // 12 real plays, one genre, yesterday
    assert.equal(await raise(u.id), 0.25);
    assert.equal(await rateOf(u.id), 0.25);
    assert.equal(await raise(u.id), null, 'not again within the same week');
    assert.equal(await rateOf(u.id), 0.25);

    await query("UPDATE users SET explore_boosted_at = now() - interval '8 days' WHERE user_id = @u", { u: u.id });
    assert.equal(await raise(u.id), EXPLORE_MAX);
    await query("UPDATE users SET explore_boosted_at = now() - interval '8 days' WHERE user_id = @u", { u: u.id });
    assert.equal(await raise(u.id), null, 'never above 0.30');
    assert.equal(await rateOf(u.id), EXPLORE_MAX);
  });

  test('no raise for a young account, too few plays, plays older than a week, or a varied week', async (t) => {
    const [song] = await songIds(1);

    const young = await newUser('young');                         // registered just now
    await insertPlays(young.id, song, 12, 1);
    assert.equal(await raise(young.id), null, 'the account is less than a week old');

    const few = await newUser('few');
    await age(few.id, 10);
    await insertPlays(few.id, song, 9, 1);
    assert.equal(await raise(few.id), null, '9 plays is not enough to judge');

    const old = await newUser('old');
    await age(old.id, 30);
    await insertPlays(old.id, song, 12, 10);
    assert.equal(await raise(old.id), null, 'the plays are older than a week');

    for (const id of [young.id, few.id, old.id]) assert.equal(await rateOf(id), 0.2);

    // three different genres in the week: not low variety
    const perGenre = await query(
      `SELECT DISTINCT ON (g1.genre_id) g1.song_id, g1.genre_id
       FROM (SELECT DISTINCT ON (song_id) song_id, genre_id FROM song_genres ORDER BY song_id, genre_id) g1
       ORDER BY g1.genre_id, g1.song_id LIMIT 3`);
    if (perGenre.length < 3) return t.skip('the catalog has fewer than 3 genres');
    const varied = await newUser('varied');
    await age(varied.id, 10);
    for (const g of perGenre) await insertPlays(varied.id, g.song_id, 4, 1);   // 12 plays, 3 genres
    assert.equal(await raise(varied.id), null);
    assert.equal(await rateOf(varied.id), 0.2);
  });

  test('a batch is built with the user\'s rate and remembers it', async () => {
    const u = await newUser('batch');
    const b1 = await withTx((tx) => engine.generateSuggestions(u.id, tx));
    assert.equal((await query('SELECT explore_rate_used FROM suggestion_batches WHERE batch_id = @b', { b: b1 }))[0].explore_rate_used, 0.2);
    await query('UPDATE users SET explore_rate = 0.10 WHERE user_id = @u', { u: u.id });
    const b2 = await withTx((tx) => engine.generateSuggestions(u.id, tx));
    assert.equal((await query('SELECT explore_rate_used FROM suggestion_batches WHERE batch_id = @b', { b: b2 }))[0].explore_rate_used, 0.1);
    assert.ok((await query('SELECT count(*) AS n FROM suggestions WHERE batch_id = @b', { b: b2 }))[0].n > 0);
  });

  test('exploration_log shows what was played and liked, and the stats count it', async () => {
    statsUser = await newUser('stats');
    const [s1, s2, s3, s4] = await songIds(4);
    const batch = newId('bat');
    await query("INSERT INTO suggestion_batches (batch_id, user_id, experiment_id, variant, created_at, explore_rate_used) VALUES (@b, @u, 'exp_1', 'B', now(), 0.20)",
      { b: batch, u: statsUser.id });
    const ids = { s1: newId('sug'), s2: newId('sug'), s3: newId('sug'), s4: newId('sug') };
    const rows = [[ids.s1, s1, 1, true], [ids.s2, s2, 2, true], [ids.s3, s3, 3, true], [ids.s4, s4, 4, false]];
    for (const [id, song, pos, ex] of rows) {
      await query("INSERT INTO suggestions (suggestion_id, batch_id, song_id, rank_position, is_exploration, outcome) VALUES (@i, @b, @s, @p, @x, 'pending')",
        { i: id, b: batch, s: song, p: pos, x: ex });
    }
    await realPlay(statsUser.id, s1, { source: 'suggestion', suggestionId: ids.s1 });                       // played
    await withTx((tx) => engine.recordRating(tx, statsUser.id, s2, 5, ids.s2));                              // liked, not played
    await withTx((tx) => engine.recordPlay(tx, statsUser.id, { songId: s3, listenedSec: 3, completed: false, source: 'suggestion', suggestionId: ids.s3 })); // skipped

    const log = await query('SELECT suggestion_id, played, liked, explore_rate_used FROM exploration_log WHERE user_id = @u ORDER BY suggestion_id', { u: statsUser.id });
    assert.equal(log.length, 3, 'the normal suggestion is not in the log');
    const by = Object.fromEntries(log.map((r) => [r.suggestion_id, r]));
    assert.deepEqual([by[ids.s1].played, by[ids.s1].liked], [true, false]);
    assert.deepEqual([by[ids.s2].played, by[ids.s2].liked], [false, true]);
    assert.deepEqual([by[ids.s3].played, by[ids.s3].liked], [false, false], 'a skip is not acceptance');
    assert.equal(by[ids.s1].explore_rate_used, 0.2);

    assert.deepEqual(await explorationStats(statsUser.id), {
      exploration_shown: 3, exploration_played: 1, exploration_liked: 1, exploration_acceptance_rate: 0.6667,
    });
    const nobody = await newUser('nobody');
    assert.equal((await explorationStats(nobody.id)).exploration_acceptance_rate, null, 'null while nothing was shown');
  });

  test('the admin metrics show the exploration acceptance rate, and the user list shows each rate', async () => {
    assert.ok(statsUser, 'needs the previous test');
    const m = await request(app).get('/api/admin/metrics').set(as(admin));
    assert.equal(m.status, 200, JSON.stringify(m.body));
    for (const k of ['exploration_shown', 'exploration_played', 'exploration_liked', 'exploration_acceptance_rate']) assert.ok(k in m.body, k);
    // other test files run at the same time, so these are lower bounds
    assert.ok(m.body.exploration_shown >= 3);
    assert.ok(m.body.exploration_played >= 1);
    assert.ok(m.body.exploration_liked >= 1);
    assert.ok(typeof m.body.exploration_acceptance_rate === 'number' && m.body.exploration_acceptance_rate > 0 && m.body.exploration_acceptance_rate <= 1);

    const list = await request(app).get(`/api/admin/users?q=${encodeURIComponent(statsUser.email)}`).set(as(admin));
    assert.equal(list.body.users[0].explore_rate, 0.2);
  });
});
