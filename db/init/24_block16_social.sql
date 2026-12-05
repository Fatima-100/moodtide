/* =====================================================================
   MoodTide Phase 2 — Block 16: Social Layer, Public Playlists & Rooms
   Tasks: A82-A88
   Location: db/init/24_block16_social.sql

   Privacy guarantees:
     - ZERO links to wellbeing_* tables
     - Exact handle or invite token only (no user directory browsing)
     - 3 distinct reports automatically hide a public playlist until admin review

   Safe to run again (idempotent). Run on local Docker or Neon:
     Get-Content db\init\24_block16_social.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
   ===================================================================== */

-- 1. Extend playlists with visibility, public slug, and moderation auto-hide
ALTER TABLE playlists ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private';
ALTER TABLE playlists ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE playlists ADD COLUMN IF NOT EXISTS report_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE playlists ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN
  ALTER TABLE playlists ADD CONSTRAINT chk_playlists_visibility
    CHECK (visibility IN ('private', 'friends', 'public'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_playlists_slug
  ON playlists (lower(slug))
  WHERE slug IS NOT NULL;

-- 2. Friendships (at most one row per unordered pair of users)
CREATE TABLE IF NOT EXISTS friendships (
  friendship_id  TEXT        PRIMARY KEY,
  requester_id   TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  addressee_id   TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status         TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (requester_id <> addressee_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_friendships_pair
  ON friendships (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id));

-- 3. User blocks
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id  TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  blocked_id  TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- 4. Signed friend invite tokens (QR / link sharing)
CREATE TABLE IF NOT EXISTS friend_invites (
  token       TEXT        PRIMARY KEY,
  user_id     TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Unified sharing inbox (friend requests, shares, song requests, replies)
CREATE TABLE IF NOT EXISTS inbox_items (
  item_id       TEXT        PRIMARY KEY,
  recipient_id  TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  sender_id     TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  kind          TEXT        NOT NULL CHECK (kind IN ('friend_request', 'share', 'song_request', 'reply')),
  payload       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  note          TEXT        CHECK (note IS NULL OR char_length(note) <= 140),
  status        TEXT        NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'accepted', 'dismissed', 'answered')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_inbox_recipient_created ON inbox_items (recipient_id, created_at DESC);

-- 6. Public playlist likes, copies (for 14-day Discover decay) & collaborators
CREATE TABLE IF NOT EXISTS playlist_likes (
  playlist_id  TEXT        NOT NULL REFERENCES playlists(playlist_id) ON DELETE CASCADE,
  user_id      TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, user_id)
);

CREATE TABLE IF NOT EXISTS playlist_copies (
  copy_id             TEXT        PRIMARY KEY,
  source_playlist_id  TEXT        NOT NULL REFERENCES playlists(playlist_id) ON DELETE CASCADE,
  user_id             TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS playlist_collaborators (
  playlist_id  TEXT        NOT NULL REFERENCES playlists(playlist_id) ON DELETE CASCADE,
  user_id      TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role         TEXT        NOT NULL DEFAULT 'editor' CHECK (role IN ('editor')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, user_id)
);

-- 7. Mood buddies (opt-in pair gentle nudges — zero wellbeing data shared)
CREATE TABLE IF NOT EXISTS mood_buddies (
  user_a        TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  user_b        TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  requested_by  TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status        TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);

-- 8. Bilingual English + Roman Urdu word filter (editable by admins)
CREATE TABLE IF NOT EXISTS word_filter (
  word        TEXT        PRIMARY KEY,
  lang        TEXT        NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'ur')),
  added_by    TEXT        REFERENCES users(user_id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO word_filter (word, lang) VALUES
  ('spammer', 'en'),
  ('scamlink', 'en'),
  ('hateword', 'en'),
  ('bakwas_abuse', 'ur')
ON CONFLICT (word) DO NOTHING;

-- 9. Social content reports (playlists, users, inbox items; 3 reports auto-hide a playlist)
CREATE TABLE IF NOT EXISTS social_reports (
  report_id    TEXT        PRIMARY KEY,
  reporter_id  TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  target_type  TEXT        NOT NULL CHECK (target_type IN ('playlist', 'user', 'inbox_item')),
  target_id    TEXT        NOT NULL,
  reason       TEXT        NOT NULL CHECK (reason IN ('spam', 'harassment', 'inappropriate', 'impersonation', 'other')),
  note         TEXT        CHECK (note IS NULL OR char_length(note) <= 500),
  status       TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reporter_id, target_type, target_id)
);

-- 10. Synchronized Listening Rooms (friends-only, fixed emoji reactions, no free chat)
CREATE TABLE IF NOT EXISTS listening_rooms (
  room_id           TEXT         PRIMARY KEY,
  host_user_id      TEXT         NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  name              TEXT         NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  current_song_id   TEXT         REFERENCES songs(song_id) ON DELETE SET NULL,
  position_sec      NUMERIC(8,2) NOT NULL DEFAULT 0,
  is_playing        BOOLEAN      NOT NULL DEFAULT false,
  queue             JSONB        NOT NULL DEFAULT '[]'::jsonb,
  members           JSONB        NOT NULL DEFAULT '[]'::jsonb,
  reactions         JSONB        NOT NULL DEFAULT '[]'::jsonb,
  max_listeners     INTEGER      NOT NULL DEFAULT 6 CHECK (max_listeners BETWEEN 2 AND 20),
  is_active         BOOLEAN      NOT NULL DEFAULT true,
  last_activity_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Verification check
SELECT to_regclass('public.friendships')     AS friendships,
       to_regclass('public.user_blocks')     AS user_blocks,
       to_regclass('public.inbox_items')     AS inbox_items,
       to_regclass('public.playlist_likes')  AS playlist_likes,
       to_regclass('public.mood_buddies')    AS mood_buddies,
       to_regclass('public.listening_rooms') AS listening_rooms;
