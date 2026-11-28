/* A39: the beta views (testers, active days, retention, weekly numbers) and the weekly report text.
   Needs the database with db/init loaded (including 16_beta.sql). Builds one made-up group of testers in March 2020
   (no real user signed up then) and deletes it. Location: moodtide-backend/server/test/beta-report.test.js */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { query, closePool } from '../src/db.js';
import { collect, render } from '../scripts/lib/beta-report.js';

const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const ids = [];
let songId;

async function addUser(tag, { tz = 'Asia/Karachi', created, role = 'user', domain = 'a39test.invalid' }) {
  const id = `a39r_${run}_${tag}`;
  await query(`INSERT INTO users (user_id, role_id, username, email, password_hash, tz, created_at)
    VALUES (@id, (SELECT role_id FROM roles WHERE role_name = @role), @n, @e, 'x', @tz, @created)`,
  { id, role, n: tag, e: `${id}@${domain}`, tz, created });
  ids.push(id);
  return id;
}
const play = (user, at, completed = false) => query(
  `INSERT INTO listening_history (history_id, user_id, song_id, played_at, completed, source) VALUES (@h, @u, @s, @at, @c, 'search')`,
  { h: `h_${run}_${ids.length}_${Math.random().toString(36).slice(2, 8)}`, u: user, s: songId, at, c: completed });
const event = (user, type, at) => query(
  'INSERT INTO events (user_id, event_type, song_id, created_at) VALUES (@u, @t, @s, @at)', { u: user, t: type, s: songId, at });

