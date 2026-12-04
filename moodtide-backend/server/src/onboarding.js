// Onboarding endpoints (tasks A31, A52, A53):
//   GET  /api/onboarding          -> Phase 1 + Phase 2 onboarding status
//   POST /api/onboarding          -> Phase 1 single-step onboarding (kept 100% backward-compatible)
//   POST /api/onboarding/taste    -> Phase 2 Step 3: languages, genres, seed artists, purposes, listen_times, adventurousness
//   GET  /api/onboarding/mix      -> Phase 2 Step 4: 12 curated starter songs matching user's taste
//   POST /api/onboarding/complete -> Phase 2 Step 4 finish: seed 3 loved songs + generate first suggestion batch
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, newId, wrap } from './util.js';
import * as engine from './engine.js';
import {
  LANGUAGES,
  LISTENING_TIMES,
  PURPOSES,
  AFFINITY_CHOSEN,
  AFFINITY_SEED_ARTIST,
  AFFINITY_OTHER,
  regionFromLanguages,
  exploreRateFromAdventurousness,
} from './onboarding-rules.js';

const unique = (a) => [...new Set(a)];

const legacyBodySchema = z.object({
  languages: z.array(z.enum(LANGUAGES)).max(LANGUAGES.length).default([]).transform(unique),
  genres: z.array(z.string().trim().min(1).max(100)).max(30).default([]).transform(unique),
  listening_times: z.array(z.enum(LISTENING_TIMES)).max(LISTENING_TIMES.length).default([]).transform(unique),
}).refine((v) => v.languages.length + v.genres.length > 0, { message: 'choose at least one language or one genre' });

const tasteStepSchema = z.object({
  languages: z.array(z.enum(LANGUAGES)).min(1, 'choose at least one language').max(LANGUAGES.length).transform(unique),
  genres: z.array(z.string().trim().min(1).max(100)).min(1, 'choose at least one genre').max(30).transform(unique),
  artist_ids: z.array(z.string().trim().min(1).max(100)).max(5, 'choose at most 5 favourite artists').default([]).transform(unique),
  purposes: z.array(z.enum(PURPOSES)).max(PURPOSES.length).default([]).transform(unique),
  listen_times: z.array(z.enum(LISTENING_TIMES)).max(LISTENING_TIMES.length).default([]).transform(unique),
  adventurousness: z.number().min(0).max(1).default(0.5),
});

const completeStepSchema = z.object({
  loved_song_ids: z.array(z.string().trim().min(1).max(100)).max(5, 'pick up to 5 songs').default([]).transform(unique),
});

export const onboardingRouter = Router();

onboardingRouter.get('/', wrap(async (req, res) => {
  const [row] = await query('SELECT languages, genres, listening_times, completed_at FROM user_onboarding WHERE user_id = @u', { u: req.user.id });
  if (row) return res.json({ completed: true, ...row });
  const [prof] = await query('SELECT onboarding_step FROM user_profile WHERE user_id = @u', { u: req.user.id });
  if (prof && prof.onboarding_step >= 4) return res.json({ completed: true, onboarding_step: prof.onboarding_step });
  res.json({ completed: false });
}));

// Phase 1 single-step endpoint (preserved for full backward compatibility)
onboardingRouter.post('/', wrap(async (req, res) => {
  const parsed = legacyBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { languages, genres, listening_times } = parsed.data;

  if (genres.length) {
    const found = new Set((await query('SELECT genre_id FROM genres WHERE genre_id = ANY(@ids)', { ids: genres })).map((g) => g.genre_id));
    const unknown = genres.filter((g) => !found.has(g));
    if (unknown.length) throw new HttpError(400, `genres: unknown genre id ${unknown.join(', ')}. Use the ids from GET /api/genres`);
  }
  const region = regionFromLanguages(languages);

  const out = await withTx(async (tx) => {
    await query(
      `INSERT INTO user_onboarding (user_id, languages, genres, listening_times, completed_at, updated_at)
       VALUES (@u, @l, @g, @t, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET languages = EXCLUDED.languages, genres = EXCLUDED.genres,
                                           listening_times = EXCLUDED.listening_times, updated_at = now()`,
      { u: req.user.id, l: languages, g: genres, t: listening_times }, tx);

    if (region) await query('UPDATE Users SET region_pref = @r WHERE user_id = @u', { r: region, u: req.user.id }, tx);

    const seeded = await query(
      `INSERT INTO user_taste_profile (user_id, genre_id, affinity_score, play_count, updated_at)
       SELECT @u::text, g.genre_id, CASE WHEN g.genre_id = ANY(@chosen) THEN @hi::numeric ELSE @lo::numeric END, 0, now()
       FROM genres g
       WHERE left(g.genre_id, 8) <> 'gen_isl_' OR g.genre_id = ANY(@chosen)
       ON CONFLICT (user_id, genre_id) DO UPDATE SET affinity_score = EXCLUDED.affinity_score, updated_at = now()
       WHERE user_taste_profile.play_count = 0
       RETURNING genre_id`,
      { u: req.user.id, chosen: genres, hi: AFFINITY_CHOSEN, lo: AFFINITY_OTHER }, tx);

    await audit(tx, req.user.id, 'Users', req.user.id, 'UPDATE', null, { onboarding: { languages, genres, listening_times, region } });

    const batchId = await engine.generateSuggestions(req.user.id, tx);
    const [u] = await query('SELECT region_pref FROM Users WHERE user_id = @u', { u: req.user.id }, tx);
    return { batch_id: batchId, region: u.region_pref, genres, taste_rows_seeded: seeded.length };
  });
  res.status(201).json(out);
}));

