// Public Playlists, Discover Ranking, Likes & Copy (task A85):
//   PUT  /api/playlists/:id/visibility  -> private | friends | public (Free: max 3 public; under-18 blocked from public)
//   POST /api/playlists/:id/like        -> toggle like on a public/friends playlist
//   POST /api/playlists/:id/copy        -> clone a public/friends playlist into user's private library
//   GET  /api/public/playlists          -> Discover page (14-day decay ranking, mood & region filters, public)
//   GET  /api/public/playlists/:slug    -> open a public playlist by slug (public, song metadata only)
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, clamp, newId, wrap } from './util.js';
import { checkAndCount, IN_FORCE, LimitError, PREMIUM_PLAN_ID } from './plans.js';
import { areFriends, checkWordFilter, makePlaylistSlug } from './social-safety.js';

const FREE_MAX_PUBLIC_PLAYLISTS = 3;

export const playlistSocialRouter = Router(); // mounted at /api/playlists (requires auth)
export const publicPlaylistsRouter = Router(); // mounted at /api/public/playlists (publicly readable)

const visibilitySchema = z.object({
  visibility: z.enum(['private', 'friends', 'public']),
});

playlistSocialRouter.put('/:id/visibility', wrap(async (req, res) => {
  const parsed = visibilitySchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'visibility must be private, friends, or public');

  const userId = req.user.id;
  const playlistId = req.params.id;
  const { visibility } = parsed.data;

  const [pl] = await query('SELECT * FROM playlists WHERE playlist_id = @id AND user_id = @u', { id: playlistId, u: userId });
  if (!pl) throw new HttpError(404, 'Playlist not found');

  if (visibility === 'public') {
    const [prof] = await query('SELECT age_band FROM user_profile WHERE user_id = @u', { u: userId });
    if (prof?.age_band === 'under_18') {
      throw new HttpError(403, 'Under-18 accounts cannot publish public playlists');
    }

    const bad = await checkWordFilter(`${pl.name} ${pl.description}`);
    if (bad) throw new HttpError(400, 'Playlist title or description contains a blocked word');

    // Enforce Free limit of 3 public playlists
    if (pl.visibility !== 'public') {
      const [[sub], [{ n: pubCount }]] = await Promise.all([
        query(`SELECT plan_id FROM subscriptions s WHERE s.user_id = @u AND ${IN_FORCE} ORDER BY s.started_at DESC LIMIT 1`, { u: userId }),
        query(`SELECT count(*)::int AS n FROM playlists WHERE user_id = @u AND visibility = 'public'`, { u: userId }),
      ]);
      const isPremium = sub?.plan_id === PREMIUM_PLAN_ID;
      if (!isPremium && pubCount >= FREE_MAX_PUBLIC_PLAYLISTS) {
        throw new LimitError('public_playlists', FREE_MAX_PUBLIC_PLAYLISTS, pubCount);
      }
    }
  }

  const slug = visibility === 'public' ? (pl.slug || makePlaylistSlug(pl.name)) : pl.slug;
  const [updated] = await query(
    `UPDATE playlists SET visibility = @v, slug = @s WHERE playlist_id = @id RETURNING playlist_id, visibility, slug`,
    { v: visibility, s: slug, id: playlistId }
  );
  res.json({ ok: true, ...updated });
}));

playlistSocialRouter.post('/:id/like', wrap(async (req, res) => {
  const userId = req.user.id;
  const playlistId = req.params.id;

  const [pl] = await query('SELECT playlist_id, user_id, visibility, is_hidden FROM playlists WHERE playlist_id = @id', { id: playlistId });
  if (!pl || pl.is_hidden) throw new HttpError(404, 'Playlist not found');
  if (pl.visibility === 'private' && pl.user_id !== userId) throw new HttpError(403, 'Playlist is private');
  if (pl.visibility === 'friends' && pl.user_id !== userId && !(await areFriends(userId, pl.user_id))) {
    throw new HttpError(403, 'Playlist is friends-only');
  }

  const existing = await query('SELECT 1 FROM playlist_likes WHERE playlist_id = @p AND user_id = @u', { p: playlistId, u: userId });
  let liked;
  if (existing.length) {
    await query('DELETE FROM playlist_likes WHERE playlist_id = @p AND user_id = @u', { p: playlistId, u: userId });
    liked = false;
  } else {
    await query('INSERT INTO playlist_likes (playlist_id, user_id, created_at) VALUES (@p, @u, now())', { p: playlistId, u: userId });
    liked = true;
  }
  const [{ n: likeCount }] = await query('SELECT count(*)::int AS n FROM playlist_likes WHERE playlist_id = @p', { p: playlistId });
  res.json({ ok: true, playlist_id: playlistId, liked, like_count: likeCount });
}));

