import { learningPolicy } from './privacy-policy.js';
import { resolveUserCountry, safetyResponse } from './support-routing.js';
// Adaptive AI Mood Conversation Engine (tasks A71 & A72):
//   POST /api/mood/conversation/start        -> starts 3-5 question adaptive session
//   POST /api/mood/conversation/:id/answer   -> applies 4D delta, checks safety, returns next question or result
//   POST /api/mood/conversation/:id/confirm  -> saves conversation check-in, nudges per-user weights, generates batch
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, clamp, newId, wrap } from './util.js';
import * as engine from './engine.js';
import { userLocalHour, timeOfDayForHour } from './tz.js';
import { scoreFreeText } from './ai-provider.js';

export const DIMENSIONS = ['pleasantness', 'arousal', 'stress', 'social'];
export const MAX_QUESTIONS = 5;
export const MIN_QUESTIONS_EARLY_STOP = 3;
export const EARLY_STOP_CONFIDENCE = 0.75;

/** 4D centroids for MoodTide's 5 moods: (pleasantness, arousal, stress, social) in [-1, 1]. */
export const MOOD_CENTROIDS_4D = {
  happy:     { pleasantness:  0.80, arousal:  0.40, stress: -0.40, social:  0.30 },
  calm:      { pleasantness:  0.40, arousal: -0.50, stress: -0.60, social: -0.10 },
  sad:       { pleasantness: -0.75, arousal: -0.55, stress:  0.20, social: -0.35 },
  energetic: { pleasantness:  0.55, arousal:  0.90, stress: -0.10, social:  0.40 },
  stressed:  { pleasantness: -0.50, arousal:  0.50, stress:  0.85, social: -0.20 },
};

/**
 * Maps a 4D mood vector to the nearest of the 5 moods.
 * Confidence = normalized gap between the closest and second-closest centroid.
 */
export function score4DToMood(vec = {}, weights = {}) {
  const v = {
    pleasantness: clamp(Number(vec.pleasantness || 0), -1, 1),
    arousal: clamp(Number(vec.arousal || 0), -1, 1),
    stress: clamp(Number(vec.stress || 0), -1, 1),
    social: clamp(Number(vec.social || 0), -1, 1),
  };
  const w = {
    pleasantness: Number(weights.pleasantness ?? 1),
    arousal: Number(weights.arousal ?? 1),
    stress: Number(weights.stress ?? 1),
    social: Number(weights.social ?? 1),
  };

  const ranked = Object.entries(MOOD_CENTROIDS_4D).map(([mood, c]) => {
    const dist = Math.sqrt(
      w.pleasantness * (v.pleasantness - c.pleasantness) ** 2 +
      w.arousal * (v.arousal - c.arousal) ** 2 +
      w.stress * (v.stress - c.stress) ** 2 +
      w.social * (v.social - c.social) ** 2
    );
    return { mood, dist: +dist.toFixed(4) };
  }).sort((a, b) => a.dist - b.dist);

  const best = ranked[0];
  const second = ranked[1];
  const gap = Math.max(0, second.dist - best.dist);
  const confidence = +clamp(0.40 + gap * 0.90, 0.25, 0.98).toFixed(2);

  return { mood: best.mood, confidence, ranked };
}

/**
 * Adaptive question selector (pure, unit-testable without DB):
 *   - Q1 (stepIndex === 0): always 'body', preferring current time window.
 *   - Subsequent steps: pick from the dimension with highest uncertainty.
 *   - Never repeat within 14 days; 'world' group at most 2/week.
 */
