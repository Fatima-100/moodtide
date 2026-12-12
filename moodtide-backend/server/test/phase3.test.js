// Phase 3 end-to-end verification tests (Tasks A101 - A109, A114)
import 'dotenv/config';
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { getActiveDislikePenalties, computeSongDislikePenalty } from '../src/phase3-dislikes.js';
import { GENTLE_WELLBEING_CARDS, assertNonDiagnosticCopy } from '../src/phase3-wellbeing-signal.js';
import { purgeExpiredSearchText } from '../src/phase3-habits.js';

const createdUserIds = [];

async function registerUser(prefix, makeAdmin = false) {
  const uniq = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username: uniq, email: `${uniq}@example.com`, password: 'Password123!' });
  assert.equal(res.status, 201, `register failed: ${JSON.stringify(res.body)}`);
  const userId = res.body.user.user_id;
  createdUserIds.push(userId);
  if (makeAdmin) {
    await query(`UPDATE users SET role_id = 'rol_1' WHERE user_id = @u`, { u: userId });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: `${uniq}@example.com`, password: 'Password123!' });
    assert.equal(login.status, 200);
    return { token: login.body.token, userId };
  }
  return { token: res.body.token, userId };
}

describe('Phase 3 Backend Tasks (A101 - A109, A114)', () => {
  after(async () => {
    for (const id of createdUserIds) {
      await query('DELETE FROM users WHERE user_id = @u', { u: id }).catch(() => {});
    }
    await closePool();
  });

  it('A101: over 95% of active songs have a language populated', async () => {
    const [row] = await query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE language IS NOT NULL AND language <> '')::int AS with_lang
       FROM songs WHERE is_active = true`
    );
    assert.ok(row.total > 0, 'expected active songs in catalog');
    const ratio = row.with_lang / row.total;
    assert.ok(ratio >= 0.95, `expected >= 95% language coverage, got ${(ratio * 100).toFixed(1)}%`);
  });

  it('A103: behaviour events write ZERO rows when opted out, and store hour_of_day when opted in', async () => {
    const { token, userId } = await registerUser('p3_a103');
    const [song] = await query(`SELECT song_id FROM songs WHERE is_active = true LIMIT 1`);

    // Default habit_learning_enabled = false -> behaviour events must write 0 rows
    const r1 = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send([
        { event_type: 'dwell', song_id: song.song_id, value: 12 },
        { event_type: 'tap', song_id: song.song_id },
        { event_type: 'scroll_past', song_id: song.song_id },
        { event_type: 'search', context: { query: 'qawwali' } },
        { event_type: 'view', context: { screen: 'browse' } },
      ]);
    assert.equal(r1.status, 201);
    assert.equal(r1.body.accepted, 0);

    const rowsOptedOut = await query(
      `SELECT * FROM events WHERE user_id = @u AND event_type IN ('dwell','tap','scroll_past','search','view')`,
      { u: userId }
    );
    assert.equal(rowsOptedOut.length, 0);

    // Enable habit learning -> behaviour events are stored with hour_of_day
    const optIn = await request(app)
      .put('/api/me/habits')
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled: true });
    assert.equal(optIn.status, 200);
    assert.equal(optIn.body.habit_learning_enabled, true);

    const r2 = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send([
        { event_type: 'dwell', song_id: song.song_id, value: 9, hour_of_day: 22 },
        { event_type: 'search', context: { query: 'ghazal' }, hour_of_day: 22 },
      ]);
    assert.equal(r2.status, 201);
    assert.equal(r2.body.accepted, 2);

    const rowsOptedIn = await query(
      `SELECT event_type, hour_of_day FROM events WHERE user_id = @u AND event_type IN ('dwell','search')`,
      { u: userId }
    );
    assert.equal(rowsOptedIn.length, 2);
    assert.equal(Number(rowsOptedIn[0].hour_of_day), 22);
  });

  it('A104: GET /api/feed returns 10 pages with ZERO duplicate song_ids in a session', async () => {
    const { token } = await registerUser('p3_a104');
    const seen = new Set();
    let cursor = null;
    let totalFetched = 0;

    for (let page = 1; page <= 10; page++) {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}&limit=20` : '?limit=20';
      const res = await request(app)
        .get(`/api/feed${qs}`)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(res.status, 200, `page ${page} failed: ${JSON.stringify(res.body)}`);
      assert.ok(Array.isArray(res.body.items));
      assert.equal(res.body.items.length, 20, `expected 20 songs on page ${page}`);

      for (const item of res.body.items) {
        assert.ok(!seen.has(item.song_id), `duplicate song_id ${item.song_id} on page ${page}`);
        seen.add(item.song_id);
        totalFetched++;
      }
      cursor = res.body.next_cursor;
      assert.ok(cursor, `expected next_cursor after page ${page}`);
    }
    assert.equal(totalFetched, 200);
    assert.equal(seen.size, 200);
  });

  it('A105: quick skip at 4s lowers artist for 7 days, decays linearly, recovers after 7d, capped at 0.6', async () => {
    const { token, userId } = await registerUser('p3_a105');
    await query('INSERT INTO user_profile(user_id,habit_learning_enabled) VALUES(@u,true) ON CONFLICT(user_id) DO UPDATE SET habit_learning_enabled=true',{u:userId});
    const [song] = await query(
      `SELECT s.song_id, s.artist_id,
              (SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1) AS genre_id
       FROM songs s WHERE s.is_active = true AND s.content_type = 'music' LIMIT 1`
    );

    const playRes = await request(app)
      .post('/api/plays')
      .set('Authorization', `Bearer ${token}`)
      .send({ songId: song.song_id, listenedSec: 4, completed: false, source: 'suggestion' });
    assert.equal(playRes.status, 201);

    const now = Date.now();
    const penDay0 = await getActiveDislikePenalties(userId, null, now);
    const totalDay0 = computeSongDislikePenalty(penDay0, { artistId: song.artist_id, genreId: song.genre_id, songId: song.song_id }, 0.6);
    // artist (0.5) + genre (0.2) = 0.7 -> capped at 0.6!
    assert.ok(totalDay0 <= 0.6 && totalDay0 >= 0.45, `expected capped penalty ~0.6, got ${totalDay0}`);

    // Halfway through 7 days (day 3.5): decayed to ~half
    const penMid = await getActiveDislikePenalties(userId, null, now + 3.5 * 24 * 3600 * 1000);
    const artistMid = penMid.artist.get(song.artist_id) || 0;
    assert.ok(artistMid > 0.2 && artistMid < 0.3, `expected ~0.25 at day 3.5, got ${artistMid}`);

    // After 7 days + 1 minute: fully recovered to 0
    const penAfter = await getActiveDislikePenalties(userId, null, now + 7 * 24 * 3600 * 1000 + 60000);
    assert.equal(penAfter.artist.get(song.artist_id) || 0, 0);
  });

  it('A102 & A106: Punjabi-heavy user sees <10% English in 100 songs, and show_everything toggle persists', async () => {
    const { token, userId } = await registerUser('p3_a106');
    await query('INSERT INTO user_profile(user_id,habit_learning_enabled) VALUES(@u,true) ON CONFLICT(user_id) DO UPDATE SET habit_learning_enabled=true',{u:userId});
    const punjabiSongs = await query(
      `SELECT song_id FROM songs WHERE is_active = true AND language = 'punjabi' LIMIT 8`
    );
    assert.ok(punjabiSongs.length >= 5, 'need punjabi songs in catalog');

    for (const s of punjabiSongs.slice(0, 6)) {
      const r = await request(app)
        .post('/api/plays')
        .set('Authorization', `Bearer ${token}`)
        .send({ songId: s.song_id, listenedSec: 120, completed: true, source: 'search' });
      assert.equal(r.status, 201);
    }

    // Verify language profile updated with high local_share
    const lp = await request(app)
      .get('/api/me/language-profile')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(lp.status, 200);
    assert.ok(lp.body.local_share >= 0.7, `expected local_share >= 0.7, got ${lp.body.local_share}`);
    assert.equal(lp.body.show_everything, false);

    // Fetch 100 feed songs (5 pages x 20) and check international English share < 10%
    let cursor = null;
    let total = 0;
    let intlEnglish = 0;
    for (let p = 0; p < 5; p++) {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}&limit=20` : '?limit=20';
      const r = await request(app).get(`/api/feed${qs}`).set('Authorization', `Bearer ${token}`);
      assert.equal(r.status, 200);
      for (const it of r.body.items) {
        total++;
        if (it.language === 'english' && it.region === 'international') intlEnglish++;
      }
      cursor = r.body.next_cursor;
    }
    assert.equal(total, 100);
    assert.ok(intlEnglish < 10, `expected <10% international English for Punjabi-heavy user, got ${intlEnglish}/100`);

    // Toggle show_everything ON and verify persisted
    const toggle = await request(app)
      .put('/api/me/language-profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ show_everything: true });
    assert.equal(toggle.status, 200);
    assert.equal(toggle.body.show_everything, true);
  });

  it('A107: changing mood invalidates shelves cache and updates shelves + Up Next immediately', async () => {
    const { token } = await registerUser('p3_a107');

    // Warm shelves cache
    const s1 = await request(app).get('/api/browse/shelves').set('Authorization', `Bearer ${token}`);
    assert.equal(s1.status, 200);
    const s2 = await request(app).get('/api/browse/shelves').set('Authorization', `Bearer ${token}`);
    assert.equal(s2.headers['x-shelf-cache'], 'HIT');

    // Change mood -> shelf cache must be invalidated immediately
    const chk = await request(app)
      .post('/api/checkins')
      .set('Authorization', `Bearer ${token}`)
      .send({ mood: 'energetic', energy: 5 });
    assert.equal(chk.status, 201);

    const s3 = await request(app).get('/api/browse/shelves').set('Authorization', `Bearer ${token}`);
    assert.equal(s3.status, 200);
    assert.equal(s3.headers['x-shelf-cache'], 'MISS');
    assert.ok(Array.isArray(s3.body.shelves) && s3.body.shelves.length > 0);

    const upNext = await request(app)
      .post('/api/next')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    assert.equal(upNext.status, 200);
    assert.ok(upNext.body.next_song?.song_id, 'Up next should return a fresh song for the new mood');
  });

  it('A108: GET/DELETE /api/me/habits returns plain-language findings and resets all habit rows', async () => {
    const { token, userId } = await registerUser('p3_a108');
    const [song] = await query(`SELECT song_id FROM songs WHERE is_active = true LIMIT 1`);

    await request(app).put('/api/me/habits').set('Authorization', `Bearer ${token}`).send({ enabled: true });
    await request(app).post('/api/events').set('Authorization', `Bearer ${token}`).send([
      { event_type: 'dwell', song_id: song.song_id, value: 15, hour_of_day: 21 },
    ]);

    const getRes = await request(app).get('/api/me/habits').set('Authorization', `Bearer ${token}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.habit_learning_enabled, true);
    assert.ok(Array.isArray(getRes.body.findings) && getRes.body.findings.length > 0);
    // Must not call it "AI" on screen
    for (const line of getRes.body.findings) {
      assert.ok(!/\bAI\b/.test(line), `unexpected "AI" wording in: ${line}`);
    }

    const delRes = await request(app).delete('/api/me/habits').set('Authorization', `Bearer ${token}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.ok, true);

    const remaining = await query(
      `SELECT COUNT(*)::int AS cnt FROM events WHERE user_id = @u AND event_type IN ('dwell','tap','scroll_past','search','view')`,
      { u: userId }
    );
    assert.equal(remaining[0].cnt, 0);

    // 90-day search cleanup helper runs cleanly
    const purged = await purgeExpiredSearchText();
    assert.ok(typeof purged === 'number');
  });

  it('A109: gentle wellbeing signal triggers cleanly and wording test blocks diagnostic language', async () => {
    // 1) All built-in cards must pass non-diagnostic wording check
    for (const card of Object.values(GENTLE_WELLBEING_CARDS)) {
      assert.equal(assertNonDiagnosticCopy(`${card.title} ${card.message}`), true);
    }
    // 2) Diagnostic words MUST throw
    assert.throws(() => assertNonDiagnosticCopy('It looks like you are depressed'), /Forbidden diagnostic wording/i);
    assert.throws(() => assertNonDiagnosticCopy('Possible anxiety disorder detected'), /Forbidden diagnostic wording/i);
    assert.throws(() => assertNonDiagnosticCopy('This is a diagnosis'), /Forbidden diagnostic wording/i);
    assert.throws(() => assertNonDiagnosticCopy('You have clinical burnout'), /Forbidden diagnostic wording/i);

    // 3) Endpoint returns non-triggered for fresh user, triggered after 3 sad/stressed check-ins
    const { token } = await registerUser('p3_a109');
    const r0 = await request(app).get('/api/wellbeing/signal').set('Authorization', `Bearer ${token}`);
    assert.equal(r0.status, 200);
    assert.equal(r0.body.triggered, false);

    for (let i = 0; i < 3; i++) {
      await request(app).post('/api/checkins').set('Authorization', `Bearer ${token}`).send({ mood: 'sad', energy: 2 });
    }
    const r1 = await request(app).get('/api/wellbeing/signal').set('Authorization', `Bearer ${token}`);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.triggered, true);
    assert.ok(r1.body.card?.card_id);
    assert.equal(assertNonDiagnosticCopy(`${r1.body.card.title} ${r1.body.card.message}`), true);
  });

  it('A114: /api/debug/score-breakdown returns 403 for normal user and 200 for admin', async () => {
    const normal = await registerUser('p3_a114_user', false);
    const admin = await registerUser('p3_a114_admin', true);

    const rNormal = await request(app)
      .get('/api/debug/score-breakdown')
      .set('Authorization', `Bearer ${normal.token}`);
    assert.equal(rNormal.status, 403);

    const rAdmin = await request(app)
      .get('/api/debug/score-breakdown')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(rAdmin.status, 200);
    assert.ok(Array.isArray(rAdmin.body.scoring_weights));
  });
});
