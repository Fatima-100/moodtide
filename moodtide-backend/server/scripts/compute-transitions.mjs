#!/usr/bin/env node
// MoodTide A63: rebuild song states and the transition model by hand.
//   node scripts/compute-transitions.mjs
// Run from moodtide-backend/server (needs DATABASE_URL or the DB_* variables, like the API).
// The nightly job (scripts/nightly.mjs) runs the same code every night.
import 'dotenv/config';
import { runScript } from './lib/db.js';
import { computeTransitions } from '../src/transitions.js';

async function main() {
  const t0 = Date.now();
  const r = await computeTransitions();
  console.log(`song states refreshed: ${r.states}`);
  console.log(`user transition rows:   ${r.userRows}`);
  console.log(`global transition rows: ${r.globalRows}`);
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

runScript(main);
