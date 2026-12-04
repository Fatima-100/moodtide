// Session intent classifier (task A64): what is the listener trying to achieve RIGHT NOW?
//   focus | energise | wind_down | lift_mood | explore | comfort_replay
//
// classifyIntent() is pure (no database), so every rule is unit-tested. loadIntentSignals() reads the
// signals for one user/session, and logIntent() writes user_intent_log.
import { Router } from 'express';
import { query } from './db.js';
import { clamp, wrap } from './util.js';

export const INTENTS = ['focus', 'energise', 'wind_down', 'lift_mood', 'explore', 'comfort_replay'];

/** How each intent changes the exploration share of the Next Song Brain. */
export const INTENT_EXPLORE_RULES = {
  focus: { cap: 0.10, boost: 0 },          // do not break concentration with surprises
  wind_down: { cap: 0.10, boost: 0 },      // keep the night calm and familiar
  comfort_replay: { cap: 0.15, boost: 0 }, // the listener is replaying favourites
  lift_mood: { cap: 0.25, boost: 0 },
  energise: { cap: 0.35, boost: 0 },
  explore: { cap: 0.35, boost: 0.10 },     // the listener is hunting for something new
};

export const INTENT_LABELS = {
  focus: 'Focus',
  energise: 'Energise',
  wind_down: 'Wind down',
  lift_mood: 'Lift my mood',
  explore: 'Explore',
  comfort_replay: 'Comfort replay',
};

/**
 * signals: {
 *   hour, sessionMinutes, recentSkips (skips among the last 5 listens), skipStreak (skips in a row, newest first),
 *   replayCount (repeated songs among the last 5), energySlope (energy of newest minus oldest of the last 3),
 *   avgEnergy, skipRate, context ('focus'|'workout'|'commute'|'wind_down'|'social'|null),
 *   mood ('happy'|'calm'|'sad'|'energetic'|'stressed'|null), conversationMood (from the A71 mood conversation, optional)
 * }
 * Returns { intent, confidence, explore_cap, explore_boost, reasons[] }.
 */
export function classifyIntent(signals = {}) {
  const s = {
    hour: 12, sessionMinutes: 0, recentSkips: 0, skipStreak: 0, replayCount: 0, energySlope: 0,
    avgEnergy: 0.5, skipRate: 0, context: null, mood: null, conversationMood: null, ...signals,
  };
  const scores = [];
  const add = (intent, score, reason) => scores.push({ intent, score, reason });
  const lateNight = s.hour >= 22 || s.hour < 4;
  const mood = s.conversationMood || s.mood;

  // comfort_replay: the same songs again and again
  if (s.replayCount >= 2) add('comfort_replay', 0.80, `Replayed ${s.replayCount} songs in a row`);
  else if (s.replayCount === 1 && s.recentSkips === 0) add('comfort_replay', 0.55, 'Replaying a favourite');

  // explore: a burst of skips means the current direction is not working
  if (s.skipStreak >= 3) add('explore', 0.75, `${s.skipStreak} skips in a row`);
  else if (s.skipStreak >= 2) add('explore', 0.62, 'Two skips in a row');

  // focus
  if (s.context === 'focus') add('focus', 0.85, 'You confirmed focus time');
  else if (s.sessionMinutes >= 40 && s.skipRate < 0.10 && s.avgEnergy >= 0.20 && s.avgEnergy <= 0.55)
    add('focus', 0.70, `${Math.round(s.sessionMinutes)} min of steady, calm listening`);

  // energise
  if (s.context === 'workout') add('energise', 0.85, 'Workout session');
  else if (s.energySlope >= 0.15 && s.avgEnergy >= 0.60) add('energise', 0.66, 'Energy has been climbing');
  else if (mood === 'energetic') add('energise', 0.60, 'You feel energetic');
  else if (s.hour >= 5 && s.hour < 11 && s.avgEnergy >= 0.55) add('energise', 0.55, 'Upbeat morning');

  // wind_down
  if (s.context === 'wind_down') add('wind_down', 0.85, 'Winding down for the night');
  else if (lateNight && s.energySlope <= 0 && s.avgEnergy <= 0.50) add('wind_down', 0.72, 'Late night and the energy is settling');
  else if (lateNight) add('wind_down', 0.52, 'Late at night');

  // lift_mood
  if (mood === 'sad' || mood === 'stressed') add('lift_mood', s.conversationMood ? 0.80 : 0.70, `You seem ${mood}`);

  if (!scores.length) {
    return {
      intent: 'explore',
      confidence: 0.30,
      explore_cap: INTENT_EXPLORE_RULES.explore.cap,
      explore_boost: 0, // a low-confidence default never boosts exploration
      reasons: ['No strong session signal yet'],
    };
  }

  scores.sort((a, b) => b.score - a.score);
  const best = scores[0];
  const rule = INTENT_EXPLORE_RULES[best.intent];
  return {
    intent: best.intent,
    confidence: +clamp(best.score, 0, 1).toFixed(2),
    explore_cap: rule.cap,
    explore_boost: best.score >= 0.5 ? rule.boost : 0,
    reasons: scores.filter((x) => x.intent === best.intent).map((x) => x.reason),
  };
}

