// Adaptive 80/20 + contextual bandit (task A67): how often the Next Song Brain picks a discovery song.
//
// Every user is placed (deterministically, by a hash of the user id) in one of three cohorts for the A/B report:
//   fixed    : always 0.20 (the classic 80/20 split)
//   adaptive : starts from the onboarding rate; every night it moves by 0.02 based on how well the last
//              30 exploration picks were received (acceptance = completed or liked / shown):
//                acceptance >= 0.50 -> rate + 0.02 (max 0.35);  acceptance <= 0.20 -> rate - 0.02 (min 0.10)
//              First 20 real plays: at least 0.25, so a new listener gets to see the catalogue.
//   bandit   : Beta-Bernoulli Thompson sampling per (intent, time_bucket) over the arms 0.10 / 0.20 / 0.30.
//              Reward = the pick was completed or liked.
// The "Surprise me" slider (manual_override) always wins over the cohort.
import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, clamp, sha256, wrap } from './util.js';

export const RATE_MIN = 0.10;
export const RATE_MAX = 0.35;
export const FIXED_RATE = 0.20;
export const NEW_USER_RATE = 0.25;
export const NEW_USER_PLAYS = 20;
export const ADAPT_STEP = 0.02;
export const ADAPT_WINDOW = 30;      // last N resolved exploration decisions
export const ADAPT_MIN_SAMPLES = 10; // fewer than this proves nothing
export const ARMS = [0.10, 0.20, 0.30];
export const MODES = ['fixed', 'adaptive', 'bandit'];

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** Deterministic cohort from the user id: the same user always lands in the same cohort. */
export function assignMode(userId) {
  const n = parseInt(sha256(`explore-cohort:${userId}`).slice(0, 8), 16);
  return MODES[n % MODES.length];
}

/** One nightly adaptive step. Returns the new rate (unchanged when acceptance is in the middle band). */
export function adaptiveUpdate(rate, acceptance) {
  const r = Number(rate);
  if (acceptance == null || !Number.isFinite(acceptance)) return round2(clamp(r, RATE_MIN, RATE_MAX));
  if (acceptance >= 0.50) return round2(Math.min(RATE_MAX, r + ADAPT_STEP));
  if (acceptance <= 0.20) return round2(Math.max(RATE_MIN, r - ADAPT_STEP));
  return round2(clamp(r, RATE_MIN, RATE_MAX));
}

