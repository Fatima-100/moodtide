import { learningPolicy } from './privacy-policy.js';
// Taste & Behaviour Profile API, Listening Styles, Weekly Insight & Song Journal (task A68):
//   GET    /api/profile/stats             -> 30-day music metrics, top genres/artists, mood map, 24h curve
//   GET    /api/profile/styles            -> playful, evidence-based, non-devotional listening style cards
//   PUT    /api/profile/styles/:key/hide  -> "This is not me" toggle (persisted)
//   GET    /api/profile/weekly-insight    -> warm 7-day summary card
//   GET    /api/journal                   -> list private song journal notes
//   POST   /api/journal                   -> save a 1-line note on a song (max 200 chars)
//   DELETE /api/journal/:id               -> remove a journal note
import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, clamp, newId, wrap } from './util.js';

export const STYLE_KEYS = ['night_owl', 'explorer', 'comfort_replayer', 'energizer', 'mellow_soul', 'focus_builder'];

export const STYLE_META = {
  night_owl: { title: 'Night Owl', description: 'Your best listening happens after dark.' },
  explorer: { title: 'Explorer', description: 'You regularly venture beyond your usual genres.' },
  comfort_replayer: { title: 'Comfort Replayer', description: 'You love returning to tracks that feel like home.' },
  energizer: { title: 'Energizer', description: 'You gravitate toward upbeat, high-momentum music.' },
  mellow_soul: { title: 'Mellow Soul', description: 'You prefer calm, acoustic, and unhurried soundscapes.' },
  focus_builder: { title: 'Focus Builder', description: 'You settle into long, uninterrupted listening sessions.' },
};

/**
 * Pure helper (unit-testable without DB) computing non-devotional listening styles from 30-day music metrics.
 * Requires at least 5 plays for percentage-based rules so brand-new accounts aren't mislabelled.
 */
export function computeListeningStyles(m) {
  if (!m) return [];
  const plays = Number(m.plays_30d || 0);
  const styles = [];
  const pct = (v) => Math.round(Number(v || 0) * 100);

  if (plays >= 5 && Number(m.night_share) > 0.40) {
    styles.push({
      style_key: 'night_owl',
      ...STYLE_META.night_owl,
      score: +Number(m.night_share).toFixed(3),
      evidence: { night_share: Number(m.night_share), plays_30d: plays },
      evidence_text: `${pct(m.night_share)}% of your music plays happen between 10 PM and 4 AM.`,
    });
  }
  if (plays >= 5 && Number(m.exploration_score) > 0.35) {
    styles.push({
      style_key: 'explorer',
      ...STYLE_META.explorer,
      score: +Number(m.exploration_score).toFixed(3),
      evidence: { exploration_score: Number(m.exploration_score), distinct_genres: Number(m.distinct_genres || 0) },
      evidence_text: `${pct(m.exploration_score)}% of your plays were outside your top 3 genres.`,
    });
  }
  if (plays >= 5 && Number(m.replay_rate) > 0.20) {
    styles.push({
      style_key: 'comfort_replayer',
      ...STYLE_META.comfort_replayer,
      score: +Number(m.replay_rate).toFixed(3),
      evidence: { replay_rate: Number(m.replay_rate), plays_30d: plays },
      evidence_text: `${pct(m.replay_rate)}% of your recent plays are favourites you came back to.`,
    });
  }
  if (plays >= 5 && m.avg_energy != null && Number(m.avg_energy) > 0.65) {
    styles.push({
      style_key: 'energizer',
      ...STYLE_META.energizer,
      score: +Number(m.avg_energy).toFixed(3),
      evidence: { avg_energy: Number(m.avg_energy) },
      evidence_text: `Your average track energy is ${Number(m.avg_energy).toFixed(2)} (high energy).`,
    });
  }
  if (plays >= 5 && m.avg_energy != null && Number(m.avg_energy) < 0.40) {
    styles.push({
      style_key: 'mellow_soul',
      ...STYLE_META.mellow_soul,
      score: +(1 - Number(m.avg_energy)).toFixed(3),
      evidence: { avg_energy: Number(m.avg_energy) },
      evidence_text: `Your average track energy is ${Number(m.avg_energy).toFixed(2)} (calm and mellow).`,
    });
  }
  if (Number(m.focus_sessions || 0) >= 2) {
    styles.push({
      style_key: 'focus_builder',
      ...STYLE_META.focus_builder,
      score: +clamp(Number(m.focus_sessions) / 10, 0.2, 1).toFixed(3),
      evidence: { focus_sessions: Number(m.focus_sessions) },
      evidence_text: `You completed ${m.focus_sessions} uninterrupted 40+ min sessions with under 10% skips.`,
    });
  }
  return styles.sort((a, b) => b.score - a.score);
}

