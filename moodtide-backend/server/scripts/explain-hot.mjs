#!/usr/bin/env node
// =====================================================================
// MoodTide A43: how long do the busy queries take INSIDE the database?
//
// Put this file in:  moodtide-backend/server/scripts/explain-hot.mjs
// Run it from:       moodtide-backend/server   (DATABASE_URL set for the database you want to measure)
//
//   node scripts/explain-hot.mjs                  measure every busy query, 5 runs each
//   node scripts/explain-hot.mjs --user usr_xxx   use this user's data (default: the user with the most plays)
//   node scripts/explain-hot.mjs --slow 50        print the full plan of every query over 50 ms (default 100)
//
// It only READS: EXPLAIN ANALYZE runs each SELECT for real but changes nothing. "db ms" is the time the database
// itself needed (from EXPLAIN ANALYZE), "wall ms" is what this computer waited, so the gap is the network.
// The queries are copies of the ones in routes.js (song list, suggestions) and engine.js (check-in).
// =====================================================================
import 'dotenv/config';
import { runScript, query } from './lib/db.js';
import { getFlags } from './lib/flags.js';
import { table } from './lib/report.js';

const f = getFlags();
const SLOW_MS = f.int('slow', 100, 1, 60000);
const RUNS = 5;

const GENRE_APPLY = `LEFT JOIN LATERAL (SELECT g.genre_id, g.name AS genre
  FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1) gx ON true`;
const SONG_COLS = `s.song_id, s.region, s.content_type, s.title, s.duration_sec, s.release_year, s.audio_url, s.popularity,
  s.external_id, s.external_url, s.source, s.license, s.attribution_text, s.source_url, s.length_class,
  ar.artist_id, ar.name AS artist, al.title AS album, al.cover_url, gx.genre_id, gx.genre,
  f.energy, f.happiness, f.tempo, f.danceability, f.acousticness`;
const SONG_FROM = `FROM Songs s JOIN Artists ar ON ar.artist_id = s.artist_id
  LEFT JOIN Albums al ON al.album_id = s.album_id LEFT JOIN Song_Features f ON f.song_id = s.song_id ${GENRE_APPLY}`;
const SONG_GENRE_APPLY = `LEFT JOIN LATERAL (
  SELECT g.genre_id, g.name AS genre_name
  FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
  WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1) gx ON true`;

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const ms1 = (n) => (Math.round(n * 10) / 10).toString();

async function pickUser() {
  if (f.opt('user', '')) return f.opt('user', '');
  const [busy] = await query('SELECT user_id FROM Listening_History GROUP BY user_id ORDER BY count(*) DESC LIMIT 1');
  if (busy) return busy.user_id;
  const [any] = await query('SELECT user_id FROM Users ORDER BY created_at LIMIT 1');
  if (!any) throw new Error('The database has no users, so there is nothing to measure with.');
  return any.user_id;
}

