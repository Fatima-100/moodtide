#!/usr/bin/env node
// MoodTide A97: Multi-Persona Phase 2 Demo Seeder (idempotent).
// Creates 4 demo personas ready for the 12-minute flagship presentation:
//   1. fatima_demo@moodtide.com (Night Owl Student, Premium, friend of zain)
//   2. zain_demo@moodtide.com   (Explorer Working Pro, Free, friend of fatima)
//   3. amna_demo@moodtide.com   (Fresh Step-0 account for live sign-up/onboarding demo)
//   4. admin@moodtide.com       (Existing seeded admin)
//
// Usage (from moodtide-backend/server):
//   node scripts/seed-phase2-demo.mjs
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { runScript } from './lib/db.js';
import { query } from '../src/db.js';
import { newId } from '../src/util.js';

const DEMO_PASS = process.env.DEMO_SEED_PASSWORD || 'moodtide-demo-2026';

async function ensureUser({ id, username, email, handle, ageBand, profession, city, isPremium, onboardingStep }) {
  const hash = bcrypt.hashSync(DEMO_PASS, 10);
  await query(
    `INSERT INTO users (user_id, role_id, username, email, password_hash, experiment_group, region_pref, tz, created_at)
     VALUES (@id, 'rol_2', @n, @e, @h, 'B', 'pakistani', 'Asia/Karachi', now() - interval '20 days')
     ON CONFLICT (user_id) DO NOTHING`,
    { id, n: username, e: email, h: hash }
  );
  await query(
    `INSERT INTO user_profile (user_id, handle, display_name, age_band, profession, city, languages, onboarding_step, updated_at)
     VALUES (@id, @hdl, @n, @age, @prof, @city, ARRAY['urdu','english'], @step, now())
     ON CONFLICT (user_id) DO UPDATE SET handle = EXCLUDED.handle, onboarding_step = EXCLUDED.onboarding_step`,
    { id, hdl: handle, n: username, age: ageBand, prof: profession, city, step: onboardingStep }
  );
  if (isPremium) {
    await query(`UPDATE subscriptions SET status = 'cancelled' WHERE user_id = @id AND status = 'active'`, { id });
    await query(
      `INSERT INTO subscriptions (subscription_id, user_id, plan_id, status, started_at, ends_at)
       VALUES (@sid, @id, 'plan_premium', 'active', now(), now() + interval '30 days')
       ON CONFLICT DO NOTHING`,
      { sid: newId('sub'), id }
    );
  }
}

async function main() {
  await ensureUser({
    id: 'usr_demo_fatima', username: 'Fatima', email: 'fatima_demo@moodtide.com',
    handle: 'fatima_demo', ageBand: '18_24', profession: 'student', city: 'Lahore', isPremium: true, onboardingStep: 4,
  });
  await ensureUser({
    id: 'usr_demo_zain', username: 'Zain', email: 'zain_demo@moodtide.com',
    handle: 'zain_demo', ageBand: '25_34', profession: 'working_professional', city: 'Karachi', isPremium: false, onboardingStep: 4,
  });
  await ensureUser({
    id: 'usr_demo_amna', username: 'Amna', email: 'amna_demo@moodtide.com',
    handle: 'amna_demo', ageBand: '18_24', profession: 'student', city: 'Islamabad', isPremium: false, onboardingStep: 0,
  });

  // Make Fatima & Zain accepted friends (if friendships table exists)
  if ((await query(`SELECT to_regclass('public.friendships') IS NOT NULL AS ok`))[0].ok) {
    await query(
      `INSERT INTO friendships (friendship_id, requester_id, addressee_id, status, created_at, updated_at)
       VALUES ('frd_demo_fz', 'usr_demo_fatima', 'usr_demo_zain', 'accepted', now(), now())
       ON CONFLICT (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id)) DO NOTHING`
    );
  }
  console.log('Seeded Phase 2 demo personas: fatima_demo, zain_demo, amna_demo (password from DEMO_SEED_PASSWORD or default).');
}

runScript(main);
