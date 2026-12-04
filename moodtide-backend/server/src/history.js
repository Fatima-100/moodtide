// Listening History v2 endpoints (task A59):
//   GET    /api/history        -> backward-compatible array (no params) OR cursor-paginated filtered object
//   DELETE /api/history/:id    -> remove a single listening history entry
//   DELETE /api/history        -> clear all listening history for the authenticated user
import { Router } from 'express';
import { query } from './db.js';
import { HttpError, clamp, wrap } from './util.js';
import { invalidateShelfCache } from './shelves.js';

export function encodeCursor({ played_at, history_id }) {
  const ts = played_at instanceof Date ? played_at.toISOString() : String(played_at);
  return Buffer.from(JSON.stringify({ t: ts, id: String(history_id) }), 'utf8').toString('base64url');
}

export function decodeCursor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!parsed?.t || !parsed?.id) return null;
    const d = new Date(parsed.t);
    if (Number.isNaN(d.getTime())) return null;
    return { t: d.toISOString(), id: String(parsed.id) };
  } catch {
    return null;
  }
}

export const historyRouter = Router();

historyRouter.get('/', wrap(async (req, res) => {
  const userId = req.user.id;
  const { cursor, mood, genre, source, from, to, q, limit, paged } = req.query;
  const isV2 = Boolean(paged === 'true' || cursor || mood || genre || source || from || to || q || limit);

  if (!isV2) {
    // 100% backward-compatible Phase 1 response shape (plain array)
    const rows = await query(
      `SELECT h.history_id, h.played_at, h.listened_sec, h.completed, h.source,
              COALESCE(h.source_context, h.source) AS source_context, h.mood_at_play,
              s.song_id, s.title, ar.name AS artist
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       JOIN artists ar ON ar.artist_id = s.artist_id
       WHERE h.user_id = @u
       ORDER BY h.played_at DESC, h.history_id DESC
       LIMIT 100`,
      { u: userId }
    );
    return res.json(rows);
  }

  const pageSize = clamp(Number.parseInt(limit || '30', 10) || 30, 1, 100);
  const decoded = cursor ? decodeCursor(String(cursor)) : null;
  if (cursor && !decoded) throw new HttpError(400, 'Invalid cursor');

  const clauses = ['h.user_id = @u'];
  const params = { u: userId, lim: pageSize + 1 };

  if (decoded) {
    clauses.push('(h.played_at, h.history_id) < (@ct::timestamptz, @cid::text)');
    params.ct = decoded.t;
    params.cid = decoded.id;
  }
  if (mood) {
    clauses.push('h.mood_at_play = @mood');
    params.mood = String(mood);
  }
  if (source) {
    clauses.push('COALESCE(h.source_context, h.source) = @src');
    params.src = String(source);
  }
  if (genre) {
    clauses.push('EXISTS (SELECT 1 FROM song_genres sg WHERE sg.song_id = s.song_id AND sg.genre_id = @genre)');
    params.genre = String(genre);
  }
  if (from) {
    const d = new Date(String(from));
    if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Invalid from date');
    clauses.push('h.played_at >= @from::timestamptz');
    params.from = d.toISOString();
  }
  if (to) {
    const d = new Date(String(to));
    if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Invalid to date');
    clauses.push('h.played_at <= @to::timestamptz');
    params.to = d.toISOString();
  }
  if (q && String(q).trim()) {
    clauses.push('(s.title ILIKE @q OR ar.name ILIKE @q)');
    params.q = `%${String(q).trim()}%`;
  }

  const [rows, profRows] = await Promise.all([
    query(
      `SELECT h.history_id, h.played_at, h.listened_sec, h.completed,
              h.source, COALESCE(h.source_context, h.source) AS source_context,
              h.mood_at_play, s.song_id, s.title, s.duration_sec, s.audio_url, s.external_id,
              ar.artist_id, ar.name AS artist, al.cover_url,
              gx.genre_id, gx.genre_name
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       JOIN artists ar ON ar.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       LEFT JOIN LATERAL (
         SELECT g.genre_id, g.name AS genre_name
         FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
         WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1
       ) gx ON true
       WHERE ${clauses.join(' AND ')}
       ORDER BY h.played_at DESC, h.history_id DESC
       LIMIT @lim`,
      params
    ),
    query('SELECT history_paused FROM user_profile WHERE user_id = @u', { u: userId }),
  ]);

  const hasMore = rows.length > pageSize;
  const items = hasMore ? rows.slice(0, pageSize) : rows;
  const nextCursor = hasMore && items.length ? encodeCursor(items[items.length - 1]) : null;

  res.json({
    items,
    next_cursor: nextCursor,
    has_more: hasMore,
    history_paused: profRows[0]?.history_paused ?? false,
  });
}));

historyRouter.delete('/:id', wrap(async (req, res) => {
  const rows = await query(
    'DELETE FROM listening_history WHERE history_id = @id AND user_id = @u RETURNING history_id',
    { id: req.params.id, u: req.user.id }
  );
  if (!rows.length) throw new HttpError(404, 'History entry not found');
  invalidateShelfCache(req.user.id);
  res.json({ ok: true, deleted_id: rows[0].history_id });
}));

historyRouter.delete('/', wrap(async (req, res) => {
  const rows = await query(
    'DELETE FROM listening_history WHERE user_id = @u RETURNING history_id',
    { u: req.user.id }
  );
  invalidateShelfCache(req.user.id);
  res.json({ ok: true, deleted: rows.length });
}));
