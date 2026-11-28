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
//   1. Recompute user_similarity (computeUserSimilarity from src/engine.js)
//   2. Check the metric views still work, refresh materialized views, ANALYZE the busy tables
//   3. Check stream links and hide dead ones (same code and outage rule as catalog-report.mjs)
// =====================================================================
import 'dotenv/config';
import { runScript } from './lib/db.js';
import { getFlags } from './lib/flags.js';
import { query } from '../src/db.js';
import * as engine from '../src/engine.js';
import { streamsToCheck, markDead } from './lib/report.js';
import { checkAll, looksLikeOutage } from './lib/linkcheck.js';
import { runJobs, summary, deadLinksJob, metricsJob } from './lib/nightly.js';

const f = getFlags();
const DRY_RUN = f.dryRun;

/** Job 1. computeUserSimilarity may work on everyone at once or on one user at a time; handle both. */
async function similarityJob(log) {
  const fn = engine.computeUserSimilarity;
  if (typeof fn !== 'function') throw new Error('computeUserSimilarity is not exported by src/engine.js');
  if (DRY_RUN) return { ok: true, detail: 'dry run, skipped' };
  if (fn.length === 0) {
    await fn();
    return { ok: true, detail: 'recomputed for all users' };
  }
  const users = await query(`SELECT user_id FROM users`);
  for (const u of users) await fn(u.user_id);
  log(`  recomputed for ${users.length} users`);
  return { ok: true, detail: `${users.length} users` };
}

async function main() {
  console.log(`MoodTide nightly jobs, ${new Date().toISOString()}${DRY_RUN ? '  (dry run)' : ''}`);
  const results = await runJobs([
    { name: 'User similarity', run: similarityJob },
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
