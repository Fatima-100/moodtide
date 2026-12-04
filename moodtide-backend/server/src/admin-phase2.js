// Phase 2 Online A/B Analytics Endpoint (task A92):
//   GET /api/admin/experiments/phase2 (admin only)
// Returns live cohort metrics with 95% confidence intervals for:
//   1. Weighted Sum vs Learned ML Ranker (completion_rate, quick_skip_rate)
//   2. Fixed 80/20 vs Adaptive vs Contextual Bandit (completion_rate, exploration_acceptance)
//   3. Mood Conversation confirm rate & sessions
import { Router } from 'express';
import { query } from './db.js';
import { requireAdmin } from './auth.js';
import { wrap } from './util.js';

/** Pure 95% Wald confidence interval for a proportion p = successes / total. */
export function proportionCI(successes, total) {
  const n = Number(total || 0);
  if (n <= 0) return { rate: null, ci_low: null, ci_high: null, n: 0 };
  const p = Number(successes || 0) / n;
  const se = Math.sqrt((p * (1 - p)) / n);
  const margin = 1.96 * se;
  return {
    rate: +p.toFixed(4),
    ci_low: +Math.max(0, p - margin).toFixed(4),
    ci_high: +Math.min(1, p + margin).toFixed(4),
    n,
  };
}

export const adminPhase2Router = Router();

adminPhase2Router.get('/experiments/phase2', requireAdmin, wrap(async (_req, res) => {
  const [rankerRows, exploreRows, convRows] = await Promise.all([
    query(
      `SELECT model_version AS cohort,
              count(*) FILTER (WHERE outcome <> 'pending')::int AS resolved,
              count(*) FILTER (WHERE outcome IN ('completed', 'liked'))::int AS completed,
              count(*) FILTER (WHERE outcome = 'quick_skip')::int AS quick_skips
       FROM next_decisions
       GROUP BY model_version
       ORDER BY model_version`
    ),
    query(
      `SELECT explore_mode AS cohort,
              count(*) FILTER (WHERE outcome <> 'pending')::int AS resolved,
              count(*) FILTER (WHERE outcome IN ('completed', 'liked'))::int AS completed,
              count(*) FILTER (WHERE is_exploration AND outcome <> 'pending')::int AS exp_shown,
              count(*) FILTER (WHERE is_exploration AND outcome IN ('completed', 'liked'))::int AS exp_accepted
       FROM next_decisions
       GROUP BY explore_mode
       ORDER BY explore_mode`
    ),
    query(
      `SELECT count(*)::int AS total_sessions,
              count(*) FILTER (WHERE confirmed IS NOT NULL)::int AS finished,
              count(*) FILTER (WHERE confirmed = true)::int AS confirmed,
              count(*) FILTER (WHERE ai_assisted = true)::int AS ai_assisted
       FROM question_sessions`
    ),
  ]);

  const c = convRows[0] || { total_sessions: 0, finished: 0, confirmed: 0, ai_assisted: 0 };

  res.json({
    generated_at: new Date().toISOString(),
    ranker_ab: rankerRows.map((r) => ({
      cohort: r.cohort,
      decisions: r.resolved,
      completion: proportionCI(r.completed, r.resolved),
      quick_skip: proportionCI(r.quick_skips, r.resolved),
    })),
    exploration_ab: exploreRows.map((r) => ({
      cohort: r.cohort,
      decisions: r.resolved,
      completion: proportionCI(r.completed, r.resolved),
      exploration_acceptance: proportionCI(r.exp_accepted, r.exp_shown),
    })),
    mood_conversation: {
      total_sessions: c.total_sessions,
      ai_assisted_sessions: c.ai_assisted,
      confirm_rate: proportionCI(c.confirmed, c.finished),
    },
  });
}));
