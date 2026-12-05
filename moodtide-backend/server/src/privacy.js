// Privacy & Data Control Center API (task A81):
//   GET    /api/privacy/overview  -> see all inferred traits, styles, context rules, counts, toggles
//   PUT    /api/privacy/settings  -> toggle personalisation & privacy flags (enforces under-18 gate)
//   GET    /api/privacy/export    -> download complete JSON archive of user's data
//   DELETE /api/privacy/account   -> password-confirmed full cascade account deletion
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, wrap } from './util.js';
import { PROFILE_VISIBILITIES } from './onboarding-rules.js';

const privacySettingsSchema = z.object({
  history_paused: z.boolean().optional(),
  personalise_with_status: z.boolean().optional(),
  prayer_aware: z.boolean().optional(),
  profile_visibility: z.enum(PROFILE_VISIBILITIES).optional(),
  keep_raw_answers: z.boolean().optional(),
  use_for_calmer_music: z.boolean().optional(),
});

const deleteAccountSchema = z.object({
  password: z.string().min(1, 'password is required to delete your account'),
});

export const privacyRouter = Router();

privacyRouter.get('/overview', wrap(async (req, res) => {
  const userId = req.user.id;
  const [[prof], [wbConsent], styles, contextRules, traits, [counts]] = await Promise.all([
    query(
      `SELECT age_band, history_paused, personalise_with_status, prayer_aware,
              profile_visibility, autoplay_enabled, autoplay_library_only
       FROM user_profile WHERE user_id = @u`,
      { u: userId }
    ),
    query('SELECT keep_raw_answers, use_for_calmer_music, age_18_confirmed FROM wellbeing_consent WHERE user_id = @u', { u: userId }),
    query('SELECT style_key, score, hidden, computed_at FROM user_styles WHERE user_id = @u ORDER BY score DESC', { u: userId }),
    query('SELECT context_name, weight, suppressed_until, confirmed_count, rejected_count FROM user_context_rules WHERE user_id = @u', { u: userId }),
    query('SELECT trait_key, value, updated_at FROM user_traits WHERE user_id = @u', { u: userId }),
    query(
      `SELECT (SELECT count(*)::int FROM listening_history WHERE user_id = @u) AS history_count,
              (SELECT count(*)::int FROM question_sessions WHERE user_id = @u) AS conversation_count,
              (SELECT count(*)::int FROM song_journal WHERE user_id = @u) AS journal_count,
              (SELECT count(*)::int FROM wellbeing_checks WHERE user_id = @u) AS wellbeing_count`,
      { u: userId }
    ),
  ]);

  res.json({
    is_under_18: prof?.age_band === 'under_18',
    settings: {
      history_paused: prof?.history_paused ?? false,
      personalise_with_status: prof?.personalise_with_status ?? false,
      prayer_aware: prof?.prayer_aware ?? false,
      profile_visibility: prof?.profile_visibility ?? 'friends_only',
      autoplay_enabled: prof?.autoplay_enabled ?? true,
      autoplay_library_only: prof?.autoplay_library_only ?? false,
      keep_raw_answers: wbConsent?.keep_raw_answers ?? false,
      use_for_calmer_music: wbConsent?.use_for_calmer_music ?? false,
    },
    counts: counts ?? { history_count: 0, conversation_count: 0, journal_count: 0, wellbeing_count: 0 },
    inferred: { styles, context_rules: contextRules, traits },
  });
}));