playlistSocialRouter.post('/:id/copy', wrap(async (req, res) => {
  const userId = req.user.id;
  const sourceId = req.params.id;

  const [src] = await query('SELECT * FROM playlists WHERE playlist_id = @id', { id: sourceId });
  if (!src || src.is_hidden) throw new HttpError(404, 'Playlist not found');
  if (src.visibility === 'private' && src.user_id !== userId) throw new HttpError(403, 'Playlist is private');
  if (src.visibility === 'friends' && src.user_id !== userId && !(await areFriends(userId, src.user_id))) {
    throw new HttpError(403, 'Playlist is friends-only');
  }

  const copy = await withTx(async (tx) => {
    await checkAndCount(tx, userId, 'playlists');
    const newPlId = newId('pl');
    await query(
      `INSERT INTO playlists (playlist_id, user_id, name, description, playlist_type, start_mood, target_mood, visibility, created_at)
       VALUES (@id, @u, @n, @d, @t, @sm, @tm, 'private', now())`,
      {
        id: newPlId,
        u: userId,
        n: `${src.name} (Copy)`.slice(0, 100),
        d: src.description || '',
        t: src.playlist_type,
        sm: src.start_mood,
        tm: src.target_mood,
      },
      tx
    );
    const copied = await query(
      `INSERT INTO playlist_songs (playlist_id, song_id, "position", added_at)
       SELECT @newId, song_id, "position", now() FROM playlist_songs WHERE playlist_id = @srcId
       RETURNING song_id`,
      { newId: newPlId, srcId: sourceId }, tx
    );
    await query(
      `INSERT INTO playlist_copies (copy_id, source_playlist_id, user_id, created_at)
       VALUES (@cid, @srcId, @u, now())`,
      { cid: newId('plc'), srcId: sourceId, u: userId }, tx
    );
    return { playlist_id: newPlId, copied_songs: copied.length };
  });

  res.status(201).json({ ok: true, ...copy });
}));

/* ------------------------------------------------------------ Public Discover & Slug */
publicPlaylistsRouter.get('/', wrap(async (req, res) => {
  const limit = clamp(Number.parseInt(req.query.limit || '20', 10) || 20, 1, 50);
  const mood = req.query.mood ? String(req.query.mood) : null;
  const region = req.query.region ? String(req.query.region) : null;

  const rows = await query(
    `SELECT pl.playlist_id, pl.slug, pl.name, pl.description, pl.target_mood, pl.created_at,
            p.handle AS author_handle, COALESCE(p.display_name, u.username) AS author_name,
            (SELECT count(*)::int FROM playlist_songs ps WHERE ps.playlist_id = pl.playlist_id) AS song_count,
            (SELECT count(*)::int FROM playlist_likes l WHERE l.playlist_id = pl.playlist_id) AS like_count,
            (
              (SELECT count(*) FROM playlist_likes l WHERE l.playlist_id = pl.playlist_id AND l.created_at >= now() - interval '14 days')
              + 2 * (SELECT count(*) FROM playlist_copies c WHERE c.source_playlist_id = pl.playlist_id AND c.created_at >= now() - interval '14 days')
            ) / POWER(GREATEST(0, EXTRACT(EPOCH FROM (now() - pl.created_at)) / 86400.0) + 2, 1.3) AS discover_score
     FROM playlists pl
     JOIN users u ON u.user_id = pl.user_id
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE pl.visibility = 'public' AND pl.is_hidden = false
       AND (@mood::text IS NULL OR pl.target_mood = @mood::text)
       AND (@reg::text IS NULL OR EXISTS (
         SELECT 1 FROM playlist_songs ps JOIN songs s ON s.song_id = ps.song_id
         WHERE ps.playlist_id = pl.playlist_id AND s.region = @reg::text
       ))
     ORDER BY discover_score DESC, pl.created_at DESC
     LIMIT @lim`,
    { mood, reg: region, lim: limit }
  );

  res.json({ count: rows.length, playlists: rows });
}));

publicPlaylistsRouter.get('/:slug', wrap(async (req, res) => {
  const [pl] = await query(
    `SELECT pl.playlist_id, pl.slug, pl.name, pl.description, pl.target_mood, pl.created_at,
            p.handle AS author_handle, COALESCE(p.display_name, u.username) AS author_name,
            (SELECT count(*)::int FROM playlist_likes l WHERE l.playlist_id = pl.playlist_id) AS like_count
     FROM playlists pl
     JOIN users u ON u.user_id = pl.user_id
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE lower(pl.slug) = lower(@s) AND pl.visibility = 'public' AND pl.is_hidden = false`,
    { s: req.params.slug }
  );
  if (!pl) throw new HttpError(404, 'Public playlist not found');

  const songs = await query(
    `SELECT ps."position", s.song_id, s.title, s.duration_sec, s.source, s.region,
            a.name AS artist_name, al.cover_url
     FROM playlist_songs ps
     JOIN songs s ON s.song_id = ps.song_id
     JOIN artists a ON a.artist_id = s.artist_id
     LEFT JOIN albums al ON al.album_id = s.album_id
     WHERE ps.playlist_id = @id AND s.is_active = true
     ORDER BY ps."position" ASC`,
    { id: pl.playlist_id }
  );

  res.json({ ...pl, songs });
}));
