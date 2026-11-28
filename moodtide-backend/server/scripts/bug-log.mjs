#!/usr/bin/env node
// =====================================================================
// MoodTide A39: the tester bug log (table beta_bugs).
//
// Put this file in:  moodtide-backend/server/scripts/bug-log.mjs
// Run it from:       moodtide-backend/server
//
//   node scripts/bug-log.mjs add "Player stops after skipping twice" --severity high --page player --reporter "Ayesha" --details "Android Chrome"
//   node scripts/bug-log.mjs list                         (open and investigating first, worst first)
//   node scripts/bug-log.mjs list --status open --severity blocker
//   node scripts/bug-log.mjs set bug_1234 --status fixed --fixed-in "PR #41"
//
// severity: low | medium | high | blocker      status: open | investigating | fixed | wontfix | duplicate
// =====================================================================
import 'dotenv/config';
import { runScript } from './lib/db.js';
import { table } from './lib/report.js';
import { createBug, updateBug, listBugs, SEVERITIES, BUG_STATUSES } from '../src/beta.js';

function parse(argv) {
  const positional = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[++i];
    else positional.push(argv[i]);
  }
  return { positional, flags };
}
function check(value, allowed, name) {
  if (value !== undefined && !allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  return value;
}
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parse(rest);
  if (command === 'add') {
    const title = (positional[0] ?? '').trim();
    if (!title || title.length > 200) throw new Error('Give a title of 1 to 200 characters: node scripts/bug-log.mjs add "title" --severity high');
    const bug = await createBug({
      title, details: flags.details ?? null, page: flags.page ?? null, reporter: flags.reporter ?? null,
      severity: check(flags.severity, SEVERITIES, 'severity') ?? 'medium',
    });
    console.log(`Logged ${bug.bug_id}  [${bug.severity}]  ${bug.title}`);
  } else if (command === 'list') {
    const { total, bugs } = await listBugs({
      status: check(flags.status, BUG_STATUSES, 'status'), severity: check(flags.severity, SEVERITIES, 'severity'), limit: 200,
    });
    if (!bugs.length) return console.log('No bugs logged.');
    console.log(table(['id', 'severity', 'status', 'page', 'reporter', 'logged', 'title'],
      bugs.map((b) => [b.bug_id, b.severity, b.status, b.page ?? '', b.reporter ?? '', day(b.created_at), b.title])));
    console.log(`\n${total} bug${total === 1 ? '' : 's'}${total > bugs.length ? `, showing ${bugs.length}` : ''}.`);
  } else if (command === 'set') {
    const id = positional[0];
    if (!id) throw new Error('Give the bug id: node scripts/bug-log.mjs set bug_1234 --status fixed');
    const bug = await updateBug(id, {
      status: check(flags.status, BUG_STATUSES, 'status') ?? null, severity: check(flags.severity, SEVERITIES, 'severity') ?? null,
      details: flags.details ?? null, fixed_in: flags['fixed-in'] ?? null,
    });
    if (!bug) throw new Error(`No bug with id ${id}`);
    console.log(`Updated ${bug.bug_id}: ${bug.status}, ${bug.severity}${bug.fixed_in ? `, fixed in ${bug.fixed_in}` : ''}`);
  } else {
    console.log('Usage: node scripts/bug-log.mjs add "title" [--severity high] [--page player] [--reporter "name"] [--details "..."]\n'
      + '       node scripts/bug-log.mjs list [--status open] [--severity high]\n'
      + '       node scripts/bug-log.mjs set <bug_id> [--status fixed] [--severity low] [--fixed-in "PR #41"] [--details "..."]');
  }
}

runScript(main);