/**
 * Reads the intent signals from the user's latest listening (last 90 minutes) and current state.
 * extra: { hour, context, mood } can be passed in when the caller already has them.
 */
export async function loadIntentSignals(userId, extra = {}, tx = null) {
  const rows = await query(
    `SELECT h.song_id, h.completed, h.listened_sec, h.played_at, f.energy
     FROM listening_history h
     LEFT JOIN song_features f ON f.song_id = h.song_id
     WHERE h.user_id = @u AND h.played_at >= now() - interval '90 minutes'
     ORDER BY h.played_at DESC, h.history_id DESC
     LIMIT 30`,
    { u: userId }, tx);

  const isSkip = (r) => !r.completed && Number(r.listened_sec) < 30;
  const last5 = rows.slice(0, 5);
  let skipStreak = 0;
  for (const r of rows) { if (isSkip(r)) skipStreak++; else break; }
  const ids5 = last5.map((r) => r.song_id);
  const replayCount = ids5.length - new Set(ids5).size;
  const energies = rows.slice(0, 3).map((r) => r.energy).filter((e) => e != null).map(Number);
  const energySlope = energies.length >= 2 ? +(energies[0] - energies[energies.length - 1]).toFixed(3) : 0;
  const withEnergy = rows.filter((r) => r.energy != null);
  const avgEnergy = withEnergy.length ? withEnergy.reduce((a, r) => a + Number(r.energy), 0) / withEnergy.length : 0.5;
  const sessionMinutes = rows.reduce((a, r) => a + Number(r.listened_sec || 0), 0) / 60;
  const skipRate = rows.length ? rows.filter(isSkip).length / rows.length : 0;

  return {
    hour: extra.hour ?? 12,
    sessionMinutes: +sessionMinutes.toFixed(1),
    recentSkips: last5.filter(isSkip).length,
    skipStreak,
    replayCount,
    energySlope,
    avgEnergy: +avgEnergy.toFixed(3),
    skipRate: +skipRate.toFixed(3),
    context: extra.context ?? null,
    mood: extra.mood ?? null,
    conversationMood: extra.conversationMood ?? null,
  };
}

export async function logIntent(tx, userId, sessionId, result, signals) {
  await query(
    `INSERT INTO user_intent_log (user_id, session_id, intent, confidence, signals, created_at)
     VALUES (@u, @s, @i, @c, @sig::jsonb, now())`,
    { u: userId, s: sessionId ?? null, i: result.intent, c: result.confidence, sig: JSON.stringify(signals ?? {}) }, tx);
}

/** The user's hour, latest mood and a confirmed (recent) context, for the intent classifier. */
export async function loadUserNow(userId, tx = null) {
  const [row] = await query(
    `SELECT EXTRACT(HOUR FROM now() AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS hour,
            (SELECT detected_mood FROM mood_scores m WHERE m.user_id = u.user_id ORDER BY calculated_at DESC LIMIT 1) AS mood,
            (SELECT r.context_name FROM user_context_rules r
              WHERE r.user_id = u.user_id AND r.confirmed_count > 0
                AND (r.suppressed_until IS NULL OR r.suppressed_until < now())
                AND r.updated_at >= now() - interval '3 hours'
              ORDER BY r.updated_at DESC LIMIT 1) AS context
     FROM users u WHERE u.user_id = @u`,
    { u: userId }, tx);
  return { hour: row?.hour ?? 12, mood: row?.mood ?? null, context: row?.context ?? null };
}

export const intentRouter = Router();

// GET /api/intent/current?session=<id>  -> what the Next Song Brain thinks the session is about (not logged)
intentRouter.get('/current', wrap(async (req, res) => {
  const now = await loadUserNow(req.user.id);
  const signals = await loadIntentSignals(req.user.id, now);
  const result = classifyIntent(signals);
  res.json({ ...result, label: INTENT_LABELS[result.intent], signals });
}));