export function selectNextQuestion({
  questions = [],
  answeredIds = new Set(),
  recentIds14d = new Set(),
  worldAskedThisWeek = 0,
  uncertainties = { pleasantness: 1, arousal: 1, stress: 1, social: 1 },
  timeWindow = 'any',
  stepIndex = 0,
}) {
  const eligible = questions.filter((q) => {
    if (!q.is_active) return false;
    if (answeredIds.has(q.question_id)) return false;
    if (recentIds14d.has(q.question_id)) return false;
    if (q.grp === 'world' && worldAskedThisWeek >= 2) return false;
    return true;
  });
  if (!eligible.length) return null;

  // Q1: always start with a body & energy question, matching time window when possible
  if (stepIndex === 0) {
    const body = eligible.filter((q) => q.grp === 'body');
    const exactTime = body.find((q) => q.time_window === timeWindow);
    if (exactTime) return exactTime;
    const anyBody = body.find((q) => q.time_window === 'any');
    if (anyBody) return anyBody;
    if (body.length) return body[0];
  }

  // Pick dimension with highest remaining uncertainty
  const targetDim = [...DIMENSIONS].sort((a, b) => (uncertainties[b] ?? 1) - (uncertainties[a] ?? 1))[0];

  // Score candidates: prefer matching targetDim + matching timeWindow, save free-text for step >= 3
  const scored = eligible.map((q) => {
    let s = 0;
    if ((q.dimensions || []).includes(targetDim)) s += 3;
    if (q.time_window === timeWindow) s += 1.5;
    else if (q.time_window === 'any') s += 0.5;
    if (q.answer_type === 'text' && stepIndex < 3) s -= 2;
    return { q, s };
  }).sort((a, b) => b.s - a.s);

  return scored[0]?.q ?? null;
}

/**
 * 3-hour mood fusion (task A72):
 *   final = 0.5 * conversation + 0.3 * listening_behaviour + 0.2 * time_context
 */
export function fuseMoodSignals({ convMood, behaviourMood, timeMood }) {
  const votes = {};
  const add = (m, w) => { if (m) votes[m] = (votes[m] || 0) + w; };
  add(convMood, 0.5);
  add(behaviourMood, 0.3);
  add(timeMood, 0.2);
  const sorted = Object.entries(votes).sort((a, b) => b[1] - a[1]);
  return {
    mood: sorted[0]?.[0] ?? convMood ?? behaviourMood ?? 'calm',
    breakdown: { conversation: 0.5, behaviour: 0.3, time_context: 0.2, votes },
  };
}

const answerSchema = z.object({
  question_id: z.string().trim().min(1).max(100),
  answer_value: z.union([z.string().max(300), z.number(), z.null()]).optional(),
  skipped: z.boolean().optional().default(false),
});

const confirmSchema = z.object({
  confirmed: z.boolean(),
  corrected_mood: z.enum(['happy', 'calm', 'sad', 'energetic', 'stressed']).optional(),
});

export const moodConversationRouter = Router();