async function main() {
  const u = await pickUser();
  const [b] = await query('SELECT batch_id FROM Suggestion_Batches WHERE user_id = @u ORDER BY created_at DESC LIMIT 1', { u });
  const [anyBatch] = b ? [b] : await query('SELECT batch_id FROM Suggestion_Batches ORDER BY created_at DESC LIMIT 1');
  const batch = anyBatch?.batch_id ?? null;
  const mood = 'sad';
  console.log(`Measuring as user ${u}${batch ? `, batch ${batch}` : ', no suggestion batch exists yet (those queries are skipped)'}.\n`);

  const list = [
    { group: 'song list', name: 'GET /api/songs?limit=20',
      params: { q: '', g: null, a: null, y: null, t: 'music', r: null, off: 0, lim: 20 },
      sql: `SELECT ${SONG_COLS} ${SONG_FROM}
     WHERE s.is_active = true AND s.content_type = @t
       AND (@q::text = '' OR s.title ILIKE '%' || @q || '%' OR ar.name ILIKE '%' || @q || '%'
            OR al.title ILIKE '%' || @q || '%' OR gx.genre ILIKE '%' || @q || '%')
       AND (@g::text IS NULL OR gx.genre_id = @g) AND (@a::text IS NULL OR ar.artist_id = @a)
       AND (@y::int IS NULL OR s.release_year = @y)
       AND (@r::text IS NULL OR s.region = @r OR (@r = 'asian' AND s.region IN ('indian', 'korean', 'japanese')))
     ORDER BY s.popularity DESC, s.title LIMIT @lim OFFSET @off` },
    { group: 'suggestions', name: 'latest batch id', params: { u },
      sql: 'SELECT batch_id FROM Suggestion_Batches WHERE user_id = @u ORDER BY created_at DESC LIMIT 1' },
    ...(batch ? [
      { group: 'suggestions', name: 'loadBatch: header', params: { b: batch },
        sql: `SELECT b.batch_id, b.variant, b.created_at, m.detected_mood AS target_mood
     FROM Suggestion_Batches b LEFT JOIN Mood_Scores m ON m.score_id = b.score_id WHERE b.batch_id = @b` },
      { group: 'suggestions', name: 'loadBatch: songs', params: { b: batch },
        sql: `SELECT sg.suggestion_id, sg.rank_position, sg.total_score, sg.taste_score, sg.mood_match_score, sg.similar_users_score,
            sg.freshness_score, sg.recent_penalty, sg.is_exploration, sg.outcome, ${SONG_COLS}
     FROM Suggestions sg JOIN Songs s ON s.song_id = sg.song_id
     JOIN Artists ar ON ar.artist_id = s.artist_id LEFT JOIN Albums al ON al.album_id = s.album_id
     LEFT JOIN Song_Features f ON f.song_id = s.song_id ${GENRE_APPLY}
     WHERE sg.batch_id = @b ORDER BY sg.rank_position` },
      { group: 'suggestions', name: 'loadBatch: reasons', params: { b: batch },
        sql: `SELECT r.suggestion_id, r.reason_type, r.reason_text, r.contribution FROM Suggestion_Reasons r
     JOIN Suggestions sg ON sg.suggestion_id = r.suggestion_id WHERE sg.batch_id = @b` },
    ] : []),
    { group: 'check-in', name: 'detectMood: last 10 plays', params: { u },
      sql: `SELECT h.song_id, h.completed, h.listened_sec, f.energy, f.tempo
     FROM Listening_History h LEFT JOIN Song_Features f ON f.song_id = h.song_id
     WHERE h.user_id = @u ORDER BY h.played_at DESC LIMIT 10` },
    { group: 'check-in', name: 'recentMood', params: { u },
      sql: `SELECT mood_label, energy_level, source FROM (
       SELECT mood_label, energy_level, checked_at AS told_at, 'checkin' AS source FROM Mood_Checkins
       WHERE user_id = @u AND checked_at >= now() - interval '6 hours'
       UNION ALL
       SELECT corrected_mood, NULL::int, created_at, 'correction' FROM Mood_Corrections
       WHERE user_id = @u AND created_at >= now() - interval '6 hours'
     ) told ORDER BY told_at DESC LIMIT 1` },
    { group: 'check-in', name: 'scoring weights', params: {}, sql: 'SELECT weight_name, weight_value FROM Scoring_Weights' },
    { group: 'check-in', name: 'all plays of the user', params: { u },
      sql: 'SELECT song_id FROM Listening_History WHERE user_id = @u ORDER BY played_at DESC' },
    { group: 'check-in', name: 'taste profile', params: { u },
      sql: 'SELECT genre_id, affinity_score FROM User_Taste_Profile WHERE user_id = @u' },
    { group: 'check-in', name: 'liked by similar users', params: { u },
      sql: `SELECT DISTINCT r.song_id FROM Ratings r
     WHERE r.stars >= 4 AND r.user_id IN (
       SELECT CASE WHEN user_id_a = @u THEN user_id_b ELSE user_id_a END
       FROM User_Similarity WHERE user_id_a = @u OR user_id_b = @u ORDER BY similarity_score DESC LIMIT 3)` },
    { group: 'check-in', name: 'every music song with features', params: {},
      sql: `SELECT s.song_id, f.energy, s.region, f.happiness, f.tempo, gx.genre_id, gx.genre_name
     FROM Songs s JOIN Song_Features f ON f.song_id = s.song_id ${SONG_GENRE_APPLY}
     WHERE s.is_active = true AND s.content_type = 'music'` },
    { group: 'check-in', name: 'tag scores for one mood', params: { mood },
      sql: `SELECT st.song_id, (SUM(st.weight * COALESCE(m.weight, 0)) / SUM(st.weight))::float8 AS tag_score
     FROM song_tags st LEFT JOIN tag_mood_map m ON m.tag = st.tag AND m.mood = @mood
     WHERE st.weight > 0 AND EXISTS (SELECT 1 FROM tag_mood_map k WHERE k.tag = st.tag)
     GROUP BY st.song_id` },
  ];

  const rows = [], slow = [];
  for (const q of list) {
    const execs = [], plans = [], walls = [];
    let plan = [], nRows = 0;
    for (let i = 0; i < RUNS; i++) {
      const out = await query(`EXPLAIN (ANALYZE, BUFFERS) ${q.sql}`, q.params);
      plan = out.map((r) => r['QUERY PLAN']);
      const text = plan.join('\n');
      execs.push(Number(/Execution Time: ([\d.]+) ms/.exec(text)?.[1] ?? NaN));
      plans.push(Number(/Planning Time: ([\d.]+) ms/.exec(text)?.[1] ?? NaN));
      const t0 = Date.now();
      nRows = (await query(q.sql, q.params)).length;
      walls.push(Date.now() - t0);
    }
    const exec = median(execs);
    rows.push({ ...q, nRows, exec, planning: median(plans), wall: median(walls) });
    if (exec >= SLOW_MS) slow.push({ name: q.name, plan });
  }

  console.log(table(['query', 'rows', 'db ms', 'planning ms', 'wall ms', ''],
    rows.map((r) => [r.name, r.nRows, ms1(r.exec), ms1(r.planning), r.wall, r.exec >= SLOW_MS ? 'SLOW' : ''])));
  const checkin = rows.filter((r) => r.group === 'check-in');
  const sum = checkin.reduce((s, r) => s + r.exec, 0);
  console.log(`\nA check-in runs these ${checkin.length} queries, about ${ms1(sum)} ms of database time, plus about 12 small inserts and audit rows and a BEGIN/COMMIT.`);
  console.log(`At that cost one database CPU core could serve about ${Math.max(1, Math.round(1000 / Math.max(sum, 1)))} check-ins per second. Neon's free compute is a fraction of a core.`);
  for (const s of slow) {
    console.log(`\n--- plan: ${s.name} ---`);
    console.log(s.plan.filter((l) => !/^\s*Buffers:/.test(l)).join('\n'));
  }
  if (!slow.length) console.log(`\nNo query took ${SLOW_MS} ms or more inside the database.`);
}

runScript(main);
