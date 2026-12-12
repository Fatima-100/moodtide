// Phase 3 Task A105: Dislike memory (strong skip <10s decays over 7d; 3x scroll_past decays over 2d; capped at 0.6).
import { query, withTx } from './db.js';
import { newId } from './util.js';
import { loadPhase3Weights } from './phase3-language.js';
import { learningPolicy } from './privacy-policy.js';

/**
 * Record a strong dislike when a user skips a song within 10 seconds.
 * Artist drops by 0.5, genre drops by 0.2, linearly decaying to 0 over 7 days.
 */
export async function recordStrongSkipDislike(userId, songId, tx = null) {
  if (!tx) return withTx(client => recordStrongSkipDislike(userId, songId, client));
  if (!(await learningPolicy(userId, tx)).learning) return [];
  const weights = await loadPhase3Weights(tx);
  const [song] = await query(
    `SELECT s.artist_id,
            (SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1) AS genre_id
     FROM songs s WHERE s.song_id = @s`,
    { s: songId },
    tx
  );
  if (!song) return [];

  const decayDays = weights.strong_skip_decay_days ?? 7;
  const created = [];

  if (song.artist_id) {
    const id = newId('dsl');
    await query(
      `INSERT INTO user_dislikes (dislike_id, user_id, target_type, target_id, strength, weight, created_at, expires_at)
       VALUES (@id, @u, 'artist', @t, 'strong', @w, now(), now() + (@days || ' days')::interval)`,
      { id, u: userId, t: song.artist_id, w: weights.strong_skip_artist_penalty ?? 0.5, days: String(decayDays) },
      tx
    );
    created.push({ dislike_id: id, target_type: 'artist', target_id: song.artist_id, strength: 'strong' });
  }

  if (song.genre_id) {
    const id = newId('dsl');
    await query(
      `INSERT INTO user_dislikes (dislike_id, user_id, target_type, target_id, strength, weight, created_at, expires_at)
       VALUES (@id, @u, 'genre', @t, 'strong', @w, now(), now() + (@days || ' days')::interval)`,
      { id, u: userId, t: song.genre_id, w: weights.strong_skip_genre_penalty ?? 0.2, days: String(decayDays) },
      tx
    );
    created.push({ dislike_id: id, target_type: 'genre', target_id: song.genre_id, strength: 'strong' });
  }

  return created;
}

/**
 * Record weak dislikes when 3+ scroll_past events hit the same artist or genre within 24h without a tap.
 * Artist drops by 0.1, genre drops by 0.05, decaying over 2 days.
 */
