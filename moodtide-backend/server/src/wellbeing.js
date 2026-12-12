// Non-Diagnostic Wellbeing Check, Safety Path & Kindness Suggestions (tasks A77-A79):
//   GET    /api/wellbeing/safety-resources      -> verified local helplines (zero analytics logging)
//   GET    /api/wellbeing/consent               -> read opt-in consent state
//   POST   /api/wellbeing/consent               -> save opt-in consent & 18+ confirmation
//   POST   /api/wellbeing/gentle                -> Level 1 weekly gentle check (4 questions, 1-5)
//   POST   /api/wellbeing/questionnaire         -> Level 2 opt-in PHQ-2/9 & GAD-2/7 (18+ gate, Q9 safety intercept)
//   GET    /api/wellbeing/history               -> user's own summaries only
//   GET    /api/wellbeing/suggestions           -> max 2 kindness suggestion cards
//   POST   /api/wellbeing/suggestions/:key/dismiss -> snooze (7 days) or permanently mute a card
//   GET    /api/wellbeing/directory             -> curated sample/verified local professionals
//   GET    /api/wellbeing/export                -> export user's wellbeing records as JSON
//   DELETE /api/wellbeing/data                  -> one-tap delete all wellbeing data
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, newId, wrap } from './util.js';
import { getSafetyResources, isSafetyTriggered, loadVerifiedDirectory } from './safety.js';

export const DISCLAIMER = 'This is not a diagnosis. Only a professional can assess you.';

export const SUGGESTION_CATALOG = {
  call_friend: {
    key: 'call_friend',
    title: 'Reach out to a friend',
    body: 'A two-minute message or call to someone from your "My people" list can lighten the load.',
    action_type: 'my_people',
  },
  breathing_break: {
    key: 'breathing_break',
    title: 'Take a two-minute breathing break',
    body: 'Slow down with a guided 4-4-4-4 breathing circle and a calm acoustic track.',
    action_type: 'breathing',
  },
  walk_or_trip: {
    key: 'walk_or_trip',
    title: 'Step outside for a short walk',
    body: 'Put on a gentle walking mix or plan a small change of scenery.',
    action_type: 'walk',
  },
  sleep_mode: {
    key: 'sleep_mode',
    title: 'Try Sleep Mode tonight',
    body: 'Set a gentle sleep timer with slow, quiet tracks to help your mind wind down.',
    action_type: 'sleep_mode',
  },
  professional_directory: {
    key: 'professional_directory',
    title: 'Talk to someone who can help',
    body: 'Browse verified local counsellors and support services when you feel ready.',
    action_type: 'directory',
  },
  share_mood: {
    key: 'share_mood',
    title: 'Share a good song with a friend',
    body: 'When you are feeling good, sending a favourite track to a friend spreads the warmth.',
    action_type: 'share',
  },
};

export const SUGGESTION_KEYS = Object.keys(SUGGESTION_CATALOG);

/**
 * Level 1 gentle check (4 questions, 1-5):
 *   sleep (1=very poor .. 5=great), energy (1..5), connection (1..5), overwhelmed (1=not at all .. 5=very much)
 * Returns { score (0..16 burden), band, summary }.
 */
export function scoreGentleCheck({ sleep, energy, connection, overwhelmed }) {
  const burden = (5 - sleep) + (5 - energy) + (5 - connection) + (overwhelmed - 1);
  if (burden <= 5) {
    return {
      score: burden,
      band: 'doing_okay',
      label: 'Doing okay',
      summary: 'Your week looks reasonably steady. Keep up the routines that feel good.',
    };
  }
  if (burden <= 10) {
    return {
      score: burden,
      band: 'bit_stretched',
      label: 'A bit stretched',
      summary: 'Things feel a little stretched lately. Small breaks, sleep, or a quick chat with a friend can help.',
    };
  }
  return {
    score: burden,
    band: 'carrying_a_lot',
    label: 'Carrying a lot',
    summary: 'It sounds like you have been carrying a lot. Please be gentle with yourself and consider reaching out for support.',
  };
}

/**
 * Level 2 standard questionnaire scorer (PHQ-2, PHQ-9, GAD-2, GAD-7; each answer 0..3).
 * Never returns diagnostic labels. Checks PHQ-9 Q9 (index 8) FIRST.
 */
