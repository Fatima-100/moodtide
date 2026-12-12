// Song-state transition model (task A63): learns "what tends to follow what".
//
// A song's STATE is genre x energy bucket x tempo bucket, e.g. "gen_ghazal|low|slow".
// Every night, consecutive real plays (completed or >= 30 s) less than 20 minutes apart become one
// transition from_state -> to_state, counted for the user AND for everybody ('global'), per time of day.
//
// At request time the user's own counts and the global counts are blended:
//   P = lambda * P_user + (1 - lambda) * P_global,   lambda = n_user / (n_user + 20)
// so a new user follows the crowd and an active user gradually follows their own habits.
import { query, withTx } from './db.js';

export const BLEND_K = 20;                 // n_user at which the user's own counts weigh 50 %
export const SESSION_GAP_MINUTES = 20;     // two plays further apart than this are not a transition
export const MIN_BUCKET_COUNT = 5;         // fewer transitions than this in the current time bucket -> use all buckets
export const TIME_BUCKETS = ['morning', 'afternoon', 'evening', 'night'];

/** Same cut-offs as db/init/21_block13_next_brain.sql (refresh_song_states). */
export function energyBucket(energy) {
  const e = Number(energy);
  if (!Number.isFinite(e)) return 'mid';
  return e < 0.40 ? 'low' : e < 0.70 ? 'mid' : 'high';
}

export function tempoBucket(tempo) {
  const t = Number(tempo);
  if (!Number.isFinite(t)) return 'mid';
  return t < 90 ? 'slow' : t < 120 ? 'mid' : 'fast';
}

export function stateKey(genreId, energy, tempo) {
  return `${genreId || 'gen_1'}|${energyBucket(energy)}|${tempoBucket(tempo)}`;
}

/** Same cut-offs as tz.js timeOfDayForHour. */
export function timeBucketForHour(h) {
  return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night';
}

/** lambda = n_user / (n_user + k): 0 for a new user, 0.5 at k transitions, -> 1 for a heavy listener. */
export function blendLambda(nUser, k = BLEND_K) {
  const n = Math.max(0, Number(nUser) || 0);
  return n / (n + k);
}

/**
 * Pure transition extraction (mirrors the SQL in computeTransitions; used by the unit tests).
 * plays: [{ user_id, state_key, played_at, real, time_bucket }] in any order.
 * Returns [{ user_id, from_state, to_state, time_bucket }].
 */
export function extractTransitions(plays, gapMinutes = SESSION_GAP_MINUTES) {
  const byUser = new Map();
  for (const p of plays) {
    if (!p.real || !p.state_key) continue;
    if (!byUser.has(p.user_id)) byUser.set(p.user_id, []);
    byUser.get(p.user_id).push(p);
  }
  const out = [];
  for (const [userId, list] of byUser) {
    list.sort((a, b) => new Date(a.played_at) - new Date(b.played_at));
    for (let i = 1; i < list.length; i++) {
      const gap = (new Date(list[i].played_at) - new Date(list[i - 1].played_at)) / 60000;
      if (gap > gapMinutes) continue;
      out.push({ user_id: userId, from_state: list[i - 1].state_key, to_state: list[i].state_key, time_bucket: list[i].time_bucket });
    }
  }
  return out;
}

/**
 * Picks the counts to use: the current time bucket if it has enough data, otherwise all buckets summed.
 * rows: [{ to_state, time_bucket, count }]  ->  Map(to_state -> count)
 */
export function pickBucketCounts(rows, timeBucket, minCount = MIN_BUCKET_COUNT) {
  const inBucket = new Map();
  const all = new Map();
  let bucketTotal = 0;
  for (const r of rows) {
    const c = Number(r.count) || 0;
    all.set(r.to_state, (all.get(r.to_state) ?? 0) + c);
    if (r.time_bucket === timeBucket) {
      inBucket.set(r.to_state, (inBucket.get(r.to_state) ?? 0) + c);
      bucketTotal += c;
    }
  }
  return bucketTotal >= minCount ? inBucket : all;
}

const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);

/**
 * Blends the user's and the global next-state distributions.
 * Returns { probs: Map(to_state -> P), lambda, nUser, nGlobal }. Empty map when there is no data at all.
 */
export function blendProbabilities(userCounts, globalCounts, k = BLEND_K) {
  const nUser = total(userCounts);
  const nGlobal = total(globalCounts);
  const lambda = nGlobal === 0 ? (nUser > 0 ? 1 : 0) : blendLambda(nUser, k);
  const states = new Set([...userCounts.keys(), ...globalCounts.keys()]);
  const probs = new Map();
  for (const s of states) {
    const pu = nUser ? (userCounts.get(s) ?? 0) / nUser : 0;
    const pg = nGlobal ? (globalCounts.get(s) ?? 0) / nGlobal : 0;
    const p = lambda * pu + (1 - lambda) * pg;
    if (p > 0) probs.set(s, p);
  }
  return { probs, lambda: +lambda.toFixed(4), nUser, nGlobal };
}

