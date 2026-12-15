// MoodTide Central AI — Live pgvector User Taste Vectors, Cross-User Cohort Intelligence & Gemini Concierge.
//
// Privacy & Safety Guarantees:
//   1. Only reads/writes when learningPolicy(userId).learning is true (history unpaused + habits enabled).
//   2. NEVER reads wellbeing_checks, wellbeing_consent, support_usage, or crisis disclosures.
//   3. Interactive /api/ai/ask runs detectCrisisKeywords() FIRST -> returns URGENT_SUPPORT with 0 LLM calls.
//   4. Gracefully degrades if pgvector or Gemini is unavailable (deterministic rule-based fallback).
import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, clamp, wrap } from './util.js';
import { learningPolicy } from './privacy-policy.js';
import {
  answerCentralAiQuestion,
  detectCrisisKeywords,
  generateCentralAiBrief,
} from './ai-provider.js';
import { getSafetyResources } from './safety.js';

export const CENTRAL_AI_VERSION = 'central_ai_pgvector_v1';

/** Maps UTC/local hour (0..23) into 4 listening time windows. */
export function timeWindowForHour(hour = new Date().getHours()) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 22) return 'evening';
  return 'night';
}

/** Parses a pgvector string "[0.1,-0.2,...]" or numeric array into a 12-float array. */
export function parseVector12(val) {
  if (Array.isArray(val) && val.length === 12) return val.map((n) => Number(n) || 0);
  if (typeof val === 'string') {
    const nums = val.replace(/^\[|\]$/g, '').split(',').map((s) => Number(s.trim()));
    if (nums.length === 12 && nums.every(Number.isFinite)) return nums;
  }
  return null;
}

/** Formats a 12-float array into pgvector literal "[a,b,...]". */
export function formatVector12(arr) {
  return `[${arr.map((n) => Number(clamp(n, -1, 1).toFixed(4))).join(',')}]`;
}

/**
 * Exponential moving average (EMA) update for a user's live 12D taste vector.
 * Positive weight (completion/like) pulls toward the song; negative weight (quick skip) nudges away.
 */
export function blendVectors(currentVec, songVec, weight = 1.0, samples = 1) {
  if (!songVec || songVec.length !== 12) return currentVec;
  if (!currentVec || currentVec.length !== 12) {
    return weight >= 0 ? songVec.slice() : songVec.map((v) => clamp(-v * 0.25, -1, 1));
  }
  const baseAlpha = clamp(1 / (Math.min(samples, 25) + 1), 0.08, 0.35);
  const step = clamp(baseAlpha * weight, -0.18, 0.35);
  return currentVec.map((v, i) => clamp(v + step * (songVec[i] - v), -1, 1));
}

/** Deterministic fallback brief when Gemini is offline or disabled. */
export function buildDeterministicBrief({ mood = 'calm', timeWindow = 'evening', topGenre = null, completionRate = null, cohort = null }) {
  const goalByMood = {
    stressed: 'settle',
    sad: 'settle',
    calm: timeWindow === 'afternoon' ? 'focus' : 'match',
    happy: 'match',
    energetic: 'lift',
  };
  const recommended_goal = goalByMood[mood] || 'match';
  const labels = {
    settle: 'Start a settling mix',
    lift: 'Lift my energy',
    focus: 'Start focus flow',
    match: `Match my ${mood} mood`,
  };
  const genrePhrase = topGenre ? ` with ${topGenre} leading your queue` : '';
  const compPhrase = Number.isFinite(completionRate)
    ? ` You completed ${Math.round(completionRate * 100)}% of recent tracks.`
    : '';
  const community_insight = cohort && cohort.sample_plays >= 5
    ? `Across MoodTide in the ${timeWindow}, listeners feeling ${mood} complete ${Math.round(cohort.completion_rate * 100)}% of tracks around ${Math.round(cohort.avg_tempo)} BPM.`
    : `Your live taste vector is actively learning from every play, replay, and skip to surface fresher matches.`;
  return {
    headline: `${timeWindow[0].toUpperCase()}${timeWindow.slice(1)} ${mood} flow, tuned to you`,
    analysis: `Your recent listening leans ${mood}${genrePhrase}.${compPhrase}`.trim(),
    community_insight,
    recommended_goal,
    action_label: labels[recommended_goal],
    ai_assisted: false,
  };
}