export function scoreStandardQuestionnaire({ level, answers }) {
  const expectedLen = { phq2: 2, phq9: 9, gad2: 2, gad7: 7 }[level];
  if (!expectedLen || !Array.isArray(answers) || answers.length !== expectedLen) {
    throw new HttpError(400, `${level} requires exactly ${expectedLen || 'valid'} answers (0 to 3)`);
  }
  if (answers.some((a) => !Number.isInteger(a) || a < 0 || a > 3)) {
    throw new HttpError(400, 'Every answer must be an integer from 0 to 3');
  }

  // Hard safety intercept: PHQ-9 Question 9 > 0 immediately activates Safety Path
  if (level === 'phq9' && isSafetyTriggered({ phq9Q9: answers[8] })) {
    return { safety_triggered: true, score: null, band: null };
  }

  const score = answers.reduce((a, b) => a + b, 0);

  if (level === 'phq2' || level === 'gad2') {
    const needsFull = score >= 3;
    return {
      safety_triggered: false,
      score,
      band: needsFull ? 'mild' : 'low',
      needs_full_check: needsFull,
      next_level: needsFull ? (level === 'phq2' ? 'phq9' : 'gad7') : null,
      summary: needsFull
        ? 'Your answers suggest it may be helpful to take the slightly longer optional check-in.'
        : 'Your short check-in looks steady. Keep your routines and check back anytime.',
      disclaimer: DISCLAIMER,
    };
  }

  let band = 'low';
  let summary = 'Your answers are in a lower range. Keep the daily routines that ground you.';
  if (score >= 15) {
    band = 'elevated';
    summary = 'Things seem very heavy right now. We strongly encourage talking with a qualified professional or someone you trust.';
  } else if (score >= 10) {
    band = 'moderate';
    summary = 'It looks like you have been carrying a lot lately. Talking with a counsellor or someone you trust could really help.';
  } else if (score >= 5) {
    band = 'mild';
    summary = 'You may be feeling somewhat stretched. Small self-care steps like a walk, rest, or calling a friend can help.';
  }

  return {
    safety_triggered: false,
    score,
    band,
    needs_full_check: false,
    summary,
    disclaimer: DISCLAIMER,
  };
}

/**
 * Pure kindness suggestion selector: returns AT MOST 2 non-muted, non-snoozed cards.
 */
export function selectKindnessSuggestions({ mood = 'calm', wellbeingBand = null, mutedKeys = new Set(), snoozedKeys = new Set() }) {
  const ordered = [];
  if (wellbeingBand === 'elevated' || wellbeingBand === 'moderate' || wellbeingBand === 'carrying_a_lot') {
    ordered.push('professional_directory', 'call_friend', 'breathing_break');
  } else if (wellbeingBand === 'mild' || wellbeingBand === 'bit_stretched') {
    ordered.push('breathing_break', 'walk_or_trip', 'sleep_mode', 'call_friend');
  } else if (mood === 'stressed') {
    ordered.push('breathing_break', 'walk_or_trip', 'sleep_mode');
  } else if (mood === 'sad') {
    ordered.push('call_friend', 'breathing_break', 'walk_or_trip');
  } else if (mood === 'happy' || mood === 'energetic') {
    ordered.push('share_mood', 'walk_or_trip');
  } else {
    ordered.push('breathing_break', 'sleep_mode', 'share_mood');
  }

  const picked = [];
  for (const key of ordered) {
    if (picked.length >= 2) break;
    if (mutedKeys.has(key) || snoozedKeys.has(key)) continue;
    if (SUGGESTION_CATALOG[key]) picked.push(SUGGESTION_CATALOG[key]);
  }
  return picked;
}

const consentSchema = z.object({
  external_processing: z.boolean().optional().default(false),
  age_18_confirmed: z.boolean(),
  keep_raw_answers: z.boolean().optional().default(false),
  use_for_calmer_music: z.boolean().optional().default(false),
});

const gentleSchema = z.object({
  sleep: z.number().int().min(1).max(5),
  energy: z.number().int().min(1).max(5),
  connection: z.number().int().min(1).max(5),
  overwhelmed: z.number().int().min(1).max(5),
});

const questionnaireSchema = z.object({
  level: z.enum(['phq2', 'phq9', 'gad2', 'gad7']),
  answers: z.array(z.number().int().min(0).max(3)).min(2).max(9),
  country: z.string().max(8).optional(),
});

const dismissSchema = z.object({
  mode: z.enum(['snooze', 'never']),
});

export const wellbeingRouter = Router();

// A77: Safety resources (NEVER logs to events or audit_log)
wellbeingRouter.get('/safety-resources', wrap(async (req, res) => {
  res.json(getSafetyResources(req.query.country || 'PK'));
}));

