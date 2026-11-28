// Exploration tuning (task A41): how much of a batch is exploration, how that share changes, and how well it works.
// "Exploration" = songs outside the user's top genres (is_exploration on suggestions). The schema is in db/init/17_explore.sql.
import { query } from './db.js';
import { clamp } from './util.js';

export const EXPLORE_START = 0.20;     // every new user
export const EXPLORE_MIN = 0.10;
export const EXPLORE_MAX = 0.30;
export const PLAYS_PER_STEP = 20;      // every 20 plays ...
export const STEP_DOWN = 0.02;         // ... the rate drops by this much, down to EXPLORE_MIN
export const BOOST = 0.05;             // after a week of low variety the rate rises by this much, up to EXPLORE_MAX
export const BOOST_EVERY_DAYS = 7;     // the week; also the shortest gap between two raises
export const VARIETY_MIN_PLAYS = 10;   // fewer plays than this in the week prove nothing
export const LOW_VARIETY_GENRES = 2;   // low variety = this many different genres or fewer in the week

/** A real play: listened for 30 seconds or to the end. A skip is not a play. */
export const isRealPlay = ({ completed, listenedSec }) => !!completed || Math.round(listenedSec ?? 0) >= 30;

/** How many songs of a batch of `size` are exploration at this rate: 0.2 of 20 is 4, 0.1 is 2, 0.3 is 6. */
export const exploreCountFor = (rate, size = 20) => clamp(Math.round(Number(rate) * size), 0, size);

/**
 * Call after a REAL play was saved (the new Listening_History row must already be inserted).
 * At every 20th real play the user's rate drops by 0.02, never below 0.10. Returns the new rate, or null if it did not change.
 */
export async function stepDownExploreRate(tx, userId) {
  const [{ n }] = await query(
    'SELECT count(*) AS n FROM Listening_History WHERE user_id = @u AND (completed OR listened_sec >= 30)', { u: userId }, tx);
  if (n === 0 || n % PLAYS_PER_STEP !== 0) return null;
  const [row] = await query(
    `UPDATE Users SET explore_rate = GREATEST(@min::numeric, explore_rate - @step::numeric)
     WHERE user_id = @u AND explore_rate > @min::numeric RETURNING explore_rate`,
    { u: userId, min: EXPLORE_MIN, step: STEP_DOWN }, tx);
  return row?.explore_rate ?? null;
}

/**
 * Raise the rate by 0.05 (never above 0.30) when the user has had a week of low variety:
 * the account is at least a week old, at least 10 real plays in the last 7 days, and at most 2 different genres among them.
 * At most once every 7 days (users.explore_boosted_at). Returns the new rate, or null if nothing changed.
 * generateSuggestions calls it before it builds a batch; A42's nightly job can call it for every user.
 */
export async function maybeRaiseExploreRate(tx, userId) {
  const week = `h.user_id = u.user_id AND h.played_at >= now() - make_interval(days => @days) AND (h.completed OR h.listened_sec >= 30)`;
  const [row] = await query(
    `UPDATE Users u SET explore_rate = LEAST(@max::numeric, u.explore_rate + @boost::numeric), explore_boosted_at = now()
     WHERE u.user_id = @u
       AND u.explore_rate < @max::numeric
       AND u.created_at <= now() - make_interval(days => @days)
       AND (u.explore_boosted_at IS NULL OR u.explore_boosted_at <= now() - make_interval(days => @days))
       AND (SELECT count(*) FROM Listening_History h WHERE ${week}) >= @minPlays
       AND (SELECT count(DISTINCT COALESCE(gx.genre_id, 'gen_1')) FROM Listening_History h
            LEFT JOIN LATERAL (SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = h.song_id ORDER BY sg.genre_id LIMIT 1) gx ON true
            WHERE ${week}) <= @maxGenres
     RETURNING u.explore_rate`,
    { u: userId, max: EXPLORE_MAX, boost: BOOST, days: BOOST_EVERY_DAYS, minPlays: VARIETY_MIN_PLAYS, maxGenres: LOW_VARIETY_GENRES }, tx);
  return row?.explore_rate ?? null;
}

/**
 * How exploration items did, from the exploration_log view: shown, played, liked, and the acceptance rate
 * (items played OR liked, divided by items shown; null while nothing was shown). One user, or everybody.
 */
export async function explorationStats(userId = null, tx = null) {
  const [r] = await query(
    `SELECT count(*) AS shown, count(*) FILTER (WHERE played) AS played, count(*) FILTER (WHERE liked) AS liked,
            count(*) FILTER (WHERE played OR liked) AS accepted
     FROM exploration_log WHERE (@uid::text IS NULL OR user_id = @uid::text)`, { uid: userId }, tx);
  return {
    exploration_shown: r.shown, exploration_played: r.played, exploration_liked: r.liked,
    exploration_acceptance_rate: r.shown > 0 ? +(r.accepted / r.shown).toFixed(4) : null,
  };
}
