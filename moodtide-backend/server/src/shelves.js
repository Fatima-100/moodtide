import { learningPolicy } from './privacy-policy.js';
// Smart Browsing Shelves & Instant Taste Feedback (tasks A57 & A58):
//   GET  /api/browse/shelves   -> 7 personalized shelves with reason chips + 60s per-user LRU cache
//   POST /api/feedback/taste   -> "More like this" / "Less like this" nudges affinities, clears cache, returns replacements
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, clamp, wrap } from './util.js';

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_USERS = 500;
const shelfCache = new Map(); // userId -> { expiresAt, payload }

export function invalidateShelfCache(userId) {
  if (userId) shelfCache.delete(userId);
}

export function clearShelfCache() {
  shelfCache.clear();
}

function getCached(userId) {
  const entry = shelfCache.get(userId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    shelfCache.delete(userId);
    return null;
  }
  // Refresh LRU recency
  shelfCache.delete(userId);
  shelfCache.set(userId, entry);
  return entry.payload;
}

function setCached(userId, payload) {
  if (shelfCache.size >= CACHE_MAX_USERS) {
    const oldestKey = shelfCache.keys().next().value;
    if (oldestKey) shelfCache.delete(oldestKey);
  }
  shelfCache.set(userId, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
}

const tasteFeedbackSchema = z.object({
  songId: z.string().trim().min(1, 'songId is required'),
  direction: z.enum(['more', 'less']),
  shelfId: z.string().trim().max(64).optional(),
});

export const shelvesRouter = Router();
export const tasteFeedbackRouter = Router();

shelvesRouter.get('/shelves', wrap(async (req, res) => {
  const userId = req.user.id;
  const cached = getCached(userId);
  if (cached) {
    res.set('X-Shelf-Cache', 'HIT');
    return res.json(cached);
  }

  const [userRows, topGenreRows, moodShelfRows, continueRows, rediscoverRows, trendingRows] = await Promise.all([
    query('SELECT region_pref FROM users WHERE user_id = @u', { u: userId }),
    query(
      `SELECT utp.genre_id, g.name AS genre_name, utp.affinity_score
       FROM user_taste_profile utp
       JOIN genres g ON g.genre_id = utp.genre_id
       WHERE utp.user_id = @u
       ORDER BY utp.affinity_score DESC, utp.play_count DESC
       LIMIT 3`,
      { u: userId }
    ),
    query(
      `WITH latest_batch AS (
         SELECT batch_id FROM suggestion_batches WHERE user_id = @u ORDER BY created_at DESC LIMIT 1
       )
       SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url,
              sg.suggestion_id, sg.is_exploration, r.reason_text AS reason
       FROM suggestions sg
       JOIN latest_batch lb ON lb.batch_id = sg.batch_id
       JOIN songs s ON s.song_id = sg.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       LEFT JOIN LATERAL (
         SELECT reason_text FROM suggestion_reasons sr WHERE sr.suggestion_id = sg.suggestion_id ORDER BY contribution DESC LIMIT 1
       ) r ON true
       WHERE s.is_active = true
       ORDER BY sg.rank_position ASC
       LIMIT 10`,
      { u: userId }
    ),
    query(
      `SELECT DISTINCT ON (s.song_id)
              s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url,
              h.listened_sec, h.completed, h.played_at
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE h.user_id = @u AND s.is_active = true
       ORDER BY s.song_id, h.played_at DESC`,
      { u: userId }
    ),
    query(
      `SELECT DISTINCT ON (s.song_id)
              s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url,
              r.stars
       FROM ratings r
       JOIN songs s ON s.song_id = r.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE r.user_id = @u AND r.stars >= 4 AND s.is_active = true
         AND NOT EXISTS (
           SELECT 1 FROM listening_history h
           WHERE h.user_id = @u AND h.song_id = s.song_id AND h.played_at >= now() - interval '30 days'
         )
       ORDER BY s.song_id, r.stars DESC, r.rated_at DESC
       LIMIT 8`,
      { u: userId }
    ),
    query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url,
              c.position AS chart_position
       FROM chart_tracks c
       JOIN songs s ON s.song_id = c.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE lower(c.country) = 'pakistan' AND s.is_active = true
       ORDER BY c.position ASC
       LIMIT 10`
    ),
  ]);

  const region = userRows[0]?.region_pref ?? 'all';
  const topGenreIds = topGenreRows.map((g) => g.genre_id);
  const topGenreName = topGenreRows[0]?.genre_name ?? 'Music';

  // Secondary parallel queries that depend on topGenreIds / region
  const [becauseRows, exploreRows, newArrivalRows] = await Promise.all([
    topGenreIds.length
      ? query(
          `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
                  s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url
           FROM songs s
           JOIN artists a ON a.artist_id = s.artist_id
           LEFT JOIN albums al ON al.album_id = s.album_id
           JOIN song_genres sg ON sg.song_id = s.song_id
           WHERE s.is_active = true AND s.content_type = 'music'
             AND sg.genre_id = ANY(@gids)
             AND NOT EXISTS (
               SELECT 1 FROM listening_history h
               WHERE h.user_id = @u AND h.song_id = s.song_id AND h.played_at >= now() - interval '7 days'
             )
           ORDER BY s.popularity DESC, s.created_at DESC
           LIMIT 10`,
          { u: userId, gids: topGenreIds }
        )
      : Promise.resolve([]),
    query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE s.is_active = true AND s.content_type = 'music'
         AND (@hasTop = false OR NOT EXISTS (
           SELECT 1 FROM song_genres sg WHERE sg.song_id = s.song_id AND sg.genre_id = ANY(@gids)
         ))
       ORDER BY s.popularity DESC, s.song_id ASC
       LIMIT 10`,
      { hasTop: topGenreIds.length > 0, gids: topGenreIds }
    ),
    query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url, s.created_at
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE s.is_active = true AND s.content_type = 'music'
         AND (@region = 'all' OR s.region = @region OR (@region = 'asian' AND s.region IN ('indian','korean','japanese')))
       ORDER BY s.created_at DESC, s.popularity DESC
       LIMIT 10`,
      { region }
    ),
  ]);

  const continueItems = [...continueRows]
    .sort((a, b) => new Date(b.played_at) - new Date(a.played_at))
    .slice(0, 8)
    .map((r) => ({ ...r, reason: r.completed ? 'Recently played' : 'Unfinished track' }));

  let trendingItems = trendingRows.map((r) => ({ ...r, reason: `#${r.chart_position} in Pakistan` }));
  if (trendingItems.length === 0) {
    const fb = await query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.artist_id, a.name AS artist_name, al.cover_url
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE s.is_active = true AND s.content_type = 'music'
       ORDER BY (CASE WHEN s.region = 'pakistani' THEN 1 ELSE 0 END) DESC, s.popularity DESC
       LIMIT 10`
    );
    trendingItems = fb.map((r) => ({ ...r, reason: 'Popular in Pakistan' }));
  }

  const shelves = [
    {
      id: 'for_your_mood',
      title: 'For your mood now',
      items: moodShelfRows.map((r) => ({ ...r, reason: r.reason || 'Fits your current mood' })),
    },
    {
      id: 'because_you_like',
      title: `Because you like ${topGenreName}`,
      items: becauseRows.map((r) => ({ ...r, reason: `Matches your ${topGenreName} taste` })),
    },
    {
      id: 'continue_listening',
      title: 'Continue listening',
      items: continueItems,
    },
    {
      id: 'rediscover',
      title: 'Rediscover',
      items: rediscoverRows.map((r) => ({ ...r, reason: `You rated this ${r.stars}★` })),
    },
    {
      id: 'try_something_new',
      title: 'Try something new',
      items: exploreRows.map((r) => ({ ...r, reason: 'Fresh outside your usual genres' })),
    },
    {
      id: 'trending_pakistan',
      title: 'Trending in Pakistan',
      items: trendingItems,
    },
    {
      id: 'new_arrivals',
      title: 'New arrivals',
      items: newArrivalRows.map((r) => ({ ...r, reason: 'Recently added to MoodTide' })),
    },
  ];

  const payload = { generated_at: new Date().toISOString(), shelves };
  setCached(userId, payload);
  res.set('X-Shelf-Cache', 'MISS');
  res.json(payload);
}));

// A58: POST /api/feedback/taste ("More like this" / "Less like this")
tasteFeedbackRouter.post('/taste', wrap(async (req, res) => {
  const parsed = tasteFeedbackSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { songId, direction, shelfId } = parsed.data;
  const userId = req.user.id;

  const [song] = await query(
    `SELECT s.song_id, s.artist_id, s.content_type,
            (SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1) AS genre_id
     FROM songs s WHERE s.song_id = @s`,
    { s: songId }
  );
  if (!song) throw new HttpError(404, 'Song not found');

  const genreDelta = direction === 'more' ? 0.3 : -0.4;
  const artistDelta = direction === 'more' ? 0.4 : -0.5;
  const eventType = direction === 'more' ? 'taste_more' : 'taste_less';

  const result = await withTx(async (tx) => {
    if (!(await learningPolicy(userId, tx)).learning) return { learning_paused: true, replacements: [] };
    // 1. Log event (event_id is GENERATED ALWAYS AS IDENTITY)
    await query(
      `INSERT INTO events (user_id, session_id, event_type, song_id, value, context, created_at)
       VALUES (@u, 'shelf-feedback', @et, @s, @v, @ctx::jsonb, now())`,
      {
        u: userId,
        et: eventType,
        s: songId,
        v: direction === 'more' ? 1 : -1,
        ctx: JSON.stringify({ shelfId: shelfId || null }),
      },
      tx
    );

    // 2. Nudge genre affinity
    let genreAffinity = null;
    if (song.genre_id) {
      const [gRow] = await query(
        'SELECT affinity_score FROM user_taste_profile WHERE user_id = @u AND genre_id = @g',
        { u: userId, g: song.genre_id }, tx
      );
      const nextGenre = +clamp(Number(gRow?.affinity_score ?? 2.5) + genreDelta, 0.5, 5.0).toFixed(2);
      await query(
        `INSERT INTO user_taste_profile (user_id, genre_id, affinity_score, play_count, updated_at)
         VALUES (@u, @g, @score, 0, now())
         ON CONFLICT (user_id, genre_id) DO UPDATE SET affinity_score = @score, updated_at = now()`,
        { u: userId, g: song.genre_id, score: nextGenre }, tx
      );
      genreAffinity = nextGenre;
    }

    // 3. Nudge artist affinity
    const [aRow] = await query(
      'SELECT score FROM user_artist_affinity WHERE user_id = @u AND artist_id = @a',
      { u: userId, a: song.artist_id }, tx
    );
    const nextArtist = +clamp(Number(aRow?.score ?? 3.0) + artistDelta, 0.5, 5.0).toFixed(2);
    await query(
      `INSERT INTO user_artist_affinity (user_id, artist_id, score, play_count, updated_at)
       VALUES (@u, @a, @score, 0, now())
       ON CONFLICT (user_id, artist_id) DO UPDATE SET score = @score, updated_at = now()`,
      { u: userId, a: song.artist_id, score: nextArtist }, tx
    );

    // 4. Fetch immediate replacement candidates for the shelf
    const replacements = direction === 'more'
      ? await query(
          `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
                  a.name AS artist_name, al.cover_url
           FROM songs s
           JOIN artists a ON a.artist_id = s.artist_id
           LEFT JOIN albums al ON al.album_id = s.album_id
           WHERE s.is_active = true AND s.content_type = @ct AND s.song_id <> @s
             AND (s.artist_id = @a OR EXISTS (SELECT 1 FROM song_genres sg WHERE sg.song_id = s.song_id AND sg.genre_id = @g))
           ORDER BY (CASE WHEN s.artist_id = @a THEN 1 ELSE 0 END) DESC, s.popularity DESC
           LIMIT 6`,
          { ct: song.content_type, s: songId, a: song.artist_id, g: song.genre_id || '' }, tx
        )
      : await query(
          `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
                  a.name AS artist_name, al.cover_url
           FROM songs s
           JOIN artists a ON a.artist_id = s.artist_id
           LEFT JOIN albums al ON al.album_id = s.album_id
           WHERE s.is_active = true AND s.content_type = @ct AND s.song_id <> @s AND s.artist_id <> @a
             AND (@g = '' OR NOT EXISTS (SELECT 1 FROM song_genres sg WHERE sg.song_id = s.song_id AND sg.genre_id = @g))
           ORDER BY s.popularity DESC
           LIMIT 6`,
          { ct: song.content_type, s: songId, a: song.artist_id, g: song.genre_id || '' }, tx
        );

    await audit(tx, userId, 'events', songId, 'INSERT', null, { direction, shelfId: shelfId || null });
    return { genreAffinity, artistAffinity: nextArtist, replacements };
  });

  invalidateShelfCache(userId);
  res.json({
    ok: true,
    song_id: songId,
    direction,
    genre_affinity: result.genreAffinity,
    artist_affinity: result.artistAffinity,
    replacement_songs: result.replacements,
  });
}));