privacyRouter.put('/settings', wrap(async (req, res) => {
  const parsed = privacySettingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const d = parsed.data;
  const [cur] = await query('SELECT * FROM user_profile WHERE user_id = @u', { u: userId });
  const isUnder18 = cur?.age_band === 'under_18';

  const historyPaused = d.history_paused ?? cur?.history_paused ?? false;
  const personaliseStatus = isUnder18 ? false : (d.personalise_with_status ?? cur?.personalise_with_status ?? false);
  const prayerAware = d.prayer_aware ?? cur?.prayer_aware ?? false;
  const visibility = isUnder18 ? 'friends_only' : (d.profile_visibility ?? cur?.profile_visibility ?? 'friends_only');

  await query(
    `INSERT INTO user_profile (user_id, history_paused, personalise_with_status, prayer_aware, profile_visibility, updated_at)
     VALUES (@u, @hp, @ps, @pa, @vis, now())
     ON CONFLICT (user_id) DO UPDATE SET
       history_paused = EXCLUDED.history_paused,
       personalise_with_status = EXCLUDED.personalise_with_status,
       prayer_aware = EXCLUDED.prayer_aware,
       profile_visibility = EXCLUDED.profile_visibility,
       updated_at = now()`,
    { u: userId, hp: historyPaused, ps: personaliseStatus, pa: prayerAware, vis: visibility }
  );

  if (d.keep_raw_answers !== undefined || d.use_for_calmer_music !== undefined) {
    await query(
      `UPDATE wellbeing_consent
       SET keep_raw_answers = COALESCE(@raw, keep_raw_answers),
           use_for_calmer_music = COALESCE(@calm, use_for_calmer_music),
           updated_at = now()
       WHERE user_id = @u`,
      { raw: d.keep_raw_answers ?? null, calm: d.use_for_calmer_music ?? null, u: userId }
    );
  }

  res.json({
    ok: true,
    under_18_enforced: isUnder18,
    settings: {
      history_paused: historyPaused,
      personalise_with_status: personaliseStatus,
      prayer_aware: prayerAware,
      profile_visibility: visibility,
    },
  });
}));

privacyRouter.get('/export', wrap(async (req, res) => {
  const userId = req.user.id;
  const [[user], [profile], history, playlists, journal, conversations, wellbeing] = await Promise.all([
    query('SELECT user_id, username, email, tz, region_pref, created_at FROM users WHERE user_id = @u', { u: userId }),
    query('SELECT * FROM user_profile WHERE user_id = @u', { u: userId }),
    query('SELECT history_id, song_id, played_at, listened_sec, completed, source, source_context, mood_at_play FROM listening_history WHERE user_id = @u ORDER BY played_at DESC LIMIT 1000', { u: userId }),
    query('SELECT playlist_id, name, description, playlist_type, created_at FROM playlists WHERE user_id = @u ORDER BY created_at DESC', { u: userId }),
    query('SELECT note_id, song_id, note, mood, created_at FROM song_journal WHERE user_id = @u ORDER BY created_at DESC', { u: userId }),
    query('SELECT session_id, started_at, completed_at, inferred_mood, confidence, confirmed, corrected_mood FROM question_sessions WHERE user_id = @u ORDER BY started_at DESC', { u: userId }),
    query('SELECT check_id, level, score, band, raw_answers, created_at FROM wellbeing_checks WHERE user_id = @u ORDER BY created_at DESC', { u: userId }),
  ]);

  res.json({
    exported_at: new Date().toISOString(),
    account: user ?? null,
    profile: profile ?? null,
    listening_history: history,
    playlists,
    song_journal: journal,
    mood_conversations: conversations,
    wellbeing_checks: wellbeing,
  });
}));

privacyRouter.delete('/account', wrap(async (req, res) => {
  const parsed = deleteAccountSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'password is required to delete your account');

  const [u] = await query('SELECT user_id, password_hash FROM users WHERE user_id = @u', { u: req.user.id });
  if (!u || !bcrypt.compareSync(parsed.data.password, u.password_hash)) {
    throw new HttpError(401, 'Invalid password');
  }

  // ON DELETE CASCADE cleans up profile, sessions, history, playlists, journal, conversations, wellbeing, etc.
  await query('DELETE FROM users WHERE user_id = @u', { u: req.user.id });
  res.json({ ok: true, deleted: true });
}));