// A78: Consent
wellbeingRouter.get('/consent', wrap(async (req, res) => {
  const [row] = await query('SELECT * FROM wellbeing_consent WHERE user_id = @u', { u: req.user.id });
  res.json(row ? { consented: true, ...row } : { consented: false, age_18_confirmed: false, keep_raw_answers: false, use_for_calmer_music: false });
}));

wellbeingRouter.post('/consent', wrap(async (req, res) => {
  const parsed = consentSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const [prof] = await query('SELECT age_band FROM user_profile WHERE user_id = @u', { u: req.user.id });
  // Under-18 profile cannot confirm 18+ for Level 2 questionnaires
  const effective18 = prof?.age_band === 'under_18' ? false : parsed.data.age_18_confirmed;

  const [row] = await query(
    `INSERT INTO wellbeing_consent (user_id, age_18_confirmed, keep_raw_answers, use_for_calmer_music, external_processing, consent_version, consented_at, updated_at)
     VALUES (@u, @a18, @raw, @calm, @external, 2, now(), now())
     ON CONFLICT (user_id) DO UPDATE SET
       external_processing = EXCLUDED.external_processing, consent_version = 2,
       age_18_confirmed = EXCLUDED.age_18_confirmed,
       keep_raw_answers = EXCLUDED.keep_raw_answers,
       use_for_calmer_music = EXCLUDED.use_for_calmer_music,
       updated_at = now()
     RETURNING *`,
    { u: req.user.id, a18: effective18, external: effective18 && parsed.data.external_processing, raw: parsed.data.keep_raw_answers, calm: parsed.data.use_for_calmer_music }
  );
  res.status(201).json({ consented: true, ...row, disclaimer: DISCLAIMER });
}));

// A78: Level 1 Gentle Weekly Check
wellbeingRouter.post('/gentle', wrap(async (req, res) => {
  const parsed = gentleSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const [consent] = await query('SELECT * FROM wellbeing_consent WHERE user_id = @u', { u: userId });
  if (!consent) throw new HttpError(403, 'Please review and accept the wellbeing consent screen first');

  const scored = scoreGentleCheck(parsed.data);
  const checkId = newId('wbc');
  await query(
    `INSERT INTO wellbeing_checks (check_id, user_id, level, score, band, raw_answers, created_at)
     VALUES (@id, @u, 'gentle', @s, @b, @raw::jsonb, now())`,
    { id: checkId, u: userId, s: scored.score, b: scored.band, raw: consent.keep_raw_answers ? JSON.stringify(parsed.data) : null }
  );

  // Offer Level 2 if 2 consecutive gentle checks are stretched / carrying_a_lot and user is 18+
  const recent = await query(
    `SELECT band FROM wellbeing_checks WHERE user_id = @u AND level = 'gentle' ORDER BY created_at DESC LIMIT 2`,
    { u: userId }
  );
  const heavyStreak = recent.length >= 2 && recent.every((r) => r.band === 'bit_stretched' || r.band === 'carrying_a_lot');

  res.status(201).json({
    check_id: checkId,
    level: 'gentle',
    ...scored,
    offer_level_2: Boolean(consent.age_18_confirmed && heavyStreak),
    disclaimer: DISCLAIMER,
  });
}));

// A78: Level 2 Standard Questionnaires (PHQ-2/9, GAD-2/7 — 18+ opt-in only)
wellbeingRouter.post('/questionnaire', wrap(async (req, res) => {
  const parsed = questionnaireSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const [consent] = await query('SELECT * FROM wellbeing_consent WHERE user_id = @u', { u: userId });
  const [currentProfile] = await query('SELECT age_band FROM user_profile WHERE user_id=@u',{u:userId});
  if (!consent || !consent.age_18_confirmed || currentProfile?.age_band === 'under_18') {
    throw new HttpError(403, 'Level 2 questionnaires require opt-in consent and confirmation that you are 18 or older');
  }

  const scored = scoreStandardQuestionnaire(parsed.data);
  if (scored.safety_triggered) {
    // Hard safety path: return calm resources immediately, zero analytics/check logging
    return res.status(200).json({ ...getSafetyResources(parsed.data.country || 'INTL'), reason_code:'ITEM_9_FOLLOW_UP', follow_up:'Are you in immediate danger or thinking about hurting yourself right now?' });
  }

  const checkId = newId('wbc');
  await query(
    `INSERT INTO wellbeing_checks (check_id, user_id, level, score, band, raw_answers, created_at)
     VALUES (@id, @u, @lvl, @s, @b, @raw::jsonb, now())`,
    {
      id: checkId,
      u: userId,
      lvl: parsed.data.level,
      s: scored.score,
      b: scored.band,
      raw: consent.keep_raw_answers ? JSON.stringify(parsed.data.answers) : null,
    }
  );

  res.status(201).json({ check_id: checkId, level: parsed.data.level, ...scored });
}));

