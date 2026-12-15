// User Profile v2 endpoints (task A52):
//   GET  /api/profile                  -> returns rich profile, settings, and seed artists
//   PUT  /api/profile                  -> updates profile fields with Zod validation & under-18 safety gate
//   GET  /api/profile/handle-available -> checks whether a @handle is available (for Sign-Up Step 1)
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, wrap } from './util.js';
import { tryNormalizeTimeZone } from './tz.js';
import {
  AGE_BANDS,
  PROFESSIONS,
  RELATIONSHIP_STATUSES,
  LANGUAGES,
  PURPOSES,
  LISTENING_TIMES,
  PROFILE_VISIBILITIES,
  HANDLE_RE,
  enforceUnder18Rules,
  exploreRateFromAdventurousness,
  isValidHandle,
} from './onboarding-rules.js';

const unique = (a) => [...new Set(a)];

export const profilePatchSchema = z.object({
  handle: z.string().trim().regex(HANDLE_RE, 'handle must be 3-20 letters, numbers, or underscores').transform((s) => s.toLowerCase()).optional(),
  display_name: z.string().trim().min(1).max(60).optional(),
  age_band: z.enum(AGE_BANDS).optional(),
  profession: z.enum(PROFESSIONS).nullable().optional(),
  relationship_status: z.enum(RELATIONSHIP_STATUSES).optional(),
  personalise_with_status: z.boolean().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  languages: z.array(z.enum(LANGUAGES)).max(LANGUAGES.length).transform(unique).optional(),
  purposes: z.array(z.enum(PURPOSES)).max(PURPOSES.length).transform(unique).optional(),
  listen_times: z.array(z.enum(LISTENING_TIMES)).max(LISTENING_TIMES.length).transform(unique).optional(),
  adventurousness: z.number().min(0).max(1).optional(),
  profile_visibility: z.enum(PROFILE_VISIBILITIES).optional(),
  history_paused: z.boolean().optional(),
  autoplay_enabled: z.boolean().optional(),
  autoplay_library_only: z.boolean().optional(),
  prayer_aware: z.boolean().optional(),
  camera_mood_notice_accepted: z.boolean().optional(),
  onboarding_step: z.number().int().min(0).max(4).optional(),
  tz: z.string().max(64).optional(),
});

export const profileRouter = Router();

profileRouter.get('/handle-available', wrap(async (req, res) => {
  const raw = String(req.query.handle || '').trim().toLowerCase();
  if (!isValidHandle(raw)) {
    return res.status(400).json({ error: 'handle must be 3-20 letters, numbers, or underscores', available: false });
  }
  const [existing] = await query(
    'SELECT user_id FROM user_profile WHERE lower(handle) = @h AND user_id <> @u',
    { h: raw, u: req.user.id }
  );
  res.json({ handle: raw, available: !existing });
}));

