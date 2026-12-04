// Activity & Context Detection Engine (task A60):
//   GET  /api/context/current  -> infers activity (focus, workout, commute, wind_down, social)
//   POST /api/context/feedback -> confirms (boosts weight) or rejects (suppresses for 30 days)
import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, clamp, newId, wrap } from './util.js';

export const CONTEXTS = ['focus', 'workout', 'commute', 'wind_down', 'social'];

const CONTEXT_PROMPTS = {
  focus: 'Sounds like study or focus time. Right?',
  workout: 'Looks like a workout session. Right?',
  commute: 'On the move or commuting right now?',
  wind_down: 'Winding down for the night?',
  social: 'Hanging out with friends right now?',
};

/**
 * Pure rule-based context detector (unit-testable without DB).
 * Returns the highest-scoring non-suppressed context or null.
 */
export function detectContextFromSignals({
  hour = 12,
  weekdayIndex = 1, // 0 = Sun ... 5 = Fri, 6 = Sat
  sessionMinutes = 0,
  skipRate = 0,
  avgEnergy = 0.5,
  avgTempo = 100,
  avgDanceability = 0.5,
  rulesByContext = {},
  nowMs = Date.now(),
}) {
  const candidates = [];

  const isSuppressed = (ctx) => {
    const r = rulesByContext[ctx];
    if (!r?.suppressed_until) return false;
    return new Date(r.suppressed_until).getTime() > nowMs;
  };
  const weightOf = (ctx) => Number(rulesByContext[ctx]?.weight ?? 1.0);

  // 1. Focus / Study: session >= 40 min, skip rate < 10%, energy 0.2..0.5
  if (!isSuppressed('focus') && sessionMinutes >= 40 && skipRate < 0.10 && avgEnergy >= 0.20 && avgEnergy <= 0.55) {
    candidates.push({
      context: 'focus',
      raw: 0.72,
      reason: `${Math.round(sessionMinutes)} min steady session with low skips and calm energy`,
    });
  }

  // 2. Workout: tempo >= 120, energy >= 0.7, session 20..90 min
  if (!isSuppressed('workout') && avgTempo >= 120 && avgEnergy >= 0.70 && sessionMinutes >= 20 && sessionMinutes <= 90) {
    candidates.push({
      context: 'workout',
      raw: 0.78,
      reason: `High tempo (${Math.round(avgTempo)} BPM) and high energy`,
    });
  }

  // 3. Commute: weekday (Mon-Fri) 07:00-10:00 or 16:00-19:00, session 15..60 min
  const isWeekday = weekdayIndex >= 1 && weekdayIndex <= 5;
  const isCommuteHour = (hour >= 7 && hour < 10) || (hour >= 16 && hour < 19);
  if (!isSuppressed('commute') && isWeekday && isCommuteHour && sessionMinutes >= 15 && sessionMinutes <= 60) {
    candidates.push({
      context: 'commute',
      raw: 0.65,
      reason: 'Weekday commute window listening session',
    });
  }

  // 4. Wind down / Sleep: after 22:00 (or before 04:00), tempo < 85, energy < 0.35
  if (!isSuppressed('wind_down') && (hour >= 22 || hour < 4) && avgTempo < 85 && avgEnergy < 0.35) {
    candidates.push({
      context: 'wind_down',
      raw: 0.76,
      reason: 'Late-night slow, low-energy tracks',
    });
  }

  // 5. Social: Friday or Saturday evening (18:00-23:00), danceability >= 0.7
  const isWeekendEve = (weekdayIndex === 5 || weekdayIndex === 6) && hour >= 18 && hour <= 23;
  if (!isSuppressed('social') && isWeekendEve && avgDanceability >= 0.70) {
    candidates.push({
      context: 'social',
      raw: 0.70,
      reason: 'Weekend evening upbeat, danceable tracks',
    });
  }

  if (candidates.length === 0) {
    return { context: null, confidence: 0, should_ask_confirm: false, reason: null, prompt: null };
  }

  const scored = candidates
    .map((c) => ({ ...c, confidence: +clamp(c.raw * weightOf(c.context), 0, 0.99).toFixed(2) }))
    .sort((a, b) => b.confidence - a.confidence);

  const best = scored[0];
  return {
    context: best.context,
    confidence: best.confidence,
    should_ask_confirm: best.confidence >= 0.55 && best.confidence <= 0.85,
    reason: best.reason,
    prompt: CONTEXT_PROMPTS[best.context],
  };
}