export const profileStatsRouter = Router();

// GET /api/profile/stats -> full private music profile
profileStatsRouter.get('/stats', wrap(async (req, res) => {
  const userId = req.user.id;
  const [metricRows, topGenres, topArtists, moodMap, hourCurve] = await Promise.all([
    query('SELECT * FROM user_music_metrics(@u)', { u: userId }),
    query(
      `SELECT gx.genre_id, g.name AS genre_name,
              count(*)::int AS plays,
              round(sum(h.listened_sec) / 60.0, 1) AS minutes
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       JOIN LATERAL (
         SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1
       ) gx ON true
       JOIN genres g ON g.genre_id = gx.genre_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '30 days' AND s.content_type = 'music'
       GROUP BY gx.genre_id, g.name
       ORDER BY plays DESC, minutes DESC
       LIMIT 5`,
      { u: userId }
    ),
    query(
      `SELECT a.artist_id, a.name AS artist_name,
              count(*)::int AS plays,
              round(sum(h.listened_sec) / 60.0, 1) AS minutes
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '30 days' AND s.content_type = 'music'
       GROUP BY a.artist_id, a.name
       ORDER BY plays DESC, minutes DESC
       LIMIT 5`,
      { u: userId }
    ),
    query(
      `SELECT DISTINCT ON (day)
              (m.calculated_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::date AS day,
              m.detected_mood AS mood,
              m.mood_score
       FROM mood_scores m
       JOIN users u ON u.user_id = m.user_id
       WHERE m.user_id = @u AND m.calculated_at >= now() - interval '30 days'
       ORDER BY day DESC, m.calculated_at DESC`,
      { u: userId }
    ),
    query(
      `SELECT EXTRACT(HOUR FROM h.played_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS hour,
              count(*)::int AS plays,
              round(avg(f.energy), 3) AS avg_energy
       FROM listening_history h
       JOIN users u ON u.user_id = h.user_id
       JOIN songs s ON s.song_id = h.song_id
       LEFT JOIN song_features f ON f.song_id = s.song_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '30 days' AND s.content_type = 'music'
       GROUP BY hour
       ORDER BY hour ASC`,
      { u: userId }
    ),
  ]);

  const m = metricRows[0] ?? {
    plays_30d: 0, minutes_30d: 0, active_days: 0, distinct_artists: 0, distinct_genres: 0,
    skip_rate: 0, completion_rate: 0, replay_rate: 0, night_share: 0, avg_energy: null,
    avg_tempo: null, exploration_score: 0, focus_sessions: 0,
  };

  res.json({
    window_days: 30,
    summary: {
      plays: Number(m.plays_30d || 0),
      minutes: Number(m.minutes_30d || 0),
      active_days: Number(m.active_days || 0),
      distinct_artists: Number(m.distinct_artists || 0),
      distinct_genres: Number(m.distinct_genres || 0),
      skip_rate: Number(m.skip_rate || 0),
      completion_rate: Number(m.completion_rate || 0),
      replay_rate: Number(m.replay_rate || 0),
      exploration_score: Number(m.exploration_score || 0),
      avg_energy: m.avg_energy != null ? Number(m.avg_energy) : null,
      avg_tempo: m.avg_tempo != null ? Number(m.avg_tempo) : null,
      focus_sessions: Number(m.focus_sessions || 0),
    },
    top_genres: topGenres,
    top_artists: topArtists,
    mood_map: moodMap,
    time_of_day_curve: hourCurve,
  });
}));

// GET /api/profile/styles -> compute, persist & return non-hidden listening styles
profileStatsRouter.get('/styles', wrap(async (req, res) => {
  const userId = req.user.id;
  if (!(await learningPolicy(userId)).learning) return res.json({ styles: [], hidden_count: 0 });
  const [[metrics], existingRows] = await Promise.all([
    query('SELECT * FROM user_music_metrics(@u)', { u: userId }),
    query('SELECT style_key, hidden FROM user_styles WHERE user_id = @u', { u: userId }),
  ]);

  const hiddenSet = new Set(existingRows.filter((r) => r.hidden).map((r) => r.style_key));
  const computed = computeListeningStyles(metrics);

  for (const st of computed) {
    await query(
      `INSERT INTO user_styles (user_id, style_key, score, evidence, hidden, computed_at)
       VALUES (@u, @k, @s, @ev::jsonb, false, now())
       ON CONFLICT (user_id, style_key) DO UPDATE SET
         score = EXCLUDED.score,
         evidence = EXCLUDED.evidence,
         computed_at = now()`,
      { u: userId, k: st.style_key, s: st.score, ev: JSON.stringify(st.evidence) }
    );
  }

  const visible = computed.filter((st) => !hiddenSet.has(st.style_key));
  res.json({
    styles: visible,
    hidden_count: computed.length - visible.length,
  });
}));