export async function evaluateScrollPastDislikes(userId, tx = null) {
  if (!tx) return withTx(client => evaluateScrollPastDislikes(userId, client));
  if (!(await learningPolicy(userId, tx)).learning) return [];
  const weights = await loadPhase3Weights(tx);
  const decayDays = weights.weak_scroll_decay_days ?? 2;

  const artistHits = await query(
    `SELECT s.artist_id, COUNT(*)::int AS cnt
     FROM events e
     JOIN songs s ON s.song_id = e.song_id
     WHERE e.user_id = @u
       AND e.event_type = 'scroll_past'
       AND e.created_at >= now() - interval '24 hours'
       AND NOT EXISTS (
         SELECT 1 FROM events t
         JOIN songs st ON st.song_id = t.song_id
         WHERE t.user_id = @u
           AND t.event_type IN ('tap', 'play_start')
           AND t.created_at >= now() - interval '24 hours'
           AND st.artist_id = s.artist_id
       )
     GROUP BY s.artist_id
     HAVING COUNT(*) >= 3`,
    { u: userId },
    tx
  );

  const created = [];
  for (const row of artistHits) {
    const existing = await query(
      `SELECT 1 FROM user_dislikes
       WHERE user_id = @u AND target_type = 'artist' AND target_id = @t
         AND strength = 'weak' AND expires_at > now() LIMIT 1`,
      { u: userId, t: row.artist_id },
      tx
    );
    if (!existing.length) {
      const id = newId('dsl');
      await query(
        `INSERT INTO user_dislikes (dislike_id, user_id, target_type, target_id, strength, weight, created_at, expires_at)
         VALUES (@id, @u, 'artist', @t, 'weak', @w, now(), now() + (@days || ' days')::interval)`,
        { id, u: userId, t: row.artist_id, w: weights.weak_scroll_artist_penalty ?? 0.1, days: String(decayDays) },
        tx
      );
      created.push({ dislike_id: id, target_type: 'artist', target_id: row.artist_id, strength: 'weak' });
    }
  }

  const genreHits = await query(
    `SELECT sg.genre_id, COUNT(*)::int AS cnt
     FROM events e
     JOIN song_genres sg ON sg.song_id = e.song_id
     WHERE e.user_id = @u
       AND e.event_type = 'scroll_past'
       AND e.created_at >= now() - interval '24 hours'
       AND NOT EXISTS (
         SELECT 1 FROM events t
         JOIN song_genres tg ON tg.song_id = t.song_id
         WHERE t.user_id = @u
           AND t.event_type IN ('tap', 'play_start')
           AND t.created_at >= now() - interval '24 hours'
           AND tg.genre_id = sg.genre_id
       )
     GROUP BY sg.genre_id
     HAVING COUNT(*) >= 3`,
    { u: userId },
    tx
  );

  for (const row of genreHits) {
    const existing = await query(
      `SELECT 1 FROM user_dislikes
       WHERE user_id = @u AND target_type = 'genre' AND target_id = @t
         AND strength = 'weak' AND expires_at > now() LIMIT 1`,
      { u: userId, t: row.genre_id },
      tx
    );
    if (!existing.length) {
      const id = newId('dsl');
      await query(
        `INSERT INTO user_dislikes (dislike_id, user_id, target_type, target_id, strength, weight, created_at, expires_at)
         VALUES (@id, @u, 'genre', @t, 'weak', @w, now(), now() + (@days || ' days')::interval)`,
        { id, u: userId, t: row.genre_id, w: weights.weak_scroll_genre_penalty ?? 0.05, days: String(decayDays) },
        tx
      );
      created.push({ dislike_id: id, target_type: 'genre', target_id: row.genre_id, strength: 'weak' });
    }
  }

  return created;
}

/**
 * Load all active (non-expired) dislikes for a user with linear time-decay applied.
 * Pass `nowMs` for deterministic unit testing of decay over time.
 */
export async function getActiveDislikePenalties(userId, tx = null, nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const rows = await query(
    `SELECT target_type, target_id, weight, created_at, expires_at
     FROM user_dislikes
     WHERE user_id = @u AND expires_at > @now::timestamptz`,
    { u: userId, now: nowIso },
    tx
  );

  const artist = new Map();
  const genre = new Map();
  const song = new Map();

  for (const r of rows) {
    const createdMs = new Date(r.created_at).getTime();
    const expiresMs = new Date(r.expires_at).getTime();
    const span = Math.max(1, expiresMs - createdMs);
    const remaining = Math.max(0, Math.min(1, (expiresMs - nowMs) / span));
    const decayed = Number(r.weight || 0) * remaining;
    if (decayed <= 0) continue;

    const bucket = r.target_type === 'artist' ? artist : r.target_type === 'genre' ? genre : song;
    bucket.set(r.target_id, (bucket.get(r.target_id) || 0) + decayed);
  }

  return { artist, genre, song };
}

/**
 * Compute capped total dislike penalty for a candidate song (capped at 0.6 by default).
 */
export function computeSongDislikePenalty(penalties, { artistId, genreId, songId }, cap = 0.6) {
  if (!penalties) return 0;
  const raw =
    (artistId ? penalties.artist.get(artistId) || 0 : 0) +
    (genreId ? penalties.genre.get(genreId) || 0 : 0) +
    (songId ? penalties.song.get(songId) || 0 : 0);
  return Math.min(cap, Number(raw.toFixed(4)));
}