// A52 & A53: Phase 2 Step 3 — Rich Taste & Cold-Start Seeding
onboardingRouter.post('/taste', wrap(async (req, res) => {
  const parsed = tasteStepSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { languages, genres, artist_ids, purposes, listen_times, adventurousness } = parsed.data;

  // Validate genres
  const foundGenres = new Set((await query('SELECT genre_id FROM genres WHERE genre_id = ANY(@ids)', { ids: genres })).map((g) => g.genre_id));
  const unknownGenres = genres.filter((g) => !foundGenres.has(g));
  if (unknownGenres.length) throw new HttpError(400, `genres: unknown genre id ${unknownGenres.join(', ')}`);

  // Validate seed artists
  if (artist_ids.length) {
    const foundArtists = new Set((await query('SELECT artist_id FROM artists WHERE artist_id = ANY(@ids)', { ids: artist_ids })).map((a) => a.artist_id));
    const unknownArtists = artist_ids.filter((a) => !foundArtists.has(a));
    if (unknownArtists.length) throw new HttpError(400, `artist_ids: unknown artist id ${unknownArtists.join(', ')}`);
  }

  const region = regionFromLanguages(languages);
  const exploreRate = exploreRateFromAdventurousness(adventurousness);

  const out = await withTx(async (tx) => {
    // 1. Save in user_profile and keep user_onboarding in sync
    await query(
      `INSERT INTO user_profile (user_id, languages, purposes, listen_times, adventurousness, onboarding_step, updated_at)
       VALUES (@u, @l, @p, @t, @adv, 3, now())
       ON CONFLICT (user_id) DO UPDATE SET
         languages = EXCLUDED.languages,
         purposes = EXCLUDED.purposes,
         listen_times = EXCLUDED.listen_times,
         adventurousness = EXCLUDED.adventurousness,
         onboarding_step = GREATEST(user_profile.onboarding_step, 3),
         updated_at = now()`,
      { u: req.user.id, l: languages, p: purposes, t: listen_times, adv: adventurousness }, tx
    );

    await query(
      `INSERT INTO user_onboarding (user_id, languages, genres, listening_times, completed_at, updated_at)
       VALUES (@u, @l, @g, @t, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET
         languages = EXCLUDED.languages,
         genres = EXCLUDED.genres,
         listening_times = EXCLUDED.listening_times,
         updated_at = now()`,
      { u: req.user.id, l: languages, g: genres, t: listen_times }, tx
    );

    if (region) {
      await query('UPDATE users SET region_pref = @r, explore_rate = @er WHERE user_id = @u', { r: region, er: exploreRate, u: req.user.id }, tx);
    } else {
      await query('UPDATE users SET explore_rate = @er WHERE user_id = @u', { er: exploreRate, u: req.user.id }, tx);
    }

    // 2. Replace seed artists & seed artist affinity (4.5, never overwriting real play history)
    await query('DELETE FROM user_seed_artists WHERE user_id = @u', { u: req.user.id }, tx);
    let artistGenres = [];
    if (artist_ids.length) {
      await query(
        `INSERT INTO user_seed_artists (user_id, artist_id)
         SELECT @u::text, unnest(@aids::text[])
         ON CONFLICT DO NOTHING`,
        { u: req.user.id, aids: artist_ids }, tx
      );
      await query(
        `INSERT INTO user_artist_affinity (user_id, artist_id, score, play_count, updated_at)
         SELECT @u::text, unnest(@aids::text[]), @hi::numeric, 0, now()
         ON CONFLICT (user_id, artist_id) DO UPDATE SET score = EXCLUDED.score, updated_at = now()
         WHERE user_artist_affinity.play_count = 0`,
        { u: req.user.id, aids: artist_ids, hi: AFFINITY_SEED_ARTIST }, tx
      );
      artistGenres = (await query(
        `SELECT DISTINCT sg.genre_id
         FROM songs s
         JOIN song_genres sg ON sg.song_id = s.song_id
         WHERE s.artist_id = ANY(@aids)`,
        { aids: artist_ids }, tx
      )).map((r) => r.genre_id);
    }

    // 3. Seed genre affinities: 4.5 for seed-artist genres, 4.0 for chosen genres, 2.5 for other music genres
    const seeded = await query(
      `INSERT INTO user_taste_profile (user_id, genre_id, affinity_score, play_count, updated_at)
       SELECT @u::text, g.genre_id,
              CASE
                WHEN g.genre_id = ANY(@artistGenres) THEN @artistHi::numeric
                WHEN g.genre_id = ANY(@chosen)       THEN @hi::numeric
                ELSE @lo::numeric
              END,
              0, now()
       FROM genres g
       WHERE left(g.genre_id, 8) <> 'gen_isl_' OR g.genre_id = ANY(@chosen) OR g.genre_id = ANY(@artistGenres)
       ON CONFLICT (user_id, genre_id) DO UPDATE SET affinity_score = EXCLUDED.affinity_score, updated_at = now()
       WHERE user_taste_profile.play_count = 0
       RETURNING genre_id`,
      {
        u: req.user.id,
        chosen: genres,
        artistGenres,
        artistHi: AFFINITY_SEED_ARTIST,
        hi: AFFINITY_CHOSEN,
        lo: AFFINITY_OTHER,
      },
      tx
    );

    await audit(tx, req.user.id, 'user_profile', req.user.id, 'UPDATE', null, {
      onboarding_taste: { languages, genres, artist_ids, purposes, listen_times, adventurousness, region, exploreRate },
    });

    return {
      onboarding_step: 3,
      region: region ?? 'all',
      explore_rate: exploreRate,
      taste_rows_seeded: seeded.length,
      seed_artists_saved: artist_ids.length,
    };
  });

  res.status(201).json(out);
}));

