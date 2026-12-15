#!/usr/bin/env node
// =====================================================================
// MoodTide A42: nightly jobs. Run by .github/workflows/nightly.yml every night, or by hand:
//
//   node scripts/nightly.mjs            (run all jobs)
//   node scripts/nightly.mjs --dry-run  (same, but dead links are only reported, not hidden)
//
// Run it from: moodtide-backend/server   (needs DATABASE_URL or the DB_* variables, like the API)
//
// JOBS (in this order; one failing job does not stop the others, but the script then exits with an error):
//   1. Recompute user_similarity (computeUserSimilarity from src/engine.js, inside one transaction)
//   2. Check the metric views still work, refresh materialized views, ANALYZE the busy tables
//   3. Check stream links and hide dead ones (same code and outage rule as catalog-report.mjs)
// =====================================================================
import 'dotenv/config';
import { runScript } from './lib/db.js';
import { getFlags } from './lib/flags.js';
import { query, withTx } from '../src/db.js';
import * as engine from '../src/engine.js';
import { computeTransitions } from '../src/transitions.js';
import { refreshCohortPatterns } from '../src/central-ai.js';
import { adaptiveExploreJob } from '../src/adaptive-explore.js';
import { purgeExpiredSearchText } from '../src/phase3-habits.js';
import { streamsToCheck, markDead } from './lib/report.js';
import { checkAll, looksLikeOutage } from './lib/linkcheck.js';
import { runJobs, summary, deadLinksJob, metricsJob } from './lib/nightly.js';

const f = getFlags();
const DRY_RUN = f.dryRun;

/**
 * Job 1. computeUserSimilarity(tx) rebuilds the whole table (DELETE, then one INSERT per pair) and returns
 * how many pairs it saved. It runs inside a transaction, so if anything fails halfway the old table stays.
 */
async function similarityJob(log) {
  if (DRY_RUN) return { ok: true, detail: 'dry run, skipped' };
  const pairs = await withTx((tx) => engine.computeUserSimilarity(tx));
  log(`  saved ${pairs} user pairs`);
  return { ok: true, detail: `${pairs} user pairs` };
}

async function transitionsJob(log) {
  if (DRY_RUN) return { ok: true, detail: 'dry run, skipped' };
  const r = await computeTransitions();
  log(`  states ${r.states}, user transitions ${r.userRows}, global transitions ${r.globalRows}`);
  return { ok: true, detail: `${r.globalRows} global, ${r.userRows} user rows` };
}

async function adaptiveExploreNightly(log) {
  if (DRY_RUN) return { ok: true, detail: 'dry run, skipped' };
  const r = await adaptiveExploreJob();
  log(`  checked ${r.users} adaptive users, updated ${r.changed}`);
  return { ok: true, detail: `${r.changed}/${r.users} updated` };
}

async function retentionCleanupJob(log) {
  if (DRY_RUN) return { ok: true, detail: 'dry run, skipped' };
  const prunedSearch = await purgeExpiredSearchText();
  const prunedEvents = await query(`DELETE FROM events WHERE created_at < now() - interval '90 days' RETURNING 1`);
  if ((await query(`SELECT to_regclass('public.user_dislikes') IS NOT NULL AS ok`))[0].ok) {
    await query(`DELETE FROM user_dislikes WHERE expires_at < now() - interval '1 day'`);
  }
  if ((await query(`SELECT to_regclass('public.feed_sessions') IS NOT NULL AS ok`))[0].ok) {
    await query(`DELETE FROM feed_sessions WHERE updated_at < now() - interval '24 hours'`);
  }
  let cleanedTokens = 0;
  if ((await query(`SELECT to_regclass('public.password_resets') IS NOT NULL AS ok`))[0].ok) {
    cleanedTokens += (await query(`DELETE FROM password_resets WHERE expires_at < now() - interval '1 day' RETURNING 1`)).length;
  }
  if ((await query(`SELECT to_regclass('public.friend_invites') IS NOT NULL AS ok`))[0].ok) {
    cleanedTokens += (await query(`DELETE FROM friend_invites WHERE expires_at < now() RETURNING 1`)).length;
  }
  if ((await query(`SELECT to_regclass('public.listening_rooms') IS NOT NULL AS ok`))[0].ok) {
    await query(`UPDATE listening_rooms SET is_active = false WHERE is_active = true AND last_activity_at < now() - interval '24 hours'`);
  }
  log(`  pruned ${prunedEvents.length} old events (>90d) and ${cleanedTokens} expired tokens`);
  return { ok: true, detail: `${prunedEvents.length} events, ${cleanedTokens} tokens` };
}

async function cohortPatternsJob(log) {
  if (DRY_RUN) return { ok: true, detail: 'dry run, skipped' };
  const r = await refreshCohortPatterns();
  log(`  updated ${r.cohorts_updated} anonymized cohort patterns`);
  return { ok: true, detail: `${r.cohorts_updated} cohort buckets` };
}

async function main() {
  console.log(`MoodTide nightly jobs, ${new Date().toISOString()}${DRY_RUN ? '  (dry run)' : ''}`);
  const results = await runJobs([
    { name: 'User similarity', run: similarityJob },
    { name: 'Song state transitions (A63)', run: transitionsJob },
    { name: 'Central AI cohort patterns', run: cohortPatternsJob },
    { name: 'Adaptive 80/20 explore rates (A67)', run: adaptiveExploreNightly },
    { name: 'Retention & token cleanup (A95)', run: retentionCleanupJob },
    { name: 'Metric views and table stats', run: (log) => metricsJob({ query, log }) },
    {
      name: 'Dead stream links',
      run: (log) => deadLinksJob({ dryRun: DRY_RUN, streamsToCheck, checkAll, looksLikeOutage, markDead, log }),
    },
  ]);
  console.log(summary(results));
  if (results.some((r) => !r.ok)) process.exitCode = 1;   // makes the GitHub run turn red
}

runScript(main);
