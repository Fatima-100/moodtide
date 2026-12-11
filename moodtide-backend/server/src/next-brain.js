// The Next Song Brain (tasks A65 & A66):
//   POST /api/next                       -> 4-stage next-song predictor with autoplay safeguards & decision log
//   POST /api/next/:decisionId/outcome   -> records real outcome (completed, quick_skip, skip, liked) & updates bandit
//
// Keeps A40's GET /api/suggestions/next (src/next.js) untouched for full backward compatibility.
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, clamp, newId, wrap } from './util.js';
import { MOOD_COORDINATES, moodMatch, tagScores } from './engine.js';
import { loadTransitionProbs, songStateOf, stateKey, timeBucketForHour } from './transitions.js';
import { classifyIntent, loadIntentSignals, loadUserNow, logIntent } from './intent.js';
import {
  applyIntentRule,
  flipBanditToSuccess,
  getExploreState,
  loadArms,
  resolveExploreRate,
  updateBandit,
} from './adaptive-explore.js';
import { loadRankerModel, pickRankerCohort, scoreLearned } from './ranker.js';

export const MODEL_VERSION = 'brain_v1_weighted';
export const LOW_CONFIDENCE_THRESHOLD = 0.40;
export const QUICK_SKIP_SEC = 10;

export const FEATURE_WEIGHTS = {
  transition_fit: 0.22,
  taste: 0.24,
  mood_intent_fit: 0.20,
  context_fit: 0.08,
  freshness: 0.10,
  social_proof: 0.08,
  signup_prior: 0.08,
  skip_risk: -0.35, // penalty
};

/** Pure helper: how well a song matches an active context (0..1). */
export function contextFitScore(song, context) {
  if (!context) return 0.5;
  const e = Number(song.energy ?? 0.5);
  const t = Number(song.tempo ?? 100);
  const d = Number(song.danceability ?? 0.5);
  switch (context) {
    case 'focus': return (e >= 0.20 && e <= 0.55) ? 0.95 : 0.30;
    case 'workout': return (t >= 120 && e >= 0.70) ? 0.95 : 0.25;
    case 'wind_down': return (t < 85 && e < 0.35) ? 0.95 : 0.25;
    case 'social': return d >= 0.70 ? 0.95 : 0.35;
    case 'commute': return (e >= 0.45 && e <= 0.80) ? 0.85 : 0.45;
    default: return 0.5;
  }
}

/** Pure helper: 8-feature weighted score for one candidate song. */
export function scoreCandidate(features, weights = FEATURE_WEIGHTS) {
  let total = 0;
  for (const [k, w] of Object.entries(weights)) {
    total += w * (Number(features[k]) || 0);
  }
  return +total.toFixed(4);
}

/**
 * Pure helper: pick the chosen song + 2 alternates given ranked candidates, explore rate, and confidence.
 * Enforces low-confidence fallback (never explores when confidence < 0.40).
 */
export function selectNextSong(ranked, { exploreRate = 0.20, rng = Math.random }) {
  if (!ranked.length) return null;
  const top1 = ranked[0];
  const top2 = ranked[1];
  const gap = top2 ? Math.max(0, top1.score - top2.score) : 0.35;
  const confidence = +clamp(0.35 + gap * 1.8 + (top1.features.transition_fit > 0 ? 0.15 : 0), 0.15, 0.98).toFixed(2);

  const explorePool = ranked.filter((c) => c.is_exploration);
  const familiarPool = ranked.filter((c) => !c.is_exploration);

  const allowExplore = confidence >= LOW_CONFIDENCE_THRESHOLD && explorePool.length > 0;
  const doExplore = allowExplore && rng() < exploreRate;

  const chosen = doExplore ? explorePool[0] : (familiarPool[0] ?? ranked[0]);
  const alternates = ranked.filter((c) => c.song_id !== chosen.song_id).slice(0, 2);

  return { chosen, alternates, confidence, isExploration: doExplore };
}