// POST /api/mood/conversation/start
moodConversationRouter.post('/start', wrap(async (req, res) => {
  const userId = req.user.id;
  const [{ hour }, allQuestions, recentAns, worldRows, [lastMood]] = await Promise.all([
    userLocalHour(userId),
    query('SELECT * FROM question_bank WHERE is_active = true ORDER BY question_id'),
    query(
      `SELECT DISTINCT question_id FROM question_answers
       WHERE user_id = @u AND created_at >= now() - interval '14 days'`,
      { u: userId }
    ),
    query(
      `SELECT count(*)::int AS n FROM question_answers a
       JOIN question_bank q ON q.question_id = a.question_id
       WHERE a.user_id = @u AND q.grp = 'world' AND a.created_at >= now() - interval '7 days'`,
      { u: userId }
    ),
    query('SELECT detected_mood FROM mood_scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 1', { u: userId }),
  ]);

  const timeWindow = timeOfDayForHour(hour);
  const recentIds14d = new Set(recentAns.map((r) => r.question_id));
  const worldAsked = worldRows[0]?.n ?? 0;

  // Light prior from recent listening (scaled down to 0.25 so answers lead)
  const priorCentroid = MOOD_CENTROIDS_4D[lastMood?.detected_mood] ?? { pleasantness: 0, arousal: 0, stress: 0, social: 0 };
  const prior = {
    pleasantness: +(priorCentroid.pleasantness * 0.25).toFixed(2),
    arousal: +(priorCentroid.arousal * 0.25).toFixed(2),
    stress: +(priorCentroid.stress * 0.25).toFixed(2),
    social: +(priorCentroid.social * 0.25).toFixed(2),
  };

  let q1 = selectNextQuestion({
    questions: allQuestions,
    recentIds14d,
    worldAskedThisWeek: worldAsked,
    timeWindow,
    stepIndex: 0,
  });
  // Fallback if all questions were asked in last 14 days (e.g. heavy testing)
  if (!q1) q1 = selectNextQuestion({ questions: allQuestions, timeWindow, stepIndex: 0 });
  if (!q1) throw new HttpError(500, 'Question bank is empty');

  const sessionId = newId('mcs');
  await query(
    `INSERT INTO question_sessions (session_id, user_id, state_vector, uncertainties, started_at)
     VALUES (@id, @u, @vec::jsonb, '{"pleasantness":1,"arousal":1,"stress":1,"social":1}'::jsonb, now())`,
    { id: sessionId, u: userId, vec: JSON.stringify(prior) }
  );

  res.status(201).json({
    session_id: sessionId,
    step: 1,
    max_steps: MAX_QUESTIONS,
    time_window: timeWindow,
    question: q1,
  });
}));