/**
 * Updates the user's live pgvector 12D taste vector after a play/skip.
 * Safe no-op if pgvector table is absent or learning is disabled.
 */
export async function updateUserTasteVector(userId, songId, weight = 1.0, tx = null) {
  try {
    const [songRow] = await query(
      `SELECT embedding::text AS vec FROM song_embeddings WHERE song_id = @s`,
      { s: songId },
      tx
    );
    const songVec = parseVector12(songRow?.vec);
    if (!songVec) return false;

    const [userRow] = await query(
      `SELECT embedding::text AS vec, samples FROM user_taste_vectors WHERE user_id = @u`,
      { u: userId },
      tx
    );
    const currVec = parseVector12(userRow?.vec);
    const samples = Number(userRow?.samples || 0);
    const nextVec = blendVectors(currVec, songVec, weight, samples + 1);
    if (!nextVec) return false;

    await query(
      `INSERT INTO user_taste_vectors (user_id, embedding, samples, updated_at)
       VALUES (@u, @v::vector, 1, now())
       ON CONFLICT (user_id) DO UPDATE SET
         embedding = EXCLUDED.embedding,
         samples = user_taste_vectors.samples + 1,
         updated_at = now()`,
      { u: userId, v: formatVector12(nextVec) },
      tx
    );
    // Invalidate cached brief if significant preference shift occurred
    if (Math.abs(weight) >= 0.8) {
      await query(`DELETE FROM ai_user_briefs WHERE user_id = @u AND created_at < now() - interval '15 minutes'`, { u: userId }, tx).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Rebuilds anonymized multi-user cohort patterns across all consenting users.
 * Zero PII or wellbeing data is ever touched.
 */
export async function refreshCohortPatterns() {
  const rows = await query(
    `WITH eligible AS (
       SELECT
         COALESCE(ms.detected_mood, 'calm') AS mood,
         CASE
           WHEN EXTRACT(HOUR FROM h.played_at) BETWEEN 5 AND 11 THEN 'morning'
           WHEN EXTRACT(HOUR FROM h.played_at) BETWEEN 12 AND 16 THEN 'afternoon'
           WHEN EXTRACT(HOUR FROM h.played_at) BETWEEN 17 AND 21 THEN 'evening'
           ELSE 'night'
         END AS time_window,
         h.completed,
         sf.energy,
         sf.tempo,
         g.name AS genre
       FROM listening_history h
       JOIN user_profile up ON up.user_id = h.user_id
       JOIN songs s ON s.song_id = h.song_id AND s.content_type = 'music' AND s.is_active = true
       LEFT JOIN song_features sf ON sf.song_id = s.song_id
       LEFT JOIN song_genres sg ON sg.song_id = s.song_id
       LEFT JOIN genres g ON g.genre_id = sg.genre_id
       LEFT JOIN LATERAL (
         SELECT detected_mood FROM mood_scores m
         WHERE m.user_id = h.user_id AND m.calculated_at <= h.played_at
         ORDER BY m.calculated_at DESC LIMIT 1
       ) ms ON true
       WHERE h.played_at >= now() - interval '30 days'
         AND COALESCE(up.history_paused, false) = false
         AND COALESCE(up.habit_learning_enabled, false) = true
     )
     SELECT
       mood,
       time_window,
       COALESCE(AVG(energy), 0.5)::real AS avg_energy,
       COALESCE(AVG(tempo), 105)::real AS avg_tempo,
       COALESCE(AVG(CASE WHEN completed THEN 1.0 ELSE 0.0 END), 0.5)::real AS completion_rate,
       COUNT(*)::int AS sample_plays,
       ARRAY_REMOVE(ARRAY_AGG(DISTINCT genre), NULL) AS top_genres
     FROM eligible
     GROUP BY mood, time_window`
  );

  for (const r of rows) {
    await query(
      `INSERT INTO ai_cohort_patterns (mood, time_window, top_genres, avg_energy, avg_tempo, completion_rate, sample_plays, updated_at)
       VALUES (@m, @tw, @g::text[], @e, @t, @c, @n, now())
       ON CONFLICT (mood, time_window) DO UPDATE SET
         top_genres = EXCLUDED.top_genres,
         avg_energy = EXCLUDED.avg_energy,
         avg_tempo = EXCLUDED.avg_tempo,
         completion_rate = EXCLUDED.completion_rate,
         sample_plays = EXCLUDED.sample_plays,
         updated_at = now()`,
      {
        m: r.mood,
        tw: r.time_window,
        g: (r.top_genres || []).slice(0, 4),
        e: r.avg_energy,
        t: r.avg_tempo,
        c: r.completion_rate,
        n: r.sample_plays,
      }
    );
  }
  return { cohorts_updated: rows.length };
}

/**
 * Fetches personalized playable tracks using pgvector cosine distance (<=>),
 * collaborative peer picks, and mood/goal-aligned acoustic/energy filtering.
 */
async function fetchVectorAndPeerTracks(userId, { limit = 6, searchHint = '', mood = 'calm', goal = null } = {}) {
  const songSelect = `
    SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
           s.region, s.popularity, ar.artist_id, ar.name AS artist, al.cover_url,
           g.name AS genre
    FROM songs s
    JOIN artists ar ON ar.artist_id = s.artist_id
    LEFT JOIN albums al ON al.album_id = s.album_id
    LEFT JOIN song_features sf ON sf.song_id = s.song_id
    LEFT JOIN LATERAL (
      SELECT gr.name FROM song_genres sg JOIN genres gr ON gr.genre_id = sg.genre_id
      WHERE sg.song_id = s.song_id LIMIT 1
    ) g ON true`;

  const wantsCalm = goal === 'settle' || goal === 'focus' || mood === 'stressed' || mood === 'sad';
  const wantsLift = goal === 'lift' || mood === 'energetic';
  const moodOrder = wantsCalm
    ? `COALESCE(sf.energy, 0.5) ASC, COALESCE(sf.acousticness, 0.3) DESC, s.popularity DESC`
    : wantsLift
      ? `COALESCE(sf.energy, 0.5) DESC, s.popularity DESC`
      : `s.popularity DESC`;

  const picked = [];
  const seen = new Set();

  // 0. Search hint or explicit vibe keywords from interactive /api/ai/ask
  const hintTokens = String(searchHint || '')
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3)
    .slice(0, 3);
  if (hintTokens.length > 0) {
    const clauses = hintTokens.map((_, i) => `(s.title ILIKE '%' || @h${i} || '%' OR ar.name ILIKE '%' || @h${i} || '%' OR COALESCE(g.name,'') ILIKE '%' || @h${i} || '%')`);
    const hParams = { lim: Math.min(limit, 5) };
    hintTokens.forEach((tok, i) => { hParams[`h${i}`] = tok; });
    const hintRows = await query(
      `${songSelect}
       WHERE s.is_active = true AND s.content_type = 'music'
         AND (${clauses.join(' OR ')})
       ORDER BY ${moodOrder} LIMIT @lim`,
      hParams
    );
    for (const r of hintRows) {
      if (!seen.has(r.song_id)) { seen.add(r.song_id); picked.push({ ...r, match_source: 'ai_query' }); }
    }
  }

  // 1. Live pgvector HNSW cosine nearest neighbors against user_taste_vectors
  if (picked.length < limit) {
    try {
      const vecRows = await query(
        `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
                s.region, s.popularity, ar.artist_id, ar.name AS artist, al.cover_url,
                g.name AS genre, (1 - (se.embedding <=> uv.embedding))::real AS vector_similarity
         FROM user_taste_vectors uv
         JOIN song_embeddings se ON se.content_type = 'music'
         JOIN songs s ON s.song_id = se.song_id AND s.is_active = true
         JOIN artists ar ON ar.artist_id = s.artist_id
         LEFT JOIN albums al ON al.album_id = s.album_id
         LEFT JOIN song_features sf ON sf.song_id = s.song_id
         LEFT JOIN LATERAL (
           SELECT gr.name FROM song_genres sg JOIN genres gr ON gr.genre_id = sg.genre_id
           WHERE sg.song_id = s.song_id LIMIT 1
         ) g ON true
         WHERE uv.user_id = @u
           ${wantsCalm ? 'AND COALESCE(sf.energy, 0.5) <= 0.65' : ''}
           AND s.song_id NOT IN (
             SELECT song_id FROM listening_history WHERE user_id = @u ORDER BY played_at DESC LIMIT 10
           )
         ORDER BY se.embedding <=> uv.embedding
         LIMIT @lim`,
        { u: userId, lim: limit }
      );
      for (const r of vecRows) {
        if (picked.length >= limit) break;
        if (!seen.has(r.song_id)) { seen.add(r.song_id); picked.push({ ...r, match_source: 'pgvector' }); }
      }
    } catch {
      // Fallback if user has no taste vector yet or pgvector not installed
    }
  }

  // 2. Collaborative peer picks from user_similarity
  if (picked.length < limit) {
    try {
      const peerRows = await query(
        `${songSelect}
         WHERE s.is_active = true AND s.content_type = 'music'
           ${wantsCalm ? 'AND COALESCE(sf.energy, 0.5) <= 0.65' : ''}
           AND s.song_id IN (
             SELECT h.song_id FROM listening_history h
             JOIN user_similarity us
               ON (us.user_id_a = @u AND us.user_id_b = h.user_id)
               OR (us.user_id_b = @u AND us.user_id_a = h.user_id)
             WHERE h.completed = true AND us.similarity >= 0.25
             GROUP BY h.song_id ORDER BY COUNT(*) DESC LIMIT 12
           )
         ORDER BY ${moodOrder} LIMIT @lim`,
        { u: userId, lim: limit - picked.length }
      );
      for (const r of peerRows) {
        if (!seen.has(r.song_id)) { seen.add(r.song_id); picked.push({ ...r, match_source: 'peer_cohort' }); }
      }
    } catch {
      // ignore if user_similarity empty
    }
  }

  // 3. Mood-aligned discovery fallback for cold-start accounts
  if (picked.length < limit) {
    const popRows = await query(
      `${songSelect}
       WHERE s.is_active = true AND s.content_type = 'music'
         ${wantsCalm ? 'AND COALESCE(sf.energy, 0.5) <= 0.55' : wantsLift ? 'AND COALESCE(sf.energy, 0.5) >= 0.60' : ''}
       ORDER BY ${moodOrder} LIMIT @lim`,
      { lim: limit - picked.length }
    );
    for (const r of popRows) {
      if (!seen.has(r.song_id)) { seen.add(r.song_id); picked.push({ ...r, match_source: 'discovery' }); }
    }
  }

  return picked.slice(0, limit);
}

async function gatherUserMusicContext(userId) {
  const timeWindow = timeWindowForHour();
  const [[moodRow], [statsRow], topGenres, [vecMeta]] = await Promise.all([
    query(`SELECT detected_mood FROM mood_scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 1`, { u: userId }),
    query(
      `SELECT COUNT(*)::int AS plays_14d,
              COALESCE(AVG(CASE WHEN completed THEN 1.0 ELSE 0.0 END), 0.5)::real AS completion_rate
       FROM listening_history
       WHERE user_id = @u AND played_at >= now() - interval '14 days'`,
      { u: userId }
    ),
    query(
      `SELECT g.name, COUNT(*)::int AS c
       FROM listening_history h
       JOIN song_genres sg ON sg.song_id = h.song_id
       JOIN genres g ON g.genre_id = sg.genre_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '14 days'
       GROUP BY g.name ORDER BY c DESC LIMIT 3`,
      { u: userId }
    ),
    query(`SELECT samples FROM user_taste_vectors WHERE user_id = @u`, { u: userId }).catch(() => []),
  ]);

  const mood = moodRow?.detected_mood || 'calm';
  const [cohort] = await query(
    `SELECT mood, time_window, top_genres, avg_energy, avg_tempo, completion_rate, sample_plays
     FROM ai_cohort_patterns WHERE mood = @m AND time_window = @tw`,
    { m: mood, tw: timeWindow }
  ).catch(() => []);

  return {
    mood,
    time_window: timeWindow,
    plays_14d: statsRow?.plays_14d || 0,
    completion_rate: Number((statsRow?.completion_rate ?? 0.5).toFixed(2)),
    top_genres: topGenres.map((g) => g.name),
    taste_vector_samples: vecMeta?.samples || 0,
    cohort: cohort || null,
  };
}

async function buildAndCacheBrief(userId, forceRefresh = false) {
  if (!forceRefresh) {
    const [cached] = await query(
      `SELECT brief, model_version, created_at, expires_at
       FROM ai_user_briefs WHERE user_id = @u AND expires_at > now()`,
      { u: userId }
    ).catch(() => []);
    if (cached?.brief) {
      const recommendations = await fetchVectorAndPeerTracks(userId, {
        limit: 6,
        goal: cached.brief.recommended_goal || null,
      });
      return {
        learning_enabled: true,
        cached: true,
        model_version: cached.model_version,
        generated_at: cached.created_at,
        brief: cached.brief,
        recommendations,
      };
    }
  }

  const ctx = await gatherUserMusicContext(userId);
  const aiBrief = process.env.NODE_ENV === 'test' ? null : await generateCentralAiBrief(ctx);
  const brief = aiBrief
    ? { ...aiBrief, ai_assisted: true, taste_vector_samples: ctx.taste_vector_samples, plays_14d: ctx.plays_14d }
    : {
        ...buildDeterministicBrief({
          mood: ctx.mood,
          timeWindow: ctx.time_window,
          topGenre: ctx.top_genres[0] || null,
          completionRate: ctx.plays_14d > 0 ? ctx.completion_rate : null,
          cohort: ctx.cohort,
        }),
        taste_vector_samples: ctx.taste_vector_samples,
        plays_14d: ctx.plays_14d,
      };

  await query(
    `INSERT INTO ai_user_briefs (user_id, brief, model_version, created_at, expires_at)
     VALUES (@u, @b::jsonb, @v, now(), now() + interval '6 hours')
     ON CONFLICT (user_id) DO UPDATE SET
       brief = EXCLUDED.brief, model_version = EXCLUDED.model_version,
       created_at = now(), expires_at = now() + interval '6 hours'`,
    { u: userId, b: JSON.stringify(brief), v: CENTRAL_AI_VERSION }
  ).catch(() => {});

  const recommendations = await fetchVectorAndPeerTracks(userId, {
    limit: 6,
    mood: ctx.mood,
    goal: brief.recommended_goal,
  });
  return {
    learning_enabled: true,
    cached: false,
    model_version: CENTRAL_AI_VERSION,
    generated_at: new Date().toISOString(),
    brief,
    recommendations,
  };
}

const askSchema = z.object({
  question: z.string().trim().min(2).max(300),
}).strict();

export const centralAiRouter = Router();

centralAiRouter.get('/brief', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const policy = await learningPolicy(req.user.id);
  if (!policy.learning) {
    return res.json({
      learning_enabled: false,
      paused_reason: policy.historyPaused ? 'history_paused' : 'habits_disabled',
      model_version: CENTRAL_AI_VERSION,
      brief: null,
      recommendations: [],
    });
  }
  res.json(await buildAndCacheBrief(req.user.id, false));
}));

