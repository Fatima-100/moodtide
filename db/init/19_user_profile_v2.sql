/* =====================================================================
   MoodTide Phase 2 — User Profile v2, Artist Affinity & Password Resets
   Tasks: A51 (profile schema & under-18 gates) and A54 (password resets)
   Location: db/init/19_user_profile_v2.sql   (runs after 18_audius_tags.sql)

   Safe to run again (idempotent). Run on local Docker or Neon:
     Get-Content db\init\19_user_profile_v2.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
     psql "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f db/init/19_user_profile_v2.sql
   ===================================================================== */

-- 1. Rich user profile (extends users without breaking Phase 1 queries)
CREATE TABLE IF NOT EXISTS user_profile (
  user_id                TEXT         PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  handle                 TEXT,
  display_name           TEXT,
  age_band               TEXT         CHECK (age_band IN ('under_18', '18_24', '25_34', '35_44', '45_plus')),
  profession             TEXT         CHECK (profession IN ('student', 'working_professional', 'creative_artist', 'freelancer', 'homemaker', 'between_jobs', 'other')),
  relationship_status    TEXT         NOT NULL DEFAULT 'prefer_not_to_say'
                                      CHECK (relationship_status IN ('single', 'in_a_relationship', 'engaged', 'married', 'prefer_not_to_say')),
  personalise_with_status BOOLEAN     NOT NULL DEFAULT false,
  city                   TEXT,
  languages              TEXT[]       NOT NULL DEFAULT '{}',
  purposes               TEXT[]       NOT NULL DEFAULT '{}',
  listen_times           TEXT[]       NOT NULL DEFAULT '{}',
  adventurousness        NUMERIC(3,2) NOT NULL DEFAULT 0.50 CHECK (adventurousness BETWEEN 0 AND 1),
  profile_visibility     TEXT         NOT NULL DEFAULT 'friends_only'
                                      CHECK (profile_visibility IN ('friends_only', 'public')),
  history_paused         BOOLEAN      NOT NULL DEFAULT false,
  autoplay_enabled       BOOLEAN      NOT NULL DEFAULT true,
  autoplay_library_only  BOOLEAN      NOT NULL DEFAULT false,
  prayer_aware           BOOLEAN      NOT NULL DEFAULT false,
  onboarding_step        INTEGER      NOT NULL DEFAULT 0 CHECK (onboarding_step BETWEEN 0 AND 4),
  updated_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Handle format: 3-20 alphanumeric or underscore characters
  CONSTRAINT chk_user_profile_handle_fmt
    CHECK (handle IS NULL OR handle ~ '^[a-zA-Z0-9_]{3,20}$'),

  -- Under-18 safety gate enforced at database level:
  -- no relationship status, no status personalisation, and friends-only profile
  CONSTRAINT chk_user_profile_under18
    CHECK (
      age_band IS DISTINCT FROM 'under_18'
      OR (
        relationship_status = 'prefer_not_to_say'
        AND personalise_with_status = false
        AND profile_visibility = 'friends_only'
      )
    )
);

-- Case-insensitive unique handle index
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_profile_handle
  ON user_profile (lower(handle))
  WHERE handle IS NOT NULL;

-- 2. Onboarding seed artists (up to 5 favourite artists picked at sign-up)
CREATE TABLE IF NOT EXISTS user_seed_artists (
  user_id     TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  artist_id   TEXT        NOT NULL REFERENCES artists(artist_id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, artist_id)
);

-- 3. Per-user artist affinity (seeded in A53, updated by listening/feedback in Block 12+)
CREATE TABLE IF NOT EXISTS user_artist_affinity (
  user_id     TEXT         NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  artist_id   TEXT         NOT NULL REFERENCES artists(artist_id) ON DELETE CASCADE,
  score       NUMERIC(4,2) NOT NULL DEFAULT 3.00 CHECK (score BETWEEN 0 AND 5),
  play_count  INTEGER      NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, artist_id)
);

CREATE INDEX IF NOT EXISTS ix_user_artist_affinity_user_score
  ON user_artist_affinity (user_id, score DESC);

-- 4. Password reset tokens (task A54: SHA-256 hashed, 15-min expiry, single use)
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash  TEXT        PRIMARY KEY,
  user_id     TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_password_resets_user_created
  ON password_resets (user_id, created_at DESC);

-- 5. Allow Phase 2 adaptive exploration ceiling up to 0.35 (was 0.30 in A41)
DO $$ BEGIN
  ALTER TABLE users DROP CONSTRAINT IF EXISTS users_explore_rate_range;
  ALTER TABLE users ADD CONSTRAINT users_explore_rate_range CHECK (explore_rate BETWEEN 0.10 AND 0.35);
EXCEPTION WHEN undefined_column THEN NULL;
END $$;

-- Verification check
SELECT to_regclass('public.user_profile')         AS user_profile,
       to_regclass('public.user_seed_artists')    AS user_seed_artists,
       to_regclass('public.user_artist_affinity') AS user_artist_affinity,
       to_regclass('public.password_resets')      AS password_resets;