describe('A39 beta views and weekly report', () => {
  before(async () => {
    [{ song_id: songId }] = await query('SELECT song_id FROM songs LIMIT 1');
    const signup = '2020-03-02T10:00:00+05:00';
    const u1 = await addUser('u1', { created: signup });
    const u2 = await addUser('u2', { created: signup });
    const u3 = await addUser('u3', { created: signup });
    const u4 = await addUser('u4', { created: signup });
    // Los Angeles: signed up on the evening of 2 March local time, which is already 3 March in UTC
    const u5 = await addUser('u5', { tz: 'America/Los_Angeles', created: '2020-03-03T04:00:00Z' });
    const u6 = await addUser('u6', { created: signup, domain: 'example.com' });   // left out: test address
    const u7 = await addUser('u7', { created: signup, role: 'admin' });            // left out: admin

    await play(u1, '2020-03-03T12:00:00+05:00', true); await play(u1, '2020-03-03T13:00:00+05:00'); await play(u1, '2020-03-03T14:00:00+05:00');
    await play(u2, '2020-03-03T15:00:00+05:00', true);
    await play(u1, '2020-03-09T15:00:00+05:00', true);      // day 7 for u1, and the next week
    await play(u3, '2020-03-04T15:00:00+05:00', true);      // day 2: does not count as day 1
    await play(u5, '2020-03-03T16:00:00Z', true);           // 8 am on 3 March in Los Angeles: the day after signup there
    await play(u6, '2020-03-03T12:00:00+05:00', true); await play(u7, '2020-03-03T12:00:00+05:00', true);
    for (let i = 0; i < 3; i++) await event(u1, 'play_start', `2020-03-03T1${2 + i}:00:00+05:00`);
    await event(u1, 'skip', '2020-03-03T13:01:00+05:00');
    await event(u4, 'impression', '2020-03-03T12:00:00+05:00');   // a list was shown: not activity
  });
  after(async () => {
    await query('DELETE FROM users WHERE user_id = ANY(@ids)', { ids });   // plays and events go with them
    await closePool();
  });

  test('beta_users leaves out admins and @example.com accounts', async () => {
    const rows = await query('SELECT user_id FROM beta_users WHERE user_id = ANY(@ids) ORDER BY user_id', { ids });
    assert.deepEqual(rows.map((r) => r.user_id.split('_').pop()), ['u1', 'u2', 'u3', 'u4', 'u5']);
  });

  test('beta_user_days: local days, and an impression is not activity', async () => {
    const rows = await query(`SELECT user_id, day::text AS day, plays, completed_plays, play_starts, skips
      FROM beta_user_days WHERE user_id = ANY(@ids) ORDER BY user_id, day`, { ids });
    const short = rows.map((r) => [r.user_id.split('_').pop(), r.day, r.plays, r.completed_plays, r.play_starts, r.skips]);
    assert.deepEqual(short, [
      ['u1', '2020-03-03', 3, 1, 3, 1], ['u1', '2020-03-09', 1, 1, 0, 0],
      ['u2', '2020-03-03', 1, 1, 0, 0], ['u3', '2020-03-04', 1, 1, 0, 0],
      ['u5', '2020-03-03', 1, 1, 0, 0],
    ]);
  });

  test('beta_retention: day 1 and day 7 for the 2 March signups', async () => {
    const [c] = await query("SELECT * FROM beta_retention WHERE signup_day = '2020-03-02'");
    assert.equal(c.signups, 5);
    assert.equal(c.d1_measurable, 5);
    assert.equal(c.d1_returned, 3, 'u1, u2 and u5 came back the next day');
    assert.equal(c.d7_measurable, 5);
    assert.equal(c.d7_returned, 1, 'only u1 was active exactly 7 days later');
  });

  test('a signup from today is not yet measurable', async () => {
    const id = await addUser('today', { created: new Date() });
    const [{ today }] = await query("SELECT (now() AT TIME ZONE 'Asia/Karachi')::date::text AS today");
    const [row] = await query('SELECT d1_measurable, d7_measurable FROM beta_retention WHERE signup_day = @d', { d: today });
    assert.equal(row.d1_measurable, 0);
    assert.equal(row.d7_measurable, 0);
    assert.ok(id);
  });

  test('beta_dau and beta_weekly', async () => {
    const [d3] = await query("SELECT active_users, plays FROM beta_dau WHERE day = '2020-03-03'");
    assert.deepEqual([d3.active_users, d3.plays], [3, 5]);
    const weeks = await query("SELECT week_start::text AS w, new_users, active_users, plays, completed_plays, play_starts, skips FROM beta_weekly WHERE week_start IN ('2020-03-02', '2020-03-09') ORDER BY 1");
    assert.deepEqual(weeks.map((w) => [w.w, w.new_users, w.active_users, w.plays, w.completed_plays, w.play_starts, w.skips]), [
      ['2020-03-02', 5, 4, 6, 4, 3, 1],
      ['2020-03-09', 0, 1, 1, 1, 0, 0],
    ]);
  });

  test('collect() runs on the real database and render() prints every section', async () => {
    const data = await collect({ weeks: 4, days: 14 });
    assert.equal(data.ready, true);
    const text = render(data);
    for (const heading of ['Testers', 'Per week (last 4)', 'Active testers per day (last 14 days)', 'Retention by signup day', 'Feedback and bugs']) {
      assert.ok(text.includes(heading), heading);
    }
  });

  test('render() formats rates, hides what cannot be measured yet, and explains an empty beta', () => {
    const base = {
      ready: true, weeks: 4, days: 14, testers: { testers: 5, via_invite: 4 }, invites: { codes: 6, places: 8, used: 4, usable: 3 },
      daily: [{ day: '2026-12-01', active_users: 3, plays: 9 }], totals: { plays: 9, play_starts: 6 },
      pooled: { signups: 5, d1_measurable: 4, d1_returned: 2, d7_measurable: 0, d7_returned: 0 },
      feedback: { n: 2, avg_rating: 4.5 }, bugsOpen: [{ severity: 'high', n: 1 }, { severity: 'low', n: 2 }], bugsFixed: 3,
      weekly: [{ week_start: '2026-11-30', new_users: 5, active_users: 3, plays: 9, completed_plays: 6, play_starts: 6, skips: 2 }],
      cohorts: [{ signup_day: '2026-11-30', signups: 5, d1_measurable: 4, d1_returned: 2, d7_measurable: 0, d7_returned: 0 }],
    };
    const text = render(base);
    assert.match(text, /3\.0\s+67%\s+33%/, 'plays per user 3.0, completed 67%, skip rate 33%');
    assert.match(text, /2\/4\s+50%\s+-\s+-/, 'day 1 is 2 of 4; day 7 is not measurable yet');
    assert.match(text, /3 open \(blocker 0, high 1, medium 0, low 2\), 3 fixed/);
    assert.match(text, /average rating 4\.5 of 5/);

    const noEvents = render({ ...base, totals: { plays: 9, play_starts: 0 }, weekly: [{ ...base.weekly[0], play_starts: 0, skips: 0 }] });
    assert.match(noEvents, /no play_start events arrived/);

    const empty = render({ ...base, testers: { testers: 0, via_invite: 0 }, weekly: [], daily: [], cohorts: [], totals: { plays: 0, play_starts: 0 },
      pooled: { signups: 0, d1_measurable: 0, d1_returned: 0, d7_measurable: 0, d7_returned: 0 }, feedback: { n: 0, avg_rating: null }, bugsOpen: [], bugsFixed: 0 });
    assert.match(empty, /No testers have signed up yet/);
    const quiet = render({ ...base, testers: { testers: 2, via_invite: 2 }, weekly: [], daily: [], cohorts: [], totals: { plays: 0, play_starts: 0 } });
    assert.match(quiet, /No tester activity yet/);
    assert.match(render({ ready: false }), /16_beta\.sql/);
  });
});
