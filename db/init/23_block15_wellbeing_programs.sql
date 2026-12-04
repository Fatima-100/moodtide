/* =====================================================================
   MoodTide Phase 2 — Block 15: Wellbeing Check, Safety Path & Goal Programs
   Tasks: A76 (isolated wellbeing schema), A80 (7-day goal programs)
   Location: db/init/23_block15_wellbeing_programs.sql

   Privacy guarantees:
     - ZERO foreign keys from any social, playlist, or public profile table to wellbeing_*
     - Admin aggregate view v_admin_wellbeing_summary only returns groups with >= 10 distinct users
     - Deleting a user cascades and removes all wellbeing records

   Safe to run again (idempotent). Run on local Docker or Neon:
     Get-Content db\init\23_block15_wellbeing_programs.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
   ===================================================================== */

-- 1. Opt-in wellbeing consent & privacy preferences
CREATE TABLE IF NOT EXISTS wellbeing_consent (
  user_id               TEXT        PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  consented_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  age_18_confirmed      BOOLEAN     NOT NULL DEFAULT false,
  keep_raw_answers      BOOLEAN     NOT NULL DEFAULT false,
  use_for_calmer_music  BOOLEAN     NOT NULL DEFAULT false,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Isolated wellbeing check summaries (raw_answers stays NULL unless user explicitly opts in)
CREATE TABLE IF NOT EXISTS wellbeing_checks (
  check_id     TEXT        PRIMARY KEY,
  user_id      TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  level        TEXT        NOT NULL CHECK (level IN ('gentle', 'phq2', 'phq9', 'gad2', 'gad7')),
  score        INTEGER     NOT NULL CHECK (score >= 0),
  band         TEXT        NOT NULL CHECK (band IN ('doing_okay', 'bit_stretched', 'carrying_a_lot', 'low', 'mild', 'moderate', 'elevated')),
  raw_answers  JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_wellbeing_checks_user_created ON wellbeing_checks (user_id, created_at DESC);

-- 3. Per-user dismissal/snooze preferences for kindness suggestion cards
CREATE TABLE IF NOT EXISTS wellbeing_suggestion_prefs (
  user_id         TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  suggestion_key  TEXT        NOT NULL CHECK (suggestion_key IN ('call_friend', 'breathing_break', 'walk_or_trip', 'sleep_mode', 'professional_directory', 'share_mood')),
  muted           BOOLEAN     NOT NULL DEFAULT false,
  snoozed_until   TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, suggestion_key)
);

-- 4. Admin-only aggregate view: returns counts ONLY for groups with >= 10 distinct users
CREATE OR REPLACE VIEW v_admin_wellbeing_summary AS
SELECT level,
       band,
       count(DISTINCT user_id)::int AS users,
       count(*)::int                AS checks
FROM wellbeing_checks
GROUP BY level, band
HAVING count(DISTINCT user_id) >= 10;

-- 5. A80: 7-Day Goal Programs (Premium SaaS perk)
CREATE TABLE IF NOT EXISTS goal_programs (
  program_id   TEXT        PRIMARY KEY,
  slug         TEXT        NOT NULL UNIQUE,
  title        TEXT        NOT NULL,
  description  TEXT        NOT NULL,
  days_count   INTEGER     NOT NULL DEFAULT 7 CHECK (days_count BETWEEN 1 AND 30),
  is_premium   BOOLEAN     NOT NULL DEFAULT true,
  free_preview_days INTEGER NOT NULL DEFAULT 0 CHECK (free_preview_days >= 0),
  schedule     JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_program_progress (
  user_id         TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  program_id      TEXT        NOT NULL REFERENCES goal_programs(program_id) ON DELETE CASCADE,
  current_day     INTEGER     NOT NULL DEFAULT 1 CHECK (current_day >= 1),
  completed_days  INTEGER[]   NOT NULL DEFAULT '{}',
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, program_id)
);

-- Seed 3 flagship 7-day goal programs (idempotent)
INSERT INTO goal_programs (program_id, slug, title, description, days_count, is_premium, free_preview_days, schedule) VALUES
('prog_calm_7', '7-day-calm', '7-Day Calm',
 'Seven gentle days of breathing breaks, slow acoustic tracks, and evening wind-downs. Day 1 is free for everyone.',
 7, true, 1,
 '[{"day":1,"title":"Arrive and breathe","mood":"calm","activity":"2-min breathing break + 15 min calm mix"},
   {"day":2,"title":"Unclench your shoulders","mood":"calm","activity":"Slow ghazals or acoustic instrumental"},
   {"day":3,"title":"Quiet afternoon reset","mood":"calm","activity":"Mid-day 10-min mindful listen"},
   {"day":4,"title":"Notice one good song","mood":"happy","activity":"Save a 1-line journal note"},
   {"day":5,"title":"Friday reflection","mood":"calm","activity":"Peaceful devotional or ambient set"},
   {"day":6,"title":"Walk without rushing","mood":"calm","activity":"20-min walking mix"},
   {"day":7,"title":"Gentle week wrap-up","mood":"calm","activity":"Review your mood map and celebrate"}]'::jsonb),

('prog_focus_7', 'deep-focus-week', 'Deep Focus Week',
 'Build steady 40-minute study and coding blocks with low-distraction instrumentals and lo-fi.',
 7, true, 0,
 '[{"day":1,"title":"One clean 25-min block","mood":"calm","activity":"Focus timer + instrumental mix"},
   {"day":2,"title":"Beat the afternoon dip","mood":"calm","activity":"Steady mid-tempo lo-fi"},
   {"day":3,"title":"Two Pomodoro rounds","mood":"calm","activity":"50-min study mix"},
   {"day":4,"title":"Zero-skip focus","mood":"calm","activity":"Familiar focus favourites"},
   {"day":5,"title":"Wrap up the week strong","mood":"energetic","activity":"Upbeat finish mix"},
   {"day":6,"title":"Creative exploration","mood":"happy","activity":"Fresh acoustic discoveries"},
   {"day":7,"title":"Rest your mind","mood":"calm","activity":"Light evening wind-down"}]'::jsonb),

('prog_sleep_7', 'better-sleep-7', 'Better Sleep',
 'Seven evenings of gradual tempo wind-down and sleep timers to help your mind settle.',
 7, true, 0,
 '[{"day":1,"title":"Set a 30-min sleep timer","mood":"calm","activity":"Slow tracks under 80 BPM"},
   {"day":2,"title":"Screen-off wind-down","mood":"calm","activity":"Breathing break + soft instrumental"},
   {"day":3,"title":"Release the day","mood":"calm","activity":"1-line journal note + calm mix"},
   {"day":4,"title":"Rain and acoustic night","mood":"calm","activity":"Low-energy acoustic playlist"},
   {"day":5,"title":"Quiet gratitude","mood":"calm","activity":"Peaceful evening reflection"},
   {"day":6,"title":"Deep rest rhythm","mood":"calm","activity":"Consistent bedtime audio cue"},
   {"day":7,"title":"Your sleep routine","mood":"calm","activity":"Save your favourite night mix"}]'::jsonb)
ON CONFLICT (program_id) DO NOTHING;

-- Verification check
SELECT to_regclass('public.wellbeing_consent')          AS wellbeing_consent,
       to_regclass('public.wellbeing_checks')           AS wellbeing_checks,
       to_regclass('public.wellbeing_suggestion_prefs') AS wellbeing_suggestion_prefs,
       to_regclass('public.goal_programs')              AS goal_programs,
       (SELECT count(*) FROM goal_programs)             AS seeded_programs;