profileRouter.get('/', wrap(async (req, res) => {
  const [u] = await query(
    `SELECT u.user_id, u.username, u.email, u.tz, u.region_pref, u.explore_rate,
            p.handle, p.display_name, p.age_band, p.profession, p.relationship_status,
            p.personalise_with_status, p.city, p.languages, p.purposes, p.listen_times,
            p.adventurousness, p.profile_visibility, p.history_paused,
            p.autoplay_enabled, p.autoplay_library_only, p.prayer_aware,
            p.camera_mood_notice_accepted, p.onboarding_step, p.updated_at
     FROM users u
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE u.user_id = @u`,
    { u: req.user.id }
  );
  if (!u) throw new HttpError(404, 'User not found');

  const seedArtists = await query(
    `SELECT a.artist_id, a.name, a.country
     FROM user_seed_artists s
     JOIN artists a ON a.artist_id = s.artist_id
     WHERE s.user_id = @u
     ORDER BY s.created_at ASC`,
    { u: req.user.id }
  );

  res.json({
    user_id: u.user_id,
    username: u.username,
    email: u.email,
    tz: u.tz,
    region_pref: u.region_pref,
    explore_rate: u.explore_rate,
    handle: u.handle ?? null,
    display_name: u.display_name ?? u.username,
    age_band: u.age_band ?? null,
    profession: u.profession ?? null,
    relationship_status: u.relationship_status ?? 'prefer_not_to_say',
    personalise_with_status: u.personalise_with_status ?? false,
    city: u.city ?? null,
    languages: u.languages ?? [],
    purposes: u.purposes ?? [],
    listen_times: u.listen_times ?? [],
    adventurousness: u.adventurousness ?? 0.5,
    profile_visibility: u.profile_visibility ?? 'friends_only',
    history_paused: u.history_paused ?? false,
    autoplay_enabled: u.autoplay_enabled ?? true,
    autoplay_library_only: u.autoplay_library_only ?? false,
    prayer_aware: u.prayer_aware ?? false,
    camera_mood_notice_accepted: u.age_band === 'under_18' ? false : (u.camera_mood_notice_accepted ?? false),
    face_mood_eligible: u.age_band !== 'under_18' && Boolean(u.camera_mood_notice_accepted),
    onboarding_step: u.onboarding_step ?? 0,
    is_under_18: u.age_band === 'under_18',
    seed_artists: seedArtists,
    updated_at: u.updated_at ?? null,
  });
}));