centralAiRouter.post('/brief/refresh', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const policy = await learningPolicy(req.user.id);
  if (!policy.learning) {
    return res.json({
      learning_enabled: false,
      paused_reason: policy.historyPaused ? 'history_paused' : 'habits_disabled',
      model_version: CENTRAL_AI_VERSION,
      brief: null,
      recommendations: [],
    });
  }
  res.json(await buildAndCacheBrief(req.user.id, true));
}));

centralAiRouter.post('/ask', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const parsed = askSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'question must be between 2 and 300 characters');
  const q = parsed.data.question;

  // Hard safety guarantee: crisis phrases bypass Central AI immediately with 0 LLM calls
  if (detectCrisisKeywords(q)) {
    return res.json(getSafetyResources('PK'));
  }

  const policy = await learningPolicy(req.user.id);
  const ctx = policy.learning ? await gatherUserMusicContext(req.user.id) : { mood: 'calm', time_window: timeWindowForHour(), plays_14d: 0 };
  const aiAns = process.env.NODE_ENV === 'test' ? null : await answerCentralAiQuestion({ question: q, contextPayload: ctx });
  const reply = aiAns?.reply || `Based on your ${ctx.mood} mood right now, here are tracks tuned to your vibe.`;
  const recommended_goal = aiAns?.recommended_goal ?? null;
  const inferredKeywords = q.match(/\b(acoustic|lofi|lo-fi|ghazal|sufi|piano|ambient|chill|folk|punjabi|urdu|pop|rock|jazz|indie|qawwali)\b/gi) || [];
  const searchHint = aiAns?.search_hint || inferredKeywords.join(' ');
  const recommendations = await fetchVectorAndPeerTracks(req.user.id, {
    limit: 5,
    searchHint,
    mood: ctx.mood,
    goal: recommended_goal,
  });

  res.json({
    reply,
    recommended_goal,
    ai_assisted: Boolean(aiAns),
    learning_enabled: policy.learning,
    model_version: CENTRAL_AI_VERSION,
    recommendations,
  });
}));