const feedbackSchema = z.object({
  context: z.enum(CONTEXTS),
  confirmed: z.boolean(),
});

export const contextRouter = Router();

contextRouter.get('/current', wrap(async (req, res) => {
  const userId = req.user.id;
  const [timeRows, sessionRows, ruleRows] = await Promise.all([
    query(
      `SELECT EXTRACT(HOUR FROM now() AT TIME ZONE COALESCE(NULLIF(tz, ''), 'Asia/Karachi'))::int AS local_hour,
              EXTRACT(DOW  FROM now() AT TIME ZONE COALESCE(NULLIF(tz, ''), 'Asia/Karachi'))::int AS local_dow
       FROM users WHERE user_id = @u`,
      { u: userId }
    ),
    query(
      `SELECT count(*)::int AS plays,
              COALESCE(SUM(h.listened_sec), 0)::float / 60.0 AS session_minutes,
              COALESCE(AVG(CASE WHEN NOT h.completed AND h.listened_sec < 30 THEN 1.0 ELSE 0.0 END), 0)::float AS skip_rate,
              COALESCE(AVG(f.energy), 0.5)::float AS avg_energy,
              COALESCE(AVG(f.tempo), 100)::float AS avg_tempo,
              COALESCE(AVG(f.danceability), 0.5)::float AS avg_danceability
       FROM listening_history h
       LEFT JOIN song_features f ON f.song_id = h.song_id
       WHERE h.user_id = @u AND h.played_at >= now() - interval '90 minutes'`,
      { u: userId }
    ),
    query(
      'SELECT context_name, weight, suppressed_until, confirmed_count, rejected_count FROM user_context_rules WHERE user_id = @u',
      { u: userId }
    ),
  ]);

  const t = timeRows[0] || { local_hour: 12, local_dow: 1 };
  const s = sessionRows[0] || {};
  const rulesByContext = Object.fromEntries(ruleRows.map((r) => [r.context_name, r]));

  const detected = detectContextFromSignals({
    hour: t.local_hour,
    weekdayIndex: t.local_dow,
    sessionMinutes: Number(s.session_minutes || 0),
    skipRate: Number(s.skip_rate || 0),
    avgEnergy: Number(s.avg_energy || 0.5),
    avgTempo: Number(s.avg_tempo || 100),
    avgDanceability: Number(s.avg_danceability || 0.5),
    rulesByContext,
  });

  res.json(detected);
}));

contextRouter.post('/feedback', wrap(async (req, res) => {
  const parsed = feedbackSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { context, confirmed } = parsed.data;
  const userId = req.user.id;

  const [existing] = await query(
    'SELECT rule_id, weight, confirmed_count, rejected_count FROM user_context_rules WHERE user_id = @u AND context_name = @c',
    { u: userId, c: context }
  );

  const currentWeight = Number(existing?.weight ?? 1.0);
  const nextWeight = confirmed
    ? +clamp(currentWeight + 0.15, 0.10, 2.00).toFixed(2)
    : +clamp(currentWeight - 0.20, 0.10, 2.00).toFixed(2);

  const [saved] = await query(
    `INSERT INTO user_context_rules (rule_id, user_id, context_name, weight, suppressed_until, confirmed_count, rejected_count, updated_at)
     VALUES (@id, @u, @c, @w,
             CASE WHEN @conf THEN NULL ELSE now() + interval '30 days' END,
             CASE WHEN @conf THEN 1 ELSE 0 END,
             CASE WHEN @conf THEN 0 ELSE 1 END,
             now())
     ON CONFLICT (user_id, context_name) DO UPDATE SET
       weight = @w,
       suppressed_until = CASE WHEN @conf THEN NULL ELSE now() + interval '30 days' END,
       confirmed_count = user_context_rules.confirmed_count + CASE WHEN @conf THEN 1 ELSE 0 END,
       rejected_count = user_context_rules.rejected_count + CASE WHEN @conf THEN 0 ELSE 1 END,
       updated_at = now()
     RETURNING context_name, weight, suppressed_until, confirmed_count, rejected_count`,
    { id: newId('ctx'), u: userId, c: context, w: nextWeight, conf: confirmed }
  );

  res.json({ ok: true, rule: saved });
}));
