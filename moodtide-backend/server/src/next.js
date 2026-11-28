/* A40: skip-aware next picks (GET /api/suggestions/next).
   Reacts inside one listening session: after two skips in a row, songs like the skipped ones lose 40% of
   their score and exploration goes up from 20% to 40%, until 3 more songs have been listened to.
   Location: moodtide-backend/server/src/next.js */
import { query } from './db.js';
import { scoreSongs, saveBatch } from './engine.js';

export const SKIP_RULE = {
  window: 5,          // how many of the session's latest listens are read
  streak: 2,          // skips in a row that switch the rule on
  picks: 3,           // the rule stays on until this many more songs have been listened to
  energyBand: 0.15,   // "similar energy"
  penalty: 0.4,       // similar songs lose this share of their score
  explore: 0.4,       // exploration share while the rule is on
  baseExplore: 0.2,   // exploration share otherwise
};
export const DEFAULT_PICKS = 5;
export const MAX_PICKS = 10;
/** Batches made here start with this, so GET /api/suggestions keeps showing the user's main list. */
export const NEXT_PREFIX = 'nxt';
const LISTEN_EVENTS = ['play_end', 'skip', 'replay'];

/** Events (oldest first) -> one entry per listen. Several events in a row for one song are one listen,
    and it counts as skipped if any of them is a skip. */
export function toListens(events) {
  const listens = [];
  for (const e of events) {
    const last = listens[listens.length - 1];
    if (last && last.song_id === e.song_id) last.skipped ||= e.event_type === 'skip';
    else listens.push({ song_id: e.song_id, skipped: e.event_type === 'skip' });
  }
  return listens;
}

/** The skipped song ids if the rule is on, otherwise null. */
export function findSkipStreak(listens) {
  const recent = listens.slice(-SKIP_RULE.window);
  for (let end = recent.length - 1; end >= SKIP_RULE.streak - 1; end--) {
    let start = end;
    while (start >= 0 && recent[start].skipped) start--;
    if (end - start < SKIP_RULE.streak) continue;
    const listenedSince = recent.length - 1 - end;
    return listenedSince < SKIP_RULE.picks ? recent.slice(start + 1, end + 1).map((l) => l.song_id) : null;
  }
  return null;
}

/** True if the song shares a genre with a skipped song, or its energy is within the band of one. */
export function isLikeSkipped(song, skipped) {
  return skipped.some((s) => song.genres.some((g) => s.genres.includes(g))
    || (s.energy != null && Math.abs(song.energy - s.energy) <= SKIP_RULE.energyBand + 1e-9));
}

/** `limit` picks from songs already sorted best first: the exploration share, then familiar songs.
    Neither set takes songs like the skipped ones; those only fill places nothing else can (by score). */
export function choosePicks(ranked, limit, share, compare) {
  const wanted = Math.round(limit * share);
  const fresh = ranked.filter((s) => !s.similar);
  const explore = fresh.filter((s) => s.explore).slice(0, wanted);
  const picks = [...fresh.filter((s) => !s.explore).slice(0, limit - explore.length), ...explore];
  for (const s of ranked) {
    if (picks.length >= limit) break;
    if (!picks.includes(s)) picks.push(s);
  }
  return picks.sort(compare);
}

/** Builds and saves the next picks for a session. Returns { batchId, rule } (rule is null when it is off). */
export async function generateNext(userId, { sessionId, after = null, limit = DEFAULT_PICKS }, tx) {
  const params = { u: userId, s: sessionId, types: LISTEN_EVENTS };
  const events = (await query(
    `SELECT song_id, event_type FROM events
     WHERE user_id = @u AND session_id = @s AND event_type = ANY(@types) AND song_id IS NOT NULL
     ORDER BY created_at DESC, event_id DESC LIMIT 40`, params, tx)).reverse();
  const heard = new Set((await query(
    `SELECT DISTINCT song_id FROM events
     WHERE user_id = @u AND session_id = @s AND event_type = ANY(@types) AND song_id IS NOT NULL`,
    { ...params, types: [...LISTEN_EVENTS, 'play_start'] }, tx)).map((r) => r.song_id));
  if (after) heard.add(after);

  const ranking = await scoreSongs(userId, tx);
  const streak = findSkipStreak(toListens(events));

  const genres = new Map();
  for (const r of await query('SELECT song_id, genre_id FROM song_genres', {}, tx)) {
    if (!genres.has(r.song_id)) genres.set(r.song_id, []);
    genres.get(r.song_id).push(r.genre_id);
  }
  let skipped = [];
  if (streak) {
    const energy = new Map((await query('SELECT song_id, energy FROM song_features WHERE song_id = ANY(@ids)', { ids: streak }, tx))
      .map((r) => [r.song_id, r.energy]));
    skipped = streak.map((id) => ({ song_id: id, genres: genres.get(id) ?? [], energy: energy.get(id) ?? null }));
  }
  const ruleText = 'Two skips in a row: songs of the same genre or similar energy scored 40% lower, exploration raised to 40%';

  const candidates = ranking.scored.filter((s) => !heard.has(s.song_id)).map((s) => {
    const song = { ...s, genres: genres.get(s.song_id) ?? [] };
    if (!streak) return song;
    song.similar = isLikeSkipped(song, skipped);
    if (song.similar && song.total > 0) song.total = +(song.total * (1 - SKIP_RULE.penalty)).toFixed(3);
    song.reasons = [['skip_rule', ruleText, SKIP_RULE.penalty], ...song.reasons];
    return song;
  }).sort(ranking.byRegionThenScore);

  const picks = choosePicks(candidates, limit, streak ? SKIP_RULE.explore : SKIP_RULE.baseExplore, ranking.byRegionThenScore);
  const batchId = await saveBatch(tx, userId, ranking, picks, NEXT_PREFIX);
  return { batchId, rule: streak ? { name: 'skip_streak', text: ruleText, skipped_song_ids: streak } : null };
}