/* ------------------------------------------------------------ Thompson sampling */
function standardNormal(rng) {
  // Box-Muller
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Gamma(shape, 1) sample, Marsaglia & Tsang (shape < 1 handled by the boost trick). */
export function sampleGamma(shape, rng = Math.random) {
  if (shape < 1) {
    const u = rng() || 1e-12;
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      x = standardNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(alpha, beta, rng = Math.random) {
  const x = sampleGamma(alpha, rng);
  const y = sampleGamma(beta, rng);
  return x / (x + y);
}

/** arms: [{ arm, alpha, beta }] -> { arm, samples: { '0.1': 0.42, ... } } (the arm with the largest Beta sample). */
export function thompsonPick(arms, rng = Math.random) {
  let best = null;
  const samples = {};
  for (const a of arms) {
    const s = sampleBeta(Number(a.alpha), Number(a.beta), rng);
    samples[String(a.arm)] = +s.toFixed(4);
    if (!best || s > best.s) best = { arm: Number(a.arm), s };
  }
  return { arm: best ? best.arm : FIXED_RATE, samples };
}

/**
 * Pure: the exploration rate to use for this decision BEFORE intent rules.
 * state: { mode, rate, manual_override }, arms: [{ arm, alpha, beta }], realPlays: the user's real plays so far.
 * Returns { rate, mode, arm }.
 */
export function resolveExploreRate({ state, arms = [], realPlays = 0, rng = Math.random }) {
  if (state?.manual_override != null) return { rate: round2(state.manual_override), mode: 'manual', arm: null };
  const mode = state?.mode ?? 'fixed';
  if (mode === 'bandit') {
    const full = ARMS.map((arm) => arms.find((a) => Number(a.arm) === arm) ?? { arm, alpha: 1, beta: 1 });
    const pick = thompsonPick(full, rng);
    return { rate: pick.arm, mode, arm: pick.arm, samples: pick.samples };
  }
  if (mode === 'adaptive') {
    const base = clamp(Number(state?.rate ?? FIXED_RATE), RATE_MIN, RATE_MAX);
    const rate = realPlays < NEW_USER_PLAYS ? Math.max(base, NEW_USER_RATE) : base;
    return { rate: round2(rate), mode, arm: null };
  }
  return { rate: FIXED_RATE, mode: 'fixed', arm: null };
}

/**
 * Intent rules on top (A64): focus / wind_down cap exploration at 0.10, explore adds +0.10.
 * The bandit learns its own rate per intent, so only the safety maximum applies to it; the user's manual
 * slider is respected as given.
 */
export function applyIntentRule(resolved, intentResult) {
  if (resolved.mode === 'bandit' || resolved.mode === 'manual') {
    return round2(clamp(resolved.rate, 0, RATE_MAX));
  }
  const boosted = resolved.rate + (intentResult?.explore_boost ?? 0);
  return round2(clamp(Math.min(boosted, intentResult?.explore_cap ?? RATE_MAX), 0, RATE_MAX));
}

/* ------------------------------------------------------------ database helpers */

/** The user's row in user_explore_rate, created on first use (cohort from the hash, rate from users.explore_rate). */
export async function getExploreState(userId, tx = null) {
  await query(
    `INSERT INTO user_explore_rate (user_id, rate, mode, updated_at)
     SELECT u.user_id, LEAST(@max::numeric, GREATEST(@min::numeric, COALESCE(u.explore_rate, @fixed::numeric))), @mode, now()
     FROM users u WHERE u.user_id = @u
     ON CONFLICT (user_id) DO NOTHING`,
    { u: userId, min: RATE_MIN, max: RATE_MAX, fixed: FIXED_RATE, mode: assignMode(userId) }, tx);
  const [row] = await query(
    'SELECT user_id, rate, manual_override, mode, last_acceptance, updated_at FROM user_explore_rate WHERE user_id = @u',
    { u: userId }, tx);
  return row ?? { user_id: userId, rate: FIXED_RATE, manual_override: null, mode: 'fixed' };
}

export async function loadArms(intent, timeBucket, tx = null) {
  return query(
    'SELECT arm, alpha, beta, pulls FROM bandit_arms WHERE intent = @i AND time_bucket = @t',
    { i: intent, t: timeBucket }, tx);
}

/** One bandit observation: success -> alpha + 1, failure -> beta + 1. */
export async function updateBandit(tx, { intent, timeBucket, arm, success }) {
  if (arm == null) return;
  await query(
    `INSERT INTO bandit_arms (intent, time_bucket, arm, alpha, beta, pulls, updated_at)
     VALUES (@i, @t, @a, 1 + @s, 1 + @f, 1, now())
     ON CONFLICT (intent, time_bucket, arm) DO UPDATE SET
       alpha = bandit_arms.alpha + @s,
       beta = bandit_arms.beta + @f,
       pulls = bandit_arms.pulls + 1,
       updated_at = now()`,
    { i: intent, t: timeBucket, a: arm, s: success ? 1 : 0, f: success ? 0 : 1 }, tx);
}

/** A failure that later turned into a success (e.g. skipped, then liked): move one count from beta to alpha. */
export async function flipBanditToSuccess(tx, { intent, timeBucket, arm }) {
  if (arm == null) return;
  await query(
    `UPDATE bandit_arms SET alpha = alpha + 1, beta = GREATEST(1, beta - 1), updated_at = now()
     WHERE intent = @i AND time_bucket = @t AND arm = @a`,
    { i: intent, t: timeBucket, a: arm }, tx);
}

/** Nightly job: one adaptive step for every user in the adaptive cohort. */
export async function adaptiveExploreJob(tx = null) {
  const rows = await query(
    `SELECT r.user_id, r.rate,
            count(d.*)::int AS shown,
            count(d.*) FILTER (WHERE d.outcome IN ('completed', 'liked'))::int AS accepted
     FROM user_explore_rate r
     JOIN user_profile p ON p.user_id=r.user_id AND p.habit_learning_enabled AND NOT p.history_paused
     LEFT JOIN LATERAL (
       SELECT outcome FROM next_decisions nd
       WHERE nd.user_id = r.user_id AND nd.is_exploration AND NOT nd.playback_failed AND nd.outcome <> 'pending'
       ORDER BY nd.created_at DESC
       LIMIT @window
     ) d ON true
     WHERE r.mode = 'adaptive' AND r.manual_override IS NULL
     GROUP BY r.user_id, r.rate`,
    { window: ADAPT_WINDOW }, tx);
  let changed = 0;
  for (const r of rows) {
    if (r.shown < ADAPT_MIN_SAMPLES) continue;
    const acceptance = r.accepted / r.shown;
    const next = adaptiveUpdate(r.rate, acceptance);
    await query(
      'UPDATE user_explore_rate SET rate = @r, last_acceptance = @a, updated_at = now() WHERE user_id = @u',
      { r: next, a: +acceptance.toFixed(4), u: r.user_id }, tx);
    if (next !== Number(r.rate)) changed++;
  }
  return { users: rows.length, changed };
}

/* ------------------------------------------------------------ settings API */
const settingsSchema = z.object({
  manual_override: z.number().min(RATE_MIN).max(RATE_MAX).nullable(),
});

export const exploreRouter = Router();

// GET /api/explore/settings -> the "Surprise me" slider state
exploreRouter.get('/settings', wrap(async (req, res) => {
  const s = await getExploreState(req.user.id);
  res.json({
    mode: s.manual_override != null ? 'manual' : s.mode,
    cohort: s.mode,
    rate: Number(s.rate),
    manual_override: s.manual_override != null ? Number(s.manual_override) : null,
    adapts_automatically: s.manual_override == null,
    min: RATE_MIN,
    max: RATE_MAX,
  });
}));

// PUT /api/explore/settings { manual_override: 0.10..0.35 | null }  (null = "Let MoodTide adapt automatically")
exploreRouter.put('/settings', wrap(async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  await getExploreState(req.user.id);
  const value = parsed.data.manual_override == null ? null : round2(parsed.data.manual_override);
  const [row] = await query(
    `UPDATE user_explore_rate SET manual_override = @m, updated_at = now() WHERE user_id = @u
     RETURNING rate, manual_override, mode`,
    { m: value, u: req.user.id });
  res.json({
    mode: row.manual_override != null ? 'manual' : row.mode,
    cohort: row.mode,
    rate: Number(row.rate),
    manual_override: row.manual_override != null ? Number(row.manual_override) : null,
    adapts_automatically: row.manual_override == null,
  });
}));