// A52: Phase 2 Step 4 — Curated 12-song starter mix for "Pick 3 songs you love"
onboardingRouter.get('/mix', wrap(async (req, res) => {
  const [u] = await query('SELECT region_pref FROM users WHERE user_id = @u', { u: req.user.id });
  const [ob] = await query('SELECT genres FROM user_onboarding WHERE user_id = @u', { u: req.user.id });
  const chosenGenres = ob?.genres ?? [];
  const region = u?.region_pref ?? 'all';

  const songs = await query(
    `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
            s.region, s.content_type, s.popularity,
            a.artist_id, a.name AS artist_name, al.cover_url,
            gx.genre_id, gx.genre_name
     FROM songs s
     JOIN artists a ON a.artist_id = s.artist_id
     LEFT JOIN albums al ON al.album_id = s.album_id
     LEFT JOIN LATERAL (
       SELECT g.genre_id, g.name AS genre_name
       FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
       WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1
     ) gx ON true
     WHERE s.is_active = true AND s.content_type = 'music'
     ORDER BY
       (CASE WHEN gx.genre_id = ANY(@genres) THEN 2 ELSE 0 END
        + CASE WHEN @region <> 'all' AND s.region = @region THEN 1 ELSE 0 END) DESC,
       s.popularity DESC,
       s.song_id ASC
     LIMIT 12`,
    { genres: chosenGenres, region }
  );

  res.json({ count: songs.length, songs });
}));

// A53: Phase 2 Step 4 finish — Seed loved songs & generate first personalized batch
onboardingRouter.post('/complete', wrap(async (req, res) => {
  const parsed = completeStepSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { loved_song_ids } = parsed.data;

  const out = await withTx(async (tx) => {
    let lovedSeeded = 0;
    if (loved_song_ids.length) {
      const songs = await query(
        'SELECT song_id, artist_id FROM songs WHERE song_id = ANY(@ids) AND is_active = true',
        { ids: loved_song_ids }, tx
      );
      for (const s of songs) {
        // Record a 5-star seed rating if the user hasn't rated this song yet
        const [existing] = await query(
          'SELECT rating_id FROM ratings WHERE user_id = @u AND song_id = @s',
          { u: req.user.id, s: s.song_id }, tx
        );
        if (!existing) {
          await query(
            `INSERT INTO ratings (rating_id, user_id, song_id, stars, rated_at)
             VALUES (@id, @u, @s, 5, now())`,
            { id: newId('rat'), u: req.user.id, s: s.song_id }, tx
          );
        }
        // Boost artist affinity for loved songs
        await query(
          `INSERT INTO user_artist_affinity (user_id, artist_id, score, play_count, updated_at)
           VALUES (@u, @a, @hi::numeric, 0, now())
           ON CONFLICT (user_id, artist_id) DO UPDATE SET score = GREATEST(user_artist_affinity.score, @hi::numeric), updated_at = now()`,
          { u: req.user.id, a: s.artist_id, hi: AFFINITY_SEED_ARTIST }, tx
        );
        lovedSeeded++;
      }
    }

    await query(
      `INSERT INTO user_profile (user_id, onboarding_step, updated_at)
       VALUES (@u, 4, now())
       ON CONFLICT (user_id) DO UPDATE SET onboarding_step = 4, updated_at = now()`,
      { u: req.user.id }, tx
    );

    const batchId = await engine.generateSuggestions(req.user.id, tx);
    const [u] = await query('SELECT explore_rate, region_pref FROM users WHERE user_id = @u', { u: req.user.id }, tx);

    await audit(tx, req.user.id, 'user_profile', req.user.id, 'UPDATE', null, {
      onboarding_complete: { loved_songs_seeded: lovedSeeded, batch_id: batchId },
    });

    return {
      onboarding_step: 4,
      batch_id: batchId,
      loved_songs_seeded: lovedSeeded,
      explore_rate: u?.explore_rate ?? 0.2,
      region: u?.region_pref ?? 'all',
    };
  });

  res.status(201).json(out);
}));