// POST /api/mood/conversation/:id/answer
moodConversationRouter.post('/:id/answer', wrap(async (req, res) => {
  const parsed = answerSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const sessionId = req.params.id;
  const { question_id, answer_value, skipped } = parsed.data;

  const [[session], [question], prevAnswers, [weights]] = await Promise.all([
    query('SELECT * FROM question_sessions WHERE session_id = @id AND user_id = @u', { id: sessionId, u: userId }),
    query('SELECT * FROM question_bank WHERE question_id = @q', { q: question_id }),
    query('SELECT question_id FROM question_answers WHERE session_id = @id', { id: sessionId }),
    query('SELECT pleasantness, arousal, stress, social FROM user_mood_weights WHERE user_id = @u', { u: userId }),
  ]);

  if (!session) throw new HttpError(404, 'Mood conversation session not found');
  if (!question) throw new HttpError(404, 'Question not found');

  const vec = { ...(session.state_vector || { pleasantness: 0, arousal: 0, stress: 0, social: 0 }) };
  const unc = { ...(session.uncertainties || { pleasantness: 1, arousal: 1, stress: 1, social: 1 }) };
  const reasons = Array.isArray(session.reasons) ? [...session.reasons] : [];
  let aiAssisted = !!session.ai_assisted;

  if (!skipped && answer_value != null && answer_value !== '') {
    if (question.answer_type === 'text') {
      const [uLoc] = await query('SELECT tz, region_pref FROM users WHERE user_id = @u', { u: userId });
      const targetCountry = resolveUserCountry(req.body?.country, uLoc);
      const safety = safetyResponse({ text: String(answer_value), country: targetCountry });
      if (safety) return res.json({ ...safety, done: true });
      const scored = await scoreFreeText(String(answer_value), false);
      if (scored.safety_triggered) {
        // Safety path: stop immediately, do NOT log to analytics
        return res.json({ ...safetyResponse({ safety: 'unsafe', country: targetCountry }), done: true });
      }
      if (scored.ai_assisted) aiAssisted = true;
      for (const d of DIMENSIONS) {
        vec[d] = +clamp((vec[d] || 0) + (scored[d] || 0) * 0.7, -1, 1).toFixed(3);
        unc[d] = +Math.max(0.1, (unc[d] ?? 1) - 0.35).toFixed(2);
      }
      reasons.push(scored.ai_assisted ? 'Based on your note (AI-assisted)' : 'Based on your note');
    } else {
      const opts = Array.isArray(question.options) ? question.options : [];
      const opt = opts.find((o) => String(o.value) === String(answer_value));
      if (!opt) throw new HttpError(400, `Invalid answer_value for question ${question_id}`);
      const delta = opt.delta || {};
      for (const d of DIMENSIONS) {
        if (delta[d] != null) {
          vec[d] = +clamp((vec[d] || 0) + Number(delta[d]), -1, 1).toFixed(3);
          unc[d] = +Math.max(0.1, (unc[d] ?? 1) - 0.45).toFixed(2);
        }
      }
      reasons.push(`You said "${opt.label}"`);
    }
  }

  await query(
    `INSERT INTO question_answers (answer_id, session_id, user_id, question_id, answer_value, skipped, created_at)
     VALUES (@aid, @sid, @u, @q, @val::jsonb, @sk, now())`,
    { aid: newId('qan'), sid: sessionId, u: userId, q: question_id,
      val: skipped || question.answer_type === 'text' ? '{}' : JSON.stringify({ value: answer_value ?? null }), sk: !!skipped }
  );

  const answeredCount = prevAnswers.length + 1;
  const scored = score4DToMood(vec, weights || {});
  const shouldStop = answeredCount >= MAX_QUESTIONS
    || (answeredCount >= MIN_QUESTIONS_EARLY_STOP && scored.confidence >= EARLY_STOP_CONFIDENCE);

  if (shouldStop) {
    await query(
      `UPDATE question_sessions
       SET state_vector = @vec::jsonb, uncertainties = @unc::jsonb, inferred_mood = @m,
           confidence = @c, reasons = @r::jsonb, ai_assisted = @ai, completed_at = now()
       WHERE session_id = @id`,
      { vec: JSON.stringify(vec), unc: JSON.stringify(unc), m: scored.mood, c: scored.confidence, r: JSON.stringify(reasons), ai: aiAssisted, id: sessionId }
    );
    return res.json({
      done: true,
      safety_triggered: false,
      result: {
        session_id: sessionId,
        mood: scored.mood,
        confidence: scored.confidence,
        reasons,
        ai_assisted: aiAssisted,
        vector: vec,
      },
    });
  }

  // Pick next adaptive question
  const [{ hour }, allQuestions, recentAns, worldRows] = await Promise.all([
    userLocalHour(userId),
    query('SELECT * FROM question_bank WHERE is_active = true ORDER BY question_id'),
    query(`SELECT DISTINCT question_id FROM question_answers WHERE user_id = @u AND created_at >= now() - interval '14 days'`, { u: userId }),
    query(
      `SELECT count(*)::int AS n FROM question_answers a JOIN question_bank q ON q.question_id = a.question_id
       WHERE a.user_id = @u AND q.grp = 'world' AND a.created_at >= now() - interval '7 days'`,
      { u: userId }
    ),
  ]);

  const answeredIds = new Set([...prevAnswers.map((r) => r.question_id), question_id]);
  let nextQ = selectNextQuestion({
    questions: allQuestions,
    answeredIds,
    recentIds14d: new Set(recentAns.map((r) => r.question_id)),
    worldAskedThisWeek: worldRows[0]?.n ?? 0,
    uncertainties: unc,
    timeWindow: timeOfDayForHour(hour),
    stepIndex: answeredCount,
  });
  if (!nextQ) {
    nextQ = selectNextQuestion({ questions: allQuestions, answeredIds, uncertainties: unc, timeWindow: timeOfDayForHour(hour), stepIndex: answeredCount });
  }

  await query(
    `UPDATE question_sessions
     SET state_vector = @vec::jsonb, uncertainties = @unc::jsonb, inferred_mood = @m,
         confidence = @c, reasons = @r::jsonb, ai_assisted = @ai
     WHERE session_id = @id`,
    { vec: JSON.stringify(vec), unc: JSON.stringify(unc), m: scored.mood, c: scored.confidence, r: JSON.stringify(reasons), ai: aiAssisted, id: sessionId }
  );

  if (!nextQ) {
    return res.json({
      done: true,
      safety_triggered: false,
      result: { session_id: sessionId, mood: scored.mood, confidence: scored.confidence, reasons, ai_assisted: aiAssisted, vector: vec },
    });
  }

  res.json({
    done: false,
    safety_triggered: false,
    step: answeredCount + 1,
    max_steps: MAX_QUESTIONS,
    confidence: scored.confidence,
    question: nextQ,
  });
}));