profileRouter.put('/', wrap(async (req, res) => {
  const parsed = profilePatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }

  const [current] = await query('SELECT * FROM user_profile WHERE user_id = @u', { u: req.user.id });
  if (current?.age_band === 'under_18' && parsed.data.age_band !== undefined && parsed.data.age_band !== 'under_18') {
    throw new HttpError(403, 'Under-18 protection cannot be lifted by self-edit');
  }
  const effectiveAgeBand = parsed.data.age_band !== undefined ? parsed.data.age_band : current?.age_band;
  const { data: safe, enforced } = enforceUnder18Rules({
    ...parsed.data,
    age_band: effectiveAgeBand,
  });

  const merged = {
    handle: safe.handle !== undefined ? safe.handle : (current?.handle ?? null),
    display_name: safe.display_name !== undefined ? safe.display_name : (current?.display_name ?? null),
    age_band: effectiveAgeBand ?? null,
    profession: safe.profession !== undefined ? safe.profession : (current?.profession ?? null),
    relationship_status: safe.relationship_status !== undefined ? safe.relationship_status : (current?.relationship_status ?? 'prefer_not_to_say'),
    personalise_with_status: safe.personalise_with_status !== undefined ? safe.personalise_with_status : (current?.personalise_with_status ?? false),
    city: safe.city !== undefined ? safe.city : (current?.city ?? null),
    languages: safe.languages !== undefined ? safe.languages : (current?.languages ?? []),
    purposes: safe.purposes !== undefined ? safe.purposes : (current?.purposes ?? []),
    listen_times: safe.listen_times !== undefined ? safe.listen_times : (current?.listen_times ?? []),
    adventurousness: safe.adventurousness !== undefined ? safe.adventurousness : (current?.adventurousness ?? 0.5),
    profile_visibility: safe.profile_visibility !== undefined ? safe.profile_visibility : (current?.profile_visibility ?? 'friends_only'),
    history_paused: safe.history_paused !== undefined ? safe.history_paused : (current?.history_paused ?? false),
    autoplay_enabled: safe.autoplay_enabled !== undefined ? safe.autoplay_enabled : (current?.autoplay_enabled ?? true),
    autoplay_library_only: safe.autoplay_library_only !== undefined ? safe.autoplay_library_only : (current?.autoplay_library_only ?? false),
    prayer_aware: safe.prayer_aware !== undefined ? safe.prayer_aware : (current?.prayer_aware ?? false),
    camera_mood_notice_accepted:
      safe.camera_mood_notice_accepted !== undefined
        ? safe.camera_mood_notice_accepted
        : (current?.camera_mood_notice_accepted ?? false),
    onboarding_step: safe.onboarding_step !== undefined ? safe.onboarding_step : (current?.onboarding_step ?? 0),
  };

  // Re-apply under-18 gate on merged row (in case age_band just became under_18 while old row had status set)
  if (merged.age_band === 'under_18') {
    merged.relationship_status = 'prefer_not_to_say';
    merged.personalise_with_status = false;
    merged.profile_visibility = 'friends_only';
    merged.camera_mood_notice_accepted = false; // FM03: Face Mood DJ off by default for under-18 accounts
  }

  const zone = safe.tz ? await tryNormalizeTimeZone(safe.tz) : null;

  const saved = await withTx(async (tx) => {
    const [row] = await query(
      `INSERT INTO user_profile (
         user_id, handle, display_name, age_band, profession, relationship_status,
         personalise_with_status, city, languages, purposes, listen_times,
         adventurousness, profile_visibility, history_paused, autoplay_enabled,
         autoplay_library_only, prayer_aware, camera_mood_notice_accepted, onboarding_step, updated_at
       ) VALUES (
         @u, @handle, @display_name, @age_band, @profession, @relationship_status,
         @personalise_with_status, @city, @languages, @purposes, @listen_times,
         @adventurousness, @profile_visibility, @history_paused, @autoplay_enabled,
         @autoplay_library_only, @prayer_aware, @camera_mood_notice_accepted, @onboarding_step, now()
       )
       ON CONFLICT (user_id) DO UPDATE SET
         handle = EXCLUDED.handle,
         display_name = EXCLUDED.display_name,
         age_band = EXCLUDED.age_band,
         profession = EXCLUDED.profession,
         relationship_status = EXCLUDED.relationship_status,
         personalise_with_status = EXCLUDED.personalise_with_status,
         city = EXCLUDED.city,
         languages = EXCLUDED.languages,
         purposes = EXCLUDED.purposes,
         listen_times = EXCLUDED.listen_times,
         adventurousness = EXCLUDED.adventurousness,
         profile_visibility = EXCLUDED.profile_visibility,
         history_paused = EXCLUDED.history_paused,
         autoplay_enabled = EXCLUDED.autoplay_enabled,
         autoplay_library_only = EXCLUDED.autoplay_library_only,
         prayer_aware = EXCLUDED.prayer_aware,
         camera_mood_notice_accepted = EXCLUDED.camera_mood_notice_accepted,
         onboarding_step = EXCLUDED.onboarding_step,
         updated_at = now()
       RETURNING *`,
      { u: req.user.id, ...merged },
      tx
    );

    if (zone) {
      await query('UPDATE users SET tz = @z WHERE user_id = @u', { z: zone, u: req.user.id }, tx);
    }
    if (safe.adventurousness !== undefined) {
      const rate = exploreRateFromAdventurousness(safe.adventurousness);
      await query('UPDATE users SET explore_rate = @r WHERE user_id = @u', { r: rate, u: req.user.id }, tx);
    }
    if (merged.age_band === 'under_18') {
      // F04: Make existing public playlists private and lock adult wellbeing consent flags
      await query(
        "UPDATE playlists SET visibility = 'private', slug = NULL WHERE user_id = @u AND visibility = 'public'",
        { u: req.user.id }, tx
      );
      await query(
        'UPDATE wellbeing_consent SET age_18_confirmed = false, external_processing = false WHERE user_id = @u',
        { u: req.user.id }, tx
      );
    }

    await audit(tx, req.user.id, 'user_profile', req.user.id, 'UPDATE', null, {
      fields: Object.keys(parsed.data),
      under_18_enforced: enforced,
    });
    return row;
  });

  res.json({
    ...saved,
    is_under_18: saved.age_band === 'under_18',
    face_mood_eligible: saved.age_band !== 'under_18' && Boolean(saved.camera_mood_notice_accepted),
    under_18_enforced: enforced,
  });
}));