// User's own wellbeing summaries only
wellbeingRouter.get('/history', wrap(async (req, res) => {
  const rows = await query(
    `SELECT check_id, level, score, band, created_at
     FROM wellbeing_checks WHERE user_id = @u ORDER BY created_at DESC LIMIT 50`,
    { u: req.user.id }
  );
  res.json({ count: rows.length, checks: rows, disclaimer: DISCLAIMER });
}));

// A79: Kindness suggestion cards (max 2)
wellbeingRouter.get('/suggestions', wrap(async (req, res) => {
  const userId = req.user.id;
  const [[lastCheck], [lastMood], prefs] = await Promise.all([
    query('SELECT band FROM wellbeing_checks WHERE user_id = @u ORDER BY created_at DESC LIMIT 1', { u: userId }),
    query('SELECT detected_mood FROM mood_scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 1', { u: userId }),
    query('SELECT suggestion_key, muted, snoozed_until FROM wellbeing_suggestion_prefs WHERE user_id = @u', { u: userId }),
  ]);

  const nowMs = Date.now();
  const mutedKeys = new Set(prefs.filter((p) => p.muted).map((p) => p.suggestion_key));
  const snoozedKeys = new Set(prefs.filter((p) => p.snoozed_until && new Date(p.snoozed_until).getTime() > nowMs).map((p) => p.suggestion_key));

  const cards = selectKindnessSuggestions({
    mood: lastMood?.detected_mood ?? 'calm',
    wellbeingBand: lastCheck?.band ?? null,
    mutedKeys,
    snoozedKeys,
  });

  res.json({ count: cards.length, suggestions: cards });
}));

wellbeingRouter.post('/suggestions/:key/dismiss', wrap(async (req, res) => {
  const key = req.params.key;
  if (!SUGGESTION_KEYS.includes(key)) {
    throw new HttpError(400, `suggestion key must be one of: ${SUGGESTION_KEYS.join(', ')}`);
  }
  const parsed = dismissSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'mode must be "snooze" or "never"');

  const isNever = parsed.data.mode === 'never';
  await query(
    `INSERT INTO wellbeing_suggestion_prefs (user_id, suggestion_key, muted, snoozed_until, updated_at)
     VALUES (@u, @k, @m, CASE WHEN @m THEN NULL ELSE now() + interval '7 days' END, now())
     ON CONFLICT (user_id, suggestion_key) DO UPDATE SET
       muted = EXCLUDED.muted,
       snoozed_until = EXCLUDED.snoozed_until,
       updated_at = now()`,
    { u: req.user.id, k: key, m: isNever }
  );
  res.json({ ok: true, suggestion_key: key, mode: parsed.data.mode });
}));

// A79: Curated local professional directory
wellbeingRouter.get('/directory', wrap(async (req, res) => {
  res.json(loadVerifiedDirectory({ city: req.query.city || null, language: req.query.language || null }));
}));

// One-tap export & one-tap delete
wellbeingRouter.get('/export', wrap(async (req, res) => {
  const userId = req.user.id;
  const [[consent], checks, prefs] = await Promise.all([
    query('SELECT * FROM wellbeing_consent WHERE user_id = @u', { u: userId }),
    query('SELECT check_id, level, score, band, raw_answers, created_at FROM wellbeing_checks WHERE user_id = @u ORDER BY created_at DESC', { u: userId }),
    query('SELECT suggestion_key, muted, snoozed_until FROM wellbeing_suggestion_prefs WHERE user_id = @u', { u: userId }),
  ]);
  res.json({ exported_at: new Date().toISOString(), consent: consent ?? null, checks, suggestion_prefs: prefs });
}));

wellbeingRouter.delete('/data', wrap(async (req, res) => {
  const userId = req.user.id;
  const deletedChecks = await withTx(async tx => {
    await query('DELETE FROM support_usage WHERE user_id=@u',{u:userId},tx);
    const rows = await query('DELETE FROM wellbeing_checks WHERE user_id = @u RETURNING check_id', { u: userId }, tx);
    await query('DELETE FROM wellbeing_suggestion_prefs WHERE user_id = @u', { u: userId }, tx);
    await query('DELETE FROM wellbeing_consent WHERE user_id = @u', { u: userId }, tx);
    return rows;
  });
  res.json({ ok: true, deleted_checks: deletedChecks.length });
}));
