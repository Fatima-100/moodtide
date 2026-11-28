// The numbers behind scripts/weekly-report.mjs (task A39). Reads the views made by db/init/16_beta.sql.
import { query } from '../../src/db.js';
import { table, pct } from './report.js';

/** Read everything the weekly report shows. Pass a transaction/client as `tx` to read inside it (tests do). */
export async function collect({ weeks = 4, days = 14, tx = null } = {}) {
  const q = (text, params = {}) => query(text, params, tx);
  const one = async (text, params) => (await q(text, params))[0];

  const ready = (await one(`SELECT to_regclass('public.beta_users') IS NOT NULL AS ok`)).ok;
  if (!ready) return { ready: false };

  const testers = await one(
    `SELECT count(*)::int AS testers, (count(*) FILTER (WHERE invite_id IS NOT NULL))::int AS via_invite FROM beta_users`);
  const invites = await one(
    `SELECT count(*)::int AS codes, coalesce(sum(max_uses), 0)::int AS places, coalesce(sum(used_count), 0)::int AS used,
            (count(*) FILTER (WHERE is_active AND used_count < max_uses AND (expires_at IS NULL OR expires_at > now())))::int AS usable
     FROM invites`);
  const weekly = await q(
    `SELECT week_start::text AS week_start, new_users, active_users, plays, completed_plays, play_starts, skips
     FROM beta_weekly WHERE week_start >= date_trunc('week', current_date)::date - @back::int ORDER BY week_start`,
    { back: 7 * (weeks - 1) });
  const daily = await q(
    `SELECT day::text AS day, active_users, plays FROM beta_dau WHERE day >= current_date - @back::int ORDER BY day`,
    { back: days - 1 });
  const cohorts = await q(
    `SELECT signup_day::text AS signup_day, signups, d1_measurable, d1_returned, d7_measurable, d7_returned
     FROM beta_retention WHERE signup_day >= current_date - @back::int ORDER BY signup_day`,
    { back: days - 1 });
  const pooled = await one(
    `SELECT coalesce(sum(signups), 0)::int AS signups,
            coalesce(sum(d1_measurable), 0)::int AS d1_measurable, coalesce(sum(d1_returned), 0)::int AS d1_returned,
            coalesce(sum(d7_measurable), 0)::int AS d7_measurable, coalesce(sum(d7_returned), 0)::int AS d7_returned
     FROM beta_retention`);
  const totals = await one(
    `SELECT coalesce(sum(plays), 0)::int AS plays, coalesce(sum(play_starts), 0)::int AS play_starts FROM beta_user_days`);
  const feedback = await one(
    `SELECT count(*)::int AS n, round(avg(f.rating)::numeric, 2)::float AS avg_rating
     FROM tester_feedback f JOIN beta_users b ON b.user_id = f.user_id`);
  const bugsOpen = await q(
    `SELECT severity, count(*)::int AS n FROM beta_bugs WHERE status IN ('open', 'investigating') GROUP BY severity`);
  const bugsFixed = (await one(`SELECT count(*)::int AS n FROM beta_bugs WHERE status = 'fixed'`)).n;

  return { ready: true, weeks, days, testers, invites, weekly, daily, cohorts, pooled, totals, feedback, bugsOpen, bugsFixed };
}

const one1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

export function render(d) {
  if (!d.ready) return 'The beta views do not exist yet. Run db/init/16_beta.sql first (see docs/beta-operations.md).';
  const out = [];
  const h = (t) => out.push(`\n${t}\n${'='.repeat(t.length)}`);

  h('Testers');
  out.push(`  ${d.testers.testers} testers (admins and @example.com accounts are left out), ${d.testers.via_invite} signed up with an invite code`);
  out.push(`  Invite codes: ${d.invites.codes} made, ${d.invites.used} of ${d.invites.places} places used, ${d.invites.usable} codes still usable`);

  const active = d.totals.plays > 0 || d.weekly.some((w) => w.active_users > 0);
  if (!d.testers.testers) out.push('\n  No testers have signed up yet. Create invite codes (node scripts/create-invites.mjs --count 10) and send them out.');
  else if (!active) out.push('\n  No tester activity yet: nobody has played a song. The tables below will fill in as testers use the app.');

  h(`Per week (last ${d.weeks})`);
  if (!d.weekly.length) out.push('  no data');
  else {
    out.push(table(['week of', 'new', 'active', 'plays', 'plays/user', 'completed', 'skip rate'], d.weekly.map((w) => [
      w.week_start, w.new_users, w.active_users, w.plays,
      w.active_users ? one1(w.plays / w.active_users) : '-',
      pct(w.completed_plays, w.plays),
      w.play_starts ? pct(w.skips, w.play_starts) : '-',
    ])));
    out.push('\n  completed = share of plays played to the end. skip rate = skip events / play_start events.');
  }
  if (d.totals.plays > 0 && d.totals.play_starts === 0) {
    out.push('  NOTE: plays are recorded but no play_start events arrived, so skip rate cannot be calculated. Check that the app sends events (A18/A19).');
  }

  h(`Active testers per day (last ${d.days} days)`);
  if (!d.daily.length) out.push('  no data');
  else out.push(table(['day', 'active', 'plays'], d.daily.map((r) => [r.day, r.active_users, r.plays])));

  h(`Retention by signup day (last ${d.days} days)`);
  if (!d.cohorts.length) out.push('  no data');
  else {
    out.push(table(['signup day', 'signups', 'day 1 back', 'day 1', 'day 7 back', 'day 7'], d.cohorts.map((c) => [
      c.signup_day, c.signups,
      c.d1_measurable ? `${c.d1_returned}/${c.d1_measurable}` : '-', pct(c.d1_returned, c.d1_measurable),
      c.d7_measurable ? `${c.d7_returned}/${c.d7_measurable}` : '-', pct(c.d7_returned, c.d7_measurable),
    ])));
  }
  out.push(`\n  All signups so far: day 1 ${pct(d.pooled.d1_returned, d.pooled.d1_measurable)} (${d.pooled.d1_returned} of ${d.pooled.d1_measurable}), `
    + `day 7 ${pct(d.pooled.d7_returned, d.pooled.d7_measurable)} (${d.pooled.d7_returned} of ${d.pooled.d7_measurable})`);
  out.push('  "-" means that day has not finished yet for those testers. Day 1 = active on the day after signup, day 7 = active on exactly the 7th day after.');

  h('Feedback and bugs');
  out.push(`  In-app feedback: ${d.feedback.n} responses${d.feedback.n ? `, average rating ${d.feedback.avg_rating} of 5` : ''}`);
  const open = Object.fromEntries(d.bugsOpen.map((b) => [b.severity, b.n]));
  const openTotal = d.bugsOpen.reduce((s, b) => s + b.n, 0);
  out.push(`  Bug log: ${openTotal} open (blocker ${open.blocker ?? 0}, high ${open.high ?? 0}, medium ${open.medium ?? 0}, low ${open.low ?? 0}), ${d.bugsFixed} fixed`);
  return out.join('\n');
}
