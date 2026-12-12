// Phase 3 Task A108: Learned preferences API (GET/PUT/DELETE /api/me/habits)
// + 90-day search text cleanup helper for scripts/nightly.mjs.
import { Router } from 'express';
import { query, withTx } from './db.js';
import { HttpError, wrap } from './util.js';
import { BEHAVIOUR_EVENT_TYPES } from './events.js';
import { invalidateShelfCache } from './shelves.js';

function timeBucketLabel(hour) {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'late night';
}

/**
 * Nightly privacy cleanup: delete search events older than 90 days.
 */
export async function purgeExpiredSearchText(tx = null) {
  const rows = await query(
    `DELETE FROM events
     WHERE event_type = 'search'
       AND created_at < now() - interval '90 days'
     RETURNING event_id`,
    {},
    tx
  );
  return rows.length;
}

export const habitsRouter = Router();

habitsRouter.get('/habits', wrap(async (req, res) => {
  const userId = req.user.id;
  const [prof] = await query(
    'SELECT habit_learning_enabled, show_everything FROM user_profile WHERE user_id = @u',
    { u: userId }
  );
  const enabled = Boolean(prof?.habit_learning_enabled);

  if (!enabled) {
    return res.json({
      habit_learning_enabled: false,
      label: 'Learned preferences',
      findings: [],
      top_languages: [],
      top_genres: [],
      peak_hours: [],
      behaviour_events_count: 0,
      dislikes_count: 0,
    });
  }

  const [langs, genres, hours, evCnt, dslCnt] = await Promise.all([
    query(
      `SELECT language, weight, play_count
       FROM user_language_profile
       WHERE user_id = @u
       ORDER BY weight DESC LIMIT 4`,
      { u: userId }
    ),
    query(
      `SELECT g.name, t.affinity_score
       FROM user_taste_profile t
       JOIN genres g ON g.genre_id = t.genre_id
       WHERE t.user_id = @u
       ORDER BY t.affinity_score DESC LIMIT 4`,
      { u: userId }
    ),
    query(
      `SELECT hour_of_day, COUNT(*)::int AS cnt
       FROM events
       WHERE user_id = @u AND hour_of_day IS NOT NULL
         AND event_type = ANY(@types::text[])
       GROUP BY hour_of_day
       ORDER BY cnt DESC LIMIT 3`,
      { u: userId, types: BEHAVIOUR_EVENT_TYPES }
    ),
    query(
      `SELECT COUNT(*)::int AS cnt FROM events
       WHERE user_id = @u AND event_type = ANY(@types::text[])`,
      { u: userId, types: BEHAVIOUR_EVENT_TYPES }
    ),
    query(
      `SELECT COUNT(*)::int AS cnt FROM user_dislikes
       WHERE user_id = @u AND expires_at > now()`,
      { u: userId }
    ),
  ]);

  const findings = [];
  if (langs.length) {
    const names = langs.slice(0, 2).map((l) => l.language[0].toUpperCase() + l.language.slice(1));
    findings.push(`Your recent listening leans toward ${names.join(' and ')} music.`);
  }
  if (genres.length) {
    const gNames = genres.slice(0, 2).map((g) => g.name);
    findings.push(`You tend to enjoy ${gNames.join(' and ')}.`);
  }
  if (hours.length) {
    const topH = Number(hours[0].hour_of_day);
    findings.push(`You most often browse and tap songs during the ${timeBucketLabel(topH)} (around ${String(topH).padStart(2, '0')}:00).`);
  }
  if (Number(dslCnt[0]?.cnt || 0) > 0) {
    findings.push(`We are temporarily showing fewer tracks from ${dslCnt[0].cnt} recently skipped or scrolled-past style(s).`);
  }
  if (!findings.length) {
    findings.push('Learned preferences are on. Listen, tap, or skip a few songs to see your patterns here.');
  }

  res.json({
    habit_learning_enabled: true,
    label: 'Learned preferences',
    findings,
    top_languages: langs,
    top_genres: genres,
    peak_hours: hours.map((h) => Number(h.hour_of_day)),
    behaviour_events_count: Number(evCnt[0]?.cnt || 0),
    dislikes_count: Number(dslCnt[0]?.cnt || 0),
  });
}));

habitsRouter.put('/habits', wrap(async (req, res) => {
  const { enabled } = req.body || {};
  if (typeof enabled !== 'boolean') {
    throw new HttpError(400, 'enabled must be a boolean');
  }
  await query(
    `INSERT INTO user_profile (user_id, habit_learning_enabled)
     VALUES (@u, @en)
     ON CONFLICT (user_id) DO UPDATE SET habit_learning_enabled = EXCLUDED.habit_learning_enabled`,
    { u: req.user.id, en: enabled }
  );
  res.json({ ok: true, habit_learning_enabled: enabled });
}));

habitsRouter.delete('/habits', wrap(async (req, res) => {
  const userId = req.user.id;
  const [delEv, delDsl, delLang] = await withTx(async tx => {
    await query('UPDATE user_profile SET habit_learning_enabled=false WHERE user_id=@u', {u:userId}, tx);
    const counts = [];
    for (const table of ['events','user_dislikes','user_language_profile','user_intent_log','next_decisions','user_styles','implicit_signals','feed_sessions','user_mood_weights']) {
      counts.push(await query('DELETE FROM '+table+' WHERE user_id=@u RETURNING 1', {u:userId}, tx));
    }
    await query('DELETE FROM transition_counts WHERE scope=@u', {u:userId}, tx);
    return counts;
  });
  invalidateShelfCache(userId);
  res.json({
    ok: true,
    deleted_events: delEv.length,
    deleted_dislikes: delDsl.length,
    deleted_language_rows: delLang.length,
  });
}));