/** Human-readable reason line for the Up Next card. */
export function buildNextReason(candidate, { isExploration, intent, timeBucket }) {
  if (isExploration) return `Fresh discovery for your ${timeBucket} session`;
  const f = candidate.features;
  if (f.transition_fit >= 0.25) return `Usually flows well next at this hour`;
  if (f.context_fit >= 0.90) return `Fits your current ${intent.replace('_', ' ')} flow`;
  if (f.mood_intent_fit >= 0.78) return `Matches your mood and ${intent.replace('_', ' ')} vibe`;
  if (f.social_proof >= 0.85) return `Loved by listeners with similar taste`;
  return `Matches your favourite ${candidate.genre_name || 'music'} taste`;
}

/** Pure outcome classifier for A66 decision logging. */
export function classifyOutcome({ completed = false, listenedSec = 0, durationSec = 0, liked = false }) {
  if (liked) return 'liked';
  const ratio = durationSec > 0 ? listenedSec / durationSec : 0;
  if (completed || ratio >= 0.80) return 'completed';
  if (listenedSec < QUICK_SKIP_SEC) return 'quick_skip';
  return 'skip';
}

export async function getFeedbackDecision(tx, userId, decisionId, songId = null) {
  const [row] = await query(
    `SELECT decision_id, outcome, explore_mode, bandit_arm, intent, time_bucket, chosen_song_id
     FROM next_decisions WHERE decision_id = @d AND user_id = @u`,
    { d: decisionId, u: userId }, tx
  );
  if (!row || (songId != null && row.chosen_song_id !== songId)) {
    throw new HttpError(404, 'Decision not found for this song');
  }
  return row;
}

/**
 * Resolves a next_decisions row when a play ends, skips, or is liked, and updates bandit_arms if applicable.
 * Safe to call inside a transaction or standalone.
 */
export async function resolveDecisionOutcome(tx, { userId, decisionId = null, songId = null, completed = false, listenedSec = 0, durationSec = 0, liked = false }) {
  let row;
  if (decisionId != null) {
    row = await getFeedbackDecision(tx, userId, decisionId, songId);
  } else if (songId) {
    [row] = await query(
      `SELECT decision_id, outcome, explore_mode, bandit_arm, intent, time_bucket, chosen_song_id
       FROM next_decisions
       WHERE user_id = @u AND chosen_song_id = @s AND outcome = 'pending'
         AND created_at >= now() - interval '2 hours'
       ORDER BY created_at DESC LIMIT 1`,
      { u: userId, s: songId }, tx
    );
  }
  if (!row) return null;

  const outcome = classifyOutcome({ completed, listenedSec, durationSec, liked });
  const prevOutcome = row.outcome;
  const success = outcome === 'completed' || outcome === 'liked';

  await query(
    `UPDATE next_decisions
     SET outcome = @o, listened_sec = COALESCE(@l, listened_sec), resolved_at = now()
     WHERE decision_id = @d`,
    { o: outcome, l: Math.round(listenedSec || 0), d: row.decision_id }, tx
  );

  if (row.explore_mode === 'bandit' && row.bandit_arm != null) {
    if (prevOutcome === 'pending') {
      await updateBandit(tx, { intent: row.intent, timeBucket: row.time_bucket, arm: row.bandit_arm, success });
    } else if (success && (prevOutcome === 'skip' || prevOutcome === 'quick_skip')) {
      await flipBanditToSuccess(tx, { intent: row.intent, timeBucket: row.time_bucket, arm: row.bandit_arm });
    }
  }

  return { decision_id: row.decision_id, outcome };
}

const nextRequestSchema = z.object({
  current_song_id: z.string().trim().min(1).max(100).optional().nullable(),
  session_id: z.string().trim().min(1).max(64).optional().nullable(),
  exclude_song_ids: z.array(z.string().trim().min(1).max(100)).max(30).optional().default([]),
});

const outcomeRequestSchema = z.object({
  completed: z.boolean().optional().default(false),
  listened_sec: z.number().nonnegative().optional().default(0),
  liked: z.boolean().optional().default(false),
});

export const nextBrainRouter = Router();

