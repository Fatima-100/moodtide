/* =====================================================================
   MoodTide Phase 2 — Block 12: Smart Browsing, Listening History & Context
   Tasks: A57-A62
   Location: db/init/20_block12_shelves_history_context.sql

   Safe to run again (idempotent). Run on local Docker or Neon:
     Get-Content db\init\20_block12_shelves_history_context.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
     psql "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f db/init/20_block12_shelves_history_context.sql
   ===================================================================== */

-- 1. A59: Enrich listening_history with rich source_context & mood_at_play + keyset pagination index
ALTER TABLE listening_history ADD COLUMN IF NOT EXISTS source_context TEXT;
ALTER TABLE listening_history ADD COLUMN IF NOT EXISTS mood_at_play TEXT;

DO $$ BEGIN
  ALTER TABLE listening_history
    ADD CONSTRAINT chk_lh_source_context
    CHECK (source_context IS NULL OR source_context IN ('suggestion', 'search', 'playlist', 'shelf', 'friend_share', 'autoplay', 'clip'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE listening_history
    ADD CONSTRAINT chk_lh_mood_at_play
    CHECK (mood_at_play IS NULL OR mood_at_play IN ('happy', 'calm', 'sad', 'energetic', 'stressed'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS ix_listening_history_user_played_id
  ON listening_history (user_id, played_at DESC, history_id DESC);

-- 2. A60: Per-user activity / context detection rules (Focus, Workout, Commute, Wind-down, Social)
CREATE TABLE IF NOT EXISTS user_context_rules (
  rule_id           TEXT         PRIMARY KEY,
  user_id           TEXT         NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  context_name      TEXT         NOT NULL CHECK (context_name IN ('focus', 'workout', 'commute', 'wind_down', 'social')),
  weight            NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK (weight BETWEEN 0.10 AND 2.00),
  suppressed_until  TIMESTAMPTZ,
  confirmed_count   INTEGER      NOT NULL DEFAULT 0,
  rejected_count    INTEGER      NOT NULL DEFAULT 0,
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (user_id, context_name)
);

CREATE INDEX IF NOT EXISTS ix_user_context_rules_user
  ON user_context_rules (user_id);

-- 3. A58: Allow taste_more / taste_less events in events table (if CHECK constraint exists)
DO $$ BEGIN
  ALTER TABLE events DROP CONSTRAINT IF EXISTS events_event_type_check;
  ALTER TABLE events ADD CONSTRAINT events_event_type_check
    CHECK (event_type IN (
      'impression', 'play_start', 'play_end', 'skip', 'replay',
      'like', 'add_to_playlist', 'share', 'checkin', 'not_my_mood',
      'taste_more', 'taste_less'
    ));
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

-- 4. A62: Composite index on events for fast session/context lookups
CREATE INDEX IF NOT EXISTS ix_events_user_type_created
  ON events (user_id, event_type, created_at DESC);

-- Verification check
SELECT to_regclass('public.user_context_rules') AS user_context_rules,
       (SELECT count(*) FROM information_schema.columns
        WHERE table_name = 'listening_history' AND column_name IN ('source_context', 'mood_at_play')) AS lh_new_cols;
