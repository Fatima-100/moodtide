-- FM03 & FM15: Add check-in source ('manual', 'voice', 'camera') and camera notice consent flag.
-- Strictly zero image/video columns anywhere in the database.
-- Idempotent: safe to run multiple times without error.

BEGIN;

ALTER TABLE mood_checkins
  ADD COLUMN IF NOT EXISTS source VARCHAR(16) NOT NULL DEFAULT 'manual';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_mood_checkins_source'
      AND conrelid = 'mood_checkins'::regclass
  ) THEN
    ALTER TABLE mood_checkins
      ADD CONSTRAINT chk_mood_checkins_source
      CHECK (source IN ('manual', 'voice', 'camera'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_mood_checkins_user_checked
  ON mood_checkins (user_id, checked_at DESC);

ALTER TABLE user_profile
  ADD COLUMN IF NOT EXISTS camera_mood_notice_accepted BOOLEAN NOT NULL DEFAULT false;

COMMIT;