// POST /api/mood/conversation/:id/confirm
moodConversationRouter.post('/:id/confirm', wrap(async (req, res) => {
  const parsed = confirmSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const sessionId = req.params.id;
  const { confirmed, corrected_mood } = parsed.data;

  const [session] = await query('SELECT * FROM question_sessions WHERE session_id = @id AND user_id = @u', { id: sessionId, u: userId });
  if (!session) throw new HttpError(404, 'Mood conversation session not found');

  const finalMood = confirmed ? (session.inferred_mood || 'calm') : (corrected_mood || session.inferred_mood || 'calm');
  const vec = session.state_vector || {};
  const energyLevel = clamp(Math.round(((Number(vec.arousal || 0) + 1) / 2) * 4) + 1, 1, 5);

  const out = await withTx(async (tx) => {
    await query(
      `UPDATE question_sessions SET confirmed = @c, corrected_mood = @cm, completed_at = COALESCE(completed_at, now())
       WHERE session_id = @id`,
      { c: confirmed, cm: confirmed ? null : finalMood, id: sessionId }, tx
    );

    // Nudge per-user dimension weights by +/- 0.1 on the strongest dimension
    const [curW] = await query('SELECT pleasantness, arousal, stress, social FROM user_mood_weights WHERE user_id = @u', { u: userId }, tx);
    const w = {
      pleasantness: Number(curW?.pleasantness ?? 1),
      arousal: Number(curW?.arousal ?? 1),
      stress: Number(curW?.stress ?? 1),
      social: Number(curW?.social ?? 1),
    };
    const dominantDim = [...DIMENSIONS].sort((a, b) => Math.abs(Number(vec[b] || 0)) - Math.abs(Number(vec[a] || 0)))[0];
    const { learning } = await learningPolicy(userId, tx);
    if (learning) w[dominantDim] = +clamp(w[dominantDim] + (confirmed ? 0.1 : -0.1), 0.5, 1.5).toFixed(2);

    if (learning) await query(
      `INSERT INTO user_mood_weights (user_id, pleasantness, arousal, stress, social, updated_at)
       VALUES (@u, @p, @a, @s, @so, now())
       ON CONFLICT (user_id) DO UPDATE SET
         pleasantness = EXCLUDED.pleasantness, arousal = EXCLUDED.arousal,
         stress = EXCLUDED.stress, social = EXCLUDED.social, updated_at = now()`,
      { u: userId, p: w.pleasantness, a: w.arousal, s: w.stress, so: w.social }, tx
    );

    const checkinId = newId('chk');
    await query(
      `INSERT INTO mood_checkins (checkin_id, user_id, mood_label, energy_level, source, checked_at)
       VALUES (@id, @u, @m, @e, 'conversation', now())`,
      { id: checkinId, u: userId, m: finalMood, e: energyLevel }, tx
    );
    await audit(tx, userId, 'mood_checkins', checkinId, 'INSERT', null, { mood: finalMood, source: 'conversation', confirmed });

    const detected = await engine.detectMood(userId, tx);
    const batchId = await engine.generateSuggestions(userId, tx);
    return { checkin_id: checkinId, mood: finalMood, batch_id: batchId, detected, weights: w };
  });

  res.status(201).json(out);
}));