// POST /api/next -> 4-stage Next Song Brain
nextBrainRouter.post('/', wrap(async (req, res) => {
  const parsed = nextRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const { current_song_id: currentSongId = null, session_id: sessionId = null, exclude_song_ids: excludeIds } = parsed.data;

  // 1. Read-only lookups on the pool (parallel across pooled connections, avoiding single-tx pipelining)
  const [nowInfo, currentSong, [prof], [userRow], recentHist, sessionQuickSkips] = await Promise.all([
    loadUserNow(userId),
    songStateOf(currentSongId),
    query(
      `SELECT age_band, relationship_status, personalise_with_status, autoplay_library_only
       FROM user_profile WHERE user_id = @u`,
      { u: userId }
    ),
    query('SELECT region_pref FROM users WHERE user_id = @u', { u: userId }),
    query(
      `SELECT h.song_id, s.artist_id, h.played_at
       FROM listening_history h JOIN songs s ON s.song_id = h.song_id
       WHERE h.user_id = @u
       ORDER BY h.played_at DESC, h.history_id DESC
       LIMIT 50`,
      { u: userId }
    ),
    sessionId
      ? query(
          `SELECT chosen_state, chosen_artist_id
           FROM next_decisions
           WHERE user_id = @u AND session_id = @s AND outcome = 'quick_skip'
             AND created_at >= now() - interval '90 minutes'`,
          { u: userId, s: sessionId }
        )
      : Promise.resolve([]),
  ]);

  const contentType = currentSong?.content_type ?? 'music'; // Hard devotional/music lock
  const timeBucket = timeBucketForHour(nowInfo.hour);
  const intentSignals = await loadIntentSignals(userId, nowInfo);
  const intentResult = classifyIntent(intentSignals);

  const [trans, exploreState, arms, [{ n: realPlays }], tasteRows, artistAffRows, similarLikedRows] = await Promise.all([
    loadTransitionProbs(userId, currentSong?.state_key ?? null, timeBucket),
    getExploreState(userId),
    loadArms(intentResult.intent, timeBucket),
    query('SELECT count(*)::int AS n FROM listening_history WHERE user_id = @u AND (completed OR listened_sec >= 30)', { u: userId }),
    query('SELECT genre_id, affinity_score FROM user_taste_profile WHERE user_id = @u', { u: userId }),
    query('SELECT artist_id, score FROM user_artist_affinity WHERE user_id = @u', { u: userId }),
    query(
      `SELECT DISTINCT r.song_id FROM ratings r
       WHERE r.stars >= 4 AND r.user_id IN (
         SELECT CASE WHEN user_id_a = @u THEN user_id_b ELSE user_id_a END
         FROM user_similarity WHERE user_id_a = @u OR user_id_b = @u ORDER BY similarity_score DESC LIMIT 3
       )`,
      { u: userId }
    ),
  ]);

  const out = await withTx(async (tx) => {

    // Safeguard sets: 15-play cooldown + never 3x same artist in a row
    const cooldownSet = new Set([...recentHist.slice(0, 15).map((r) => r.song_id), ...excludeIds]);
    if (currentSongId) cooldownSet.add(currentSongId);
    const heardSet = new Set(recentHist.map((r) => r.song_id));

    let blockedArtistId = null;
    if (recentHist.length >= 2 && recentHist[0].artist_id === recentHist[1].artist_id) {
      blockedArtistId = recentHist[0].artist_id;
    } else if (currentSong?.artist_id && recentHist[0]?.artist_id === currentSong.artist_id) {
      blockedArtistId = currentSong.artist_id;
    }

    const libraryOnly = !!prof?.autoplay_library_only;
    const candidatesRaw = await query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, s.popularity, s.artist_id,
              a.name AS artist_name, al.cover_url,
              f.energy, f.happiness, f.tempo, f.danceability, f.acousticness,
              gx.genre_id, gx.genre_name, ss.state_key
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       LEFT JOIN song_features f ON f.song_id = s.song_id
       LEFT JOIN song_state ss ON ss.song_id = s.song_id
       LEFT JOIN LATERAL (
         SELECT g.genre_id, g.name AS genre_name
         FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
         WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1
       ) gx ON true
       WHERE s.is_active = true
         AND s.content_type = @ct
         AND (@libOnly = false OR EXISTS (
           SELECT 1 FROM ratings r WHERE r.user_id = @u AND r.song_id = s.song_id AND r.stars >= 4
           UNION ALL
           SELECT 1 FROM playlist_songs ps JOIN playlists pl ON pl.playlist_id = ps.playlist_id
           WHERE pl.user_id = @u AND ps.song_id = s.song_id
         ))
       ORDER BY s.popularity DESC, s.song_id ASC
       LIMIT 200`,
      { ct: contentType, libOnly: libraryOnly, u: userId }, tx
    );

    if (!candidatesRaw.length) {
      throw new HttpError(404, `No active ${contentType} songs available for autoplay`);
    }

    // Filter cooldown & artist variety (gracefully relax if catalog is tiny)
    let pool = candidatesRaw.filter((s) => !cooldownSet.has(s.song_id) && s.artist_id !== blockedArtistId);
    if (pool.length === 0) pool = candidatesRaw.filter((s) => s.song_id !== currentSongId);
    if (pool.length === 0) pool = candidatesRaw;

    const genreAff = new Map(tasteRows.map((r) => [r.genre_id, Number(r.affinity_score)]));
    const artistAff = new Map(artistAffRows.map((r) => [r.artist_id, Number(r.score)]));
    const topGenres = new Set([...genreAff.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]));
    const similarLiked = new Set(similarLikedRows.map((r) => r.song_id));
    const quickSkipStates = new Set(sessionQuickSkips.map((r) => r.chosen_state).filter(Boolean));
    const quickSkipArtists = new Set(sessionQuickSkips.map((r) => r.chosen_artist_id).filter(Boolean));

    const mood = nowInfo.mood ?? 'calm';
    const targetMood = MOOD_COORDINATES[mood] ?? MOOD_COORDINATES.calm;
    const byTags = await tagScores(mood, tx);
    const regionPref = userRow?.region_pref ?? 'all';
    const allowStatusPrior = prof?.age_band !== 'under_18' && !!prof?.personalise_with_status && prof?.relationship_status !== 'prefer_not_to_say';

    const rankerModel = loadRankerModel();
    const activeModelVersion = pickRankerCohort(userId, !!rankerModel);

    // 2. Score all candidates on the 8 features (weighted sum vs pure-JS learned ranker A/B)
    const scored = pool.map((s) => {
      const gid = s.genre_id ?? 'gen_1';
      const stKey = s.state_key ?? stateKey(gid, s.energy ?? 0.5, s.tempo ?? 100);
      const transFit = trans.probs.get(stKey) ?? 0;
      const gNorm = clamp((genreAff.get(gid) ?? 2.5) / 5, 0.1, 1);
      const aNorm = artistAff.has(s.artist_id) ? clamp(artistAff.get(s.artist_id) / 5, 0.1, 1) : gNorm;
      const taste = +(0.6 * gNorm + 0.4 * aNorm).toFixed(3);
      const moodFit = s.energy != null
        ? +moodMatch({ energy: Number(s.energy), happiness: Number(s.happiness ?? 0.5) }, targetMood, byTags.get(s.song_id), 0.4).toFixed(3)
        : 0.5;
      const ctxFit = contextFitScore(s, nowInfo.context);
      const freshness = heardSet.has(s.song_id) ? 0.35 : 0.90;
      const socialProof = similarLiked.has(s.song_id) ? 0.95 : 0.20;

      let skipRisk = 0;
      if (quickSkipStates.has(stKey)) skipRisk += 0.5;
      if (quickSkipArtists.has(s.artist_id)) skipRisk += 0.5;
      skipRisk = Math.min(1, skipRisk);

      let signupPrior = (regionPref === 'all' || s.region === regionPref) ? 0.80 : 0.30;
      if (allowStatusPrior && s.happiness != null && Number(s.happiness) >= 0.65) {
        signupPrior = Math.min(1, signupPrior + 0.05); // capped tiny opt-in effect
      }

      const features = {
        transition_fit: +transFit.toFixed(4),
        taste,
        mood_intent_fit: moodFit,
        context_fit: ctxFit,
        freshness,
        social_proof: socialProof,
        skip_risk: skipRisk,
        signup_prior: +signupPrior.toFixed(3),
      };
      const score = activeModelVersion === 'ranker_v1'
        ? scoreLearned(features, rankerModel)
        : scoreCandidate(features);
      return {
        ...s,
        state_key: stKey,
        features,
        score,
        is_exploration: topGenres.size > 0 && !topGenres.has(gid),
      };
    }).sort((a, b) => b.score - a.score);

    // 3. Mix with adaptive 80/20 + intent rules
    const resolved = resolveExploreRate({ state: exploreState, arms, realPlays });
    const finalExploreRate = applyIntentRule(resolved, intentResult);
    const picked = selectNextSong(scored, { exploreRate: finalExploreRate });
    const reason = buildNextReason(picked.chosen, {
      isExploration: picked.isExploration,
      intent: intentResult.intent,
      timeBucket,
    });

    // 4. Persist decision & intent log
    const decisionId = newId('dec');
    const top10 = scored.slice(0, 10).map((c) => ({
      song_id: c.song_id,
      score: c.score,
      is_exploration: c.is_exploration,
      state_key: c.state_key,
    }));

    await query(
      `INSERT INTO next_decisions (
         decision_id, user_id, session_id, current_song_id, chosen_song_id, chosen_state,
         chosen_artist_id, content_type, is_exploration, explore_rate, explore_mode, bandit_arm,
         intent, time_bucket, confidence, model_version, reason, features, candidates_top10, created_at
       ) VALUES (
         @id, @u, @sid, @cur, @chosen, @st, @art, @ct, @isExp, @er, @mode, @arm,
         @intent, @tb, @conf, @mv, @reason, @feat::jsonb, @top10::jsonb, now()
       )`,
      {
        id: decisionId,
        u: userId,
        sid: sessionId,
        cur: currentSongId,
        chosen: picked.chosen.song_id,
        st: picked.chosen.state_key,
        art: picked.chosen.artist_id,
        ct: contentType,
        isExp: picked.isExploration,
        er: finalExploreRate,
        mode: resolved.mode,
        arm: resolved.arm,
        intent: intentResult.intent,
        tb: timeBucket,
        conf: picked.confidence,
        mv: activeModelVersion,
        reason,
        feat: JSON.stringify(picked.chosen.features),
        top10: JSON.stringify(top10),
      },
      tx
    );
    await logIntent(tx, userId, sessionId, intentResult, intentSignals);

    const shapeSong = (s) => ({
      song_id: s.song_id,
      title: s.title,
      artist_id: s.artist_id,
      artist_name: s.artist_name,
      cover_url: s.cover_url,
      duration_sec: s.duration_sec,
      audio_url: s.audio_url,
      source: s.source,
      external_id: s.external_id,
      content_type: s.content_type,
      region: s.region,
      genre_id: s.genre_id,
      genre_name: s.genre_name,
      score: s.score,
    });

    return {
      decision_id: decisionId,
      next_song: shapeSong(picked.chosen),
      alternates: picked.alternates.map(shapeSong),
      reason,
      confidence: picked.confidence,
      is_exploration: picked.isExploration,
      explore_rate: finalExploreRate,
      explore_mode: resolved.mode,
      intent: intentResult.intent,
      content_type_locked: contentType,
      model_version: activeModelVersion,
    };
  });

  res.status(200).json(out);
}));

// POST /api/next/:decisionId/outcome -> record play outcome for a decision
nextBrainRouter.post('/:decisionId/outcome', wrap(async (req, res) => {
  const parsed = outcomeRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const resOut = await withTx(async (tx) => {
    const [dec] = await query(
      `SELECT d.decision_id, s.duration_sec
       FROM next_decisions d LEFT JOIN songs s ON s.song_id = d.chosen_song_id
       WHERE d.decision_id = @id AND d.user_id = @u`,
      { id: req.params.decisionId, u: req.user.id }, tx
    );
    if (!dec) throw new HttpError(404, 'Decision not found');
    return resolveDecisionOutcome(tx, {
      userId: req.user.id,
      decisionId: dec.decision_id,
      completed: parsed.data.completed,
      listenedSec: parsed.data.listened_sec,
      durationSec: Number(dec.duration_sec || 0),
      liked: parsed.data.liked,
    });
  });
  res.json({ ok: true, ...resOut });
}));