const hideSchema = z.object({ hidden: z.boolean().default(true) });

// PUT /api/profile/styles/:key/hide -> "This is not me"
profileStatsRouter.put('/styles/:key/hide', wrap(async (req, res) => {
  const key = req.params.key;
  if (!STYLE_KEYS.includes(key)) {
    throw new HttpError(400, `style key must be one of: ${STYLE_KEYS.join(', ')}`);
  }
  const parsed = hideSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'hidden must be a boolean');

  await query(
    `INSERT INTO user_styles (user_id, style_key, score, evidence, hidden, computed_at)
     VALUES (@u, @k, 0, '{}'::jsonb, @h, now())
     ON CONFLICT (user_id, style_key) DO UPDATE SET hidden = @h, computed_at = now()`,
    { u: req.user.id, k: key, h: parsed.data.hidden }
  );

  res.json({ ok: true, style_key: key, hidden: parsed.data.hidden });
}));

// GET /api/profile/weekly-insight -> warm 7-day recap card
profileStatsRouter.get('/weekly-insight', wrap(async (req, res) => {
  const userId = req.user.id;
  const [[wk], [topDay]] = await Promise.all([
    query(
      `SELECT count(*)::int AS plays,
              round(COALESCE(sum(h.listened_sec), 0) / 60.0, 1) AS minutes,
              count(DISTINCT s.artist_id)::int AS artists
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '7 days'`,
      { u: userId }
    ),
    query(
      `SELECT trim(to_char(h.played_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'), 'Day')) AS weekday,
              count(*)::int AS plays
       FROM listening_history h
       JOIN users u ON u.user_id = h.user_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '7 days'
       GROUP BY weekday
       ORDER BY plays DESC LIMIT 1`,
      { u: userId }
    ),
  ]);

  const plays = Number(wk?.plays || 0);
  const minutes = Number(wk?.minutes || 0);
  const artists = Number(wk?.artists || 0);
  const headline = plays === 0
    ? 'Start listening this week to unlock your weekly insight.'
    : `You listened for ${Math.round(minutes)} minutes across ${artists} artist${artists === 1 ? '' : 's'}${topDay ? `, peaking on ${topDay.weekday}` : ''}.`;

  res.json({ plays, minutes, distinct_artists: artists, top_weekday: topDay?.weekday ?? null, headline });
}));

/* ------------------------------------------------------------ Song Journal */
const journalCreateSchema = z.object({
  song_id: z.string().trim().min(1, 'song_id is required').max(100),
  note: z.string().trim().min(1, 'note cannot be empty').max(200, 'note must be 200 characters or fewer'),
  mood: z.enum(['happy', 'calm', 'sad', 'energetic', 'stressed']).nullable().optional(),
});

export const journalRouter = Router();

journalRouter.get('/', wrap(async (req, res) => {
  const limit = clamp(Number.parseInt(req.query.limit || '50', 10) || 50, 1, 100);
  const songId = req.query.song_id ? String(req.query.song_id) : null;
  const rows = await query(
    `SELECT j.note_id, j.song_id, j.note, j.mood, j.created_at,
            s.title AS song_title, a.name AS artist_name, al.cover_url
     FROM song_journal j
     JOIN songs s ON s.song_id = j.song_id
     JOIN artists a ON a.artist_id = s.artist_id
     LEFT JOIN albums al ON al.album_id = s.album_id
     WHERE j.user_id = @u AND (@sid::text IS NULL OR j.song_id = @sid::text)
     ORDER BY j.created_at DESC
     LIMIT @lim`,
    { u: req.user.id, sid: songId, lim: limit }
  );
  res.json({ count: rows.length, notes: rows });
}));

journalRouter.post('/', wrap(async (req, res) => {
  const parsed = journalCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { song_id, note, mood = null } = parsed.data;
  const [song] = await query('SELECT song_id FROM songs WHERE song_id = @s', { s: song_id });
  if (!song) throw new HttpError(404, 'Song not found');

  const noteId = newId('jrn');
  const [row] = await query(
    `INSERT INTO song_journal (note_id, user_id, song_id, note, mood, created_at)
     VALUES (@id, @u, @s, @n, @m, now())
     RETURNING note_id, song_id, note, mood, created_at`,
    { id: noteId, u: req.user.id, s: song_id, n: note, m: mood }
  );
  res.status(201).json(row);
}));

journalRouter.delete('/:id', wrap(async (req, res) => {
  const rows = await query(
    'DELETE FROM song_journal WHERE note_id = @id AND user_id = @u RETURNING note_id',
    { id: req.params.id, u: req.user.id }
  );
  if (!rows.length) throw new HttpError(404, 'Journal note not found');
  res.json({ ok: true, deleted_id: rows[0].note_id });
}));