/** Next-state probabilities for one user from one state, at the current time of day. */
export async function loadTransitionProbs(userId, fromState, timeBucket, tx = null) {
  if (!fromState) return { probs: new Map(), lambda: 0, nUser: 0, nGlobal: 0 };
  const rows = await query(
    `SELECT scope, to_state, time_bucket, count
     FROM transition_counts
     WHERE from_state = @f AND scope IN (@u, 'global')`,
    { f: fromState, u: userId }, tx);
  const userRows = rows.filter((r) => r.scope === userId);
  const globalRows = rows.filter((r) => r.scope === 'global');
  return blendProbabilities(pickBucketCounts(userRows, timeBucket), pickBucketCounts(globalRows, timeBucket));
}

/** The state of one song, live from its features (works even before the nightly job ran). */
export async function songStateOf(songId, tx = null) {
  if (!songId) return null;
  const [row] = await query(
    `SELECT s.song_id, s.content_type, s.artist_id, ss.state_key, f.energy, f.tempo,
            (SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1) AS genre_id
     FROM songs s
     LEFT JOIN song_state ss ON ss.song_id = s.song_id
     LEFT JOIN song_features f ON f.song_id = s.song_id
     WHERE s.song_id = @s`,
    { s: songId }, tx);
  if (!row) return null;
  return {
    ...row,
    state_key: row.state_key ?? (row.energy != null ? stateKey(row.genre_id, row.energy, row.tempo) : null),
  };
}

/**
 * Nightly job: refresh song states, then rebuild transition_counts from scratch (one transaction,
 * so a failure halfway keeps yesterday's table). Returns { states, userRows, globalRows }.
 */
export async function computeTransitions(existingTx = null) {
  const run = async (tx) => {
    const [{ song_states_refreshed: states }] = await query('SELECT refresh_song_states() AS song_states_refreshed', {}, tx);
    await query('DELETE FROM transition_counts', {}, tx);
    const pairsSql = `
      WITH real_plays AS (
        SELECT h.user_id, h.history_id, h.played_at, ss.state_key, ss.content_type,
               EXTRACT(HOUR FROM h.played_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS local_hour
        FROM listening_history h
        JOIN users u ON u.user_id = h.user_id
        JOIN user_profile p ON p.user_id = h.user_id AND p.habit_learning_enabled AND NOT p.history_paused
        JOIN song_state ss ON ss.song_id = h.song_id
        WHERE (h.completed OR h.listened_sec >= 30)
      ),
      pairs AS (
        SELECT user_id, state_key AS to_state, content_type, local_hour, played_at,
               lag(state_key)    OVER w AS from_state,
               lag(content_type) OVER w AS from_content_type,
               lag(played_at)    OVER w AS prev_at
        FROM real_plays
        WINDOW w AS (PARTITION BY user_id ORDER BY played_at, history_id)
      )
      SELECT user_id, from_state, to_state,
             CASE WHEN local_hour BETWEEN 5 AND 11 THEN 'morning'
                  WHEN local_hour BETWEEN 12 AND 16 THEN 'afternoon'
                  WHEN local_hour BETWEEN 17 AND 21 THEN 'evening'
                  ELSE 'night' END AS time_bucket
      FROM pairs
      WHERE from_state IS NOT NULL
        AND from_content_type = content_type
        AND played_at - prev_at <= make_interval(mins => @gap)`;
    const userRows = await query(
      `INSERT INTO transition_counts (scope, from_state, to_state, time_bucket, count, updated_at)
       SELECT user_id, from_state, to_state, time_bucket, count(*)::int, now()
       FROM (${pairsSql}) t
       GROUP BY user_id, from_state, to_state, time_bucket
       RETURNING 1`,
      { gap: SESSION_GAP_MINUTES }, tx);
    const globalRows = await query(
      `INSERT INTO transition_counts (scope, from_state, to_state, time_bucket, count, updated_at)
       SELECT 'global', from_state, to_state, time_bucket, count(*)::int, now()
       FROM (${pairsSql}) t
       GROUP BY from_state, to_state, time_bucket
       RETURNING 1`,
      { gap: SESSION_GAP_MINUTES }, tx);
    return { states: Number(states), userRows: userRows.length, globalRows: globalRows.length };
  };
  return existingTx ? run(existingTx) : withTx(run);
}
