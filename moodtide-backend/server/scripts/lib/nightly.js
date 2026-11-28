// Building blocks for scripts/nightly.mjs (task A42). No database import here, so the tests can run without one.
// Every job gets what it needs passed in, and returns { ok, detail }.

/** Run jobs one after another. A job that throws is recorded as failed and the next job still runs. */
export async function runJobs(jobs, { log = console.log, now = () => Date.now() } = {}) {
  const results = [];
  for (const job of jobs) {
    const t0 = now();
    log(`\n== ${job.name} ==`);
    let r;
    try {
      r = await job.run(log);
      if (!r || typeof r.ok !== 'boolean') r = { ok: true, detail: '' };
    } catch (e) {
      r = { ok: false, detail: `error: ${e?.message || e}` };
      log(`  ${r.detail}`);
    }
    const seconds = Math.round((now() - t0) / 100) / 10;
    log(`  -> ${r.ok ? 'OK' : 'FAILED'} in ${seconds} s${r.detail ? `: ${r.detail}` : ''}`);
    results.push({ name: job.name, ...r, seconds });
  }
  return results;
}

/** One summary block at the end, so the top of the Actions log tells the whole story. */
export function summary(results) {
  const lines = ['\nSummary', '======='];
  for (const r of results) lines.push(`  ${r.ok ? 'OK    ' : 'FAILED'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
  return lines.join('\n');
}

/**
 * Check stream links and hide the dead ones. Same rules as catalog-report.mjs:
 * - dead = 404/410/401/403, not audio, or host not found. Busy or slow answers are "unverified" and left alone.
 * - if too many links fail at once it is probably an outage, so nothing is hidden and the job is marked FAILED.
 * Songs are never switched back on here (markDead only hides).
 */
export async function deadLinksJob({
  sources = ['jamendo', 'audius'], concurrency = 6, timeoutMs = 12000, dryRun = false,
  streamsToCheck, checkAll, looksLikeOutage, markDead, log = console.log,
}) {
  const streams = await streamsToCheck(sources);
  log(`  ${streams.length} active songs with a stream URL from: ${sources.join(', ')}`);
  if (!streams.length) return { ok: true, detail: 'nothing to check' };

  const results = await checkAll(streams, { concurrency, timeoutMs });
  const dead = results.filter((r) => r.state === 'dead');
  const unverified = results.filter((r) => r.state === 'unverified');
  const okCount = results.length - dead.length - unverified.length;
  log(`  ok ${okCount}   dead ${dead.length}   unverified ${unverified.length}`);
  for (const r of dead.slice(0, 50)) log(`  dead: ${r.song_id} [${r.source}] ${r.artist} - ${r.title}  ${r.reason}`);
  if (dead.length > 50) log(`  ... and ${dead.length - 50} more`);

  if (!dead.length) return { ok: true, detail: `${results.length} checked, none dead` };
  if (looksLikeOutage(dead.length, results.length)) {
    log('  NOT hidden: too many links failed at once, this looks like an outage at the source (or no internet).');
    return { ok: false, detail: `${dead.length} of ${results.length} failed, looks like an outage, nothing hidden` };
  }
  if (dryRun) return { ok: true, detail: `dry run, would hide ${dead.length}` };
  const hidden = await markDead(dead.map((r) => r.song_id));
  return { ok: true, detail: `${results.length} checked, hid ${hidden.length}` };
}

/** Tables that grow fast. ANALYZE keeps Postgres' query plans good. A table that does not exist is skipped. */
export const BUSY_TABLES = ['listening_history', 'events', 'suggestions', 'ratings'];

/**
 * The admin metric views are plain views, so there is nothing to refresh. Instead: read one row from every view
 * (a broken view shows up in the log), refresh any materialized view, then ANALYZE the busy tables.
 */
export async function metricsJob({ query, tables = BUSY_TABLES, log = console.log }) {
  const views = await query(`SELECT viewname FROM pg_views WHERE schemaname = 'public' ORDER BY viewname`);
  const broken = [];
  for (const { viewname } of views) {
    try { await query(`SELECT * FROM "${String(viewname).replaceAll('"', '""')}" LIMIT 1`); }
    catch (e) { broken.push(viewname); log(`  view ${viewname} is broken: ${e.message}`); }
  }
  log(`  ${views.length - broken.length} of ${views.length} views work`);

  const mats = await query(`SELECT matviewname FROM pg_matviews WHERE schemaname = 'public' ORDER BY matviewname`);
  for (const { matviewname } of mats) {
    await query(`REFRESH MATERIALIZED VIEW "${String(matviewname).replaceAll('"', '""')}"`);
    log(`  refreshed ${matviewname}`);
  }

  let analyzed = 0;
  for (const t of tables) {
    const found = (await query(`SELECT to_regclass(@name) IS NOT NULL AS ok`, { name: `public.${t}` }))[0].ok;
    if (!found) { log(`  table ${t} not found, skipped`); continue; }
    await query(`ANALYZE ${t}`);   // t comes from the fixed list above, never from user input
    analyzed++;
  }
  log(`  analyzed ${analyzed} tables`);
  return broken.length
    ? { ok: false, detail: `broken views: ${broken.join(', ')}` }
    : { ok: true, detail: `${views.length} views, ${analyzed} tables analyzed` };
}
