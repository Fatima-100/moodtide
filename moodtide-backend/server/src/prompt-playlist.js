import { resolveUserCountry, safetyResponse } from './support-routing.js';
// Natural-Language Prompt-to-Playlist (task A74) & On-Device Voice Mood Check-In (task A75):
//   POST /api/playlists/from-prompt   -> "rainy evening in Lahore, calm ghazals" -> 12-song playable mix (Free: 3/day)
//   POST /api/mood/voice-checkin      -> on-device transcript -> crisis check -> proposed mood + reasons (zero raw audio)
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, newId, wrap } from './util.js';
import { checkAndCount } from './plans.js';
import { MOOD_COORDINATES } from './engine.js';
import { parsePlaylistPrompt, scoreFreeText } from './ai-provider.js';
import { score4DToMood } from './mood-conversation.js';

const promptSchema = z.object({
  prompt: z.string().trim().min(3, 'Describe the moment in at least 3 characters').max(200),
  limit: z.number().int().min(5).max(20).optional().default(12),
  save_as_playlist: z.boolean().optional().default(false),
  country: z.string().trim().max(8).optional(),
});

const voiceSchema = z.object({
  transcript: z.string().trim().min(2, 'transcript is required').max(300),
  country: z.string().trim().max(8).optional(),
});

export const promptPlaylistRouter = Router();
export const voiceCheckinRouter = Router();

// A74: POST /api/playlists/from-prompt
promptPlaylistRouter.post('/from-prompt', wrap(async (req, res) => {
  const parsedBody = promptSchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    throw new HttpError(400, parsedBody.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { prompt, limit, save_as_playlist, country } = parsedBody.data;
  const userId = req.user.id;

  const [uLoc] = await query('SELECT tz, region_pref FROM users WHERE user_id = @u', { u: userId });
  const targetCountry = resolveUserCountry(country, uLoc);

  // Parse intent outside transaction (may call optional free-tier LLM with 3s fallback)
  const safety = safetyResponse({ text: prompt, country: targetCountry });
  if (safety) return res.json(safety);
  const intent = await parsePlaylistPrompt(prompt,false);
  const targetCoord = MOOD_COORDINATES[intent.target_mood] ?? MOOD_COORDINATES.calm;

  const out = await withTx(async (tx) => {
    const usage = await checkAndCount(tx, userId, 'prompt_playlists');

    const genrePatterns = (intent.genres || []).map((g) => `%${g}%`);
    const songs = await query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, s.popularity,
              a.artist_id, a.name AS artist_name, al.cover_url,
              f.energy, f.happiness, f.tempo,
              gx.genre_id, gx.genre_name
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       LEFT JOIN song_features f ON f.song_id = s.song_id
       LEFT JOIN LATERAL (
         SELECT g.genre_id, g.name AS genre_name
         FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
         WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1
       ) gx ON true
       WHERE s.is_active = true
         AND s.content_type = @ct
       ORDER BY
         (CASE WHEN @reg <> 'all' AND s.region = @reg THEN 2.0 ELSE 0.0 END
          + CASE WHEN cardinality(@gp::text[]) > 0 AND gx.genre_name ILIKE ANY(@gp::text[]) THEN 2.5 ELSE 0.0 END
          - COALESCE(ABS(f.energy - @te::numeric), 0.3) * 2.0
          - COALESCE(ABS(f.happiness - @th::numeric), 0.3) * 1.2
          + (s.popularity / 100.0) * 0.5) DESC,
         s.song_id ASC
       LIMIT @lim`,
      {
        ct: intent.content_type,
        reg: intent.region,
        gp: genrePatterns,
        te: intent.target_energy,
        th: targetCoord.happiness,
        lim: limit,
      },
      tx
    );

    let savedPlaylistId = null;
    if (save_as_playlist && songs.length > 0) {
      savedPlaylistId = newId('pl');
      await query(
        `INSERT INTO playlists (playlist_id, user_id, name, description, playlist_type, target_mood, created_at)
         VALUES (@id, @u, @n, @d, 'normal', @m, now())`,
        { id: savedPlaylistId, u: userId, n: intent.title, d: `Generated from: "${prompt}"`, m: intent.target_mood }, tx
      );
      for (let i = 0; i < songs.length; i++) {
        await query(
          `INSERT INTO playlist_songs (playlist_id, song_id, "position", added_at)
           VALUES (@p, @s, @pos, now()) ON CONFLICT DO NOTHING`,
          { p: savedPlaylistId, s: songs[i].song_id, pos: i + 1 }, tx
        );
      }
      await audit(tx, userId, 'playlists', savedPlaylistId, 'INSERT', null, { prompt_playlist: true, songs: songs.length });
    }

    return {
      title: intent.title,
      parsed_intent: intent,
      ai_assisted: intent.ai_assisted,
      playlist_id: savedPlaylistId,
      usage,
      songs,
    };
  });

  res.status(201).json(out);
}));

// A75: POST /api/mood/voice-checkin (accepts on-device transcribed text only; zero raw audio stored)
voiceCheckinRouter.post('/voice-checkin', wrap(async (req, res) => {
  const parsedBody = voiceSchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    throw new HttpError(400, parsedBody.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { transcript, country } = parsedBody.data;
  const [uLoc] = await query('SELECT tz, region_pref FROM users WHERE user_id = @u', { u: req.user.id });
  const targetCountry = resolveUserCountry(country, uLoc);
  const safety = safetyResponse({ text: transcript, country: targetCountry });
  if (safety) return res.json({...safety,proposed_mood:null});
  const scored = await scoreFreeText(transcript,false);

  if (scored.safety_triggered) {
    // Safety path: never log to analytics
    return res.json({ ...safetyResponse({ safety: 'unsafe', country: targetCountry }), proposed_mood: null });
  }

  const [weights] = await query(
    'SELECT pleasantness, arousal, stress, social FROM user_mood_weights WHERE user_id = @u',
    { u: req.user.id }
  );
  const mapped = score4DToMood(scored, weights || {});

  res.json({
    safety_triggered: false,
    proposed_mood: mapped.mood,
    confidence: mapped.confidence,
    ai_assisted: scored.ai_assisted,
    reasons: [scored.ai_assisted ? 'Inferred from your voice note (AI-assisted)' : 'Inferred from your voice note'],
    vector: {
      pleasantness: scored.pleasantness,
      arousal: scored.arousal,
      stress: scored.stress,
      social: scored.social,
    },
  });
}));
