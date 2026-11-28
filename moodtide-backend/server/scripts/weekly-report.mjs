#!/usr/bin/env node
// =====================================================================
// MoodTide A39: weekly beta report. Run it every Friday and paste the output into the weekly review.
//
// Put this file in:  moodtide-backend/server/scripts/weekly-report.mjs
// Run it from:       moodtide-backend/server
//
//   node scripts/weekly-report.mjs                          (last 4 weeks, last 14 days)
//   node scripts/weekly-report.mjs --weeks 8 --days 30
//   node scripts/weekly-report.mjs --out reports/week-2026-12-04.txt    (also save the text to a file)
//
// Needs db/init/16_beta.sql to be loaded. Nothing is changed in the database.
// Who counts as a tester, and what "active" and "retention" mean: see the top of db/init/16_beta.sql.
// =====================================================================
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runScript } from './lib/db.js';
import { getFlags } from './lib/flags.js';
import { collect, render } from './lib/beta-report.js';

const f = getFlags();
const WEEKS = f.int('weeks', 4, 1, 52);
const DAYS = f.int('days', 14, 1, 120);
const OUT = f.opt('out', '');

async function main() {
  const text = `MoodTide beta report, ${new Date().toISOString().slice(0, 10)}\n${render(await collect({ weeks: WEEKS, days: DAYS }))}\n`;
  console.log(text);
  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, text);
    console.log(`Saved to ${OUT}`);
  }
}

runScript(main);
