-- Phase 3 Schema Migration (Tasks A102 - A109)
-- Safe and idempotent to run multiple times.

-- 1) A102 & A103: user_profile flags (habit_learning_enabled defaults to FALSE per privacy policy)
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS show_everything BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS habit_learning_enabled BOOLEAN NOT NULL DEFAULT false;

-- 2) A102: user_language_profile
CREATE TABLE IF NOT EXISTS user_language_profile (
  user_id     TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  language    TEXT NOT NULL,
  weight      DOUBLE PRECISION NOT NULL DEFAULT 0,
  play_count  INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, language)
);
CREATE INDEX IF NOT EXISTS idx_user_lang_profile_user ON user_language_profile (user_id, weight DESC);

-- 3) A103: behaviour event types + hour_of_day
ALTER TABLE events ADD COLUMN IF NOT EXISTS hour_of_day SMALLINT;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_event_type_check;
ALTER TABLE events ADD CONSTRAINT events_event_type_check CHECK (event_type IN (
  'impression', 'play_start', 'play_end', 'skip', 'replay',
  'like', 'add_to_playlist', 'share', 'checkin', 'not_my_mood',
  'taste_more', 'taste_less',
  'dwell', 'tap', 'scroll_past', 'search', 'view'
));
CREATE INDEX IF NOT EXISTS idx_events_user_type_time ON events (user_id, event_type, created_at DESC);

-- 4) A104: endless feed session pool (one cheap query per scroll page)
CREATE TABLE IF NOT EXISTS feed_sessions (
  session_id          TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  mood                TEXT,
  candidate_song_ids  TEXT[] NOT NULL DEFAULT '{}',
  shown_song_ids      TEXT[] NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feed_sessions_user ON feed_sessions (user_id, updated_at DESC);

-- 5) A105: dislike memory with strong/weak rows and decay expiry
CREATE TABLE IF NOT EXISTS user_dislikes (
  dislike_id   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  target_type  TEXT NOT NULL CHECK (target_type IN ('artist', 'genre', 'song')),
  target_id    TEXT NOT NULL,
  strength     TEXT NOT NULL CHECK (strength IN ('strong', 'weak')),
  weight       DOUBLE PRECISION NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_dislikes_active ON user_dislikes (user_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_dislikes_target ON user_dislikes (user_id, target_type, target_id);

-- 6) Tunable Phase 3 scoring weights (live-configurable without redeploying)
CREATE TABLE IF NOT EXISTS phase3_weights (
  weight_key  TEXT PRIMARY KEY,
  weight_val  DOUBLE PRECISION NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO phase3_weights (weight_key, weight_val) VALUES
  ('english_holdback_mult', 0.3),
  ('local_share_threshold', 0.7),
  ('strong_skip_artist_penalty', 0.5),
  ('strong_skip_genre_penalty', 0.2),
  ('strong_skip_decay_days', 7),
  ('weak_scroll_artist_penalty', 0.1),
  ('weak_scroll_genre_penalty', 0.05),
  ('weak_scroll_decay_days', 2),
  ('dislike_penalty_cap', 0.6)
ON CONFLICT (weight_key) DO NOTHING;
