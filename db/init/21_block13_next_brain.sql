/* =====================================================================
   MoodTide Phase 2 — Block 13: The Next Song Brain & Taste Profile
   Tasks: A63 (song states + transitions), A64 (session intent log),
          A65/A66 (decision logging), A67 (adaptive 80/20 + contextual bandit),
          A68 (music profile view, listening styles, song journal)
   Location: db/init/21_block13_next_brain.sql   (runs after 20_block12_shelves_history_context.sql)

   Safe to run again (idempotent). Run on local Docker or Neon:
     Get-Content db\init\21_block13_next_brain.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
     psql "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f db/init/21_block13_next_brain.sql
   ===================================================================== */

/* ---------------------------------------------------------------------
   A63. Song states: genre x energy bucket x tempo bucket
   Buckets (keep in sync with src/transitions.js):
     energy: < 0.40 low | < 0.70 mid | else high
     tempo : < 90 slow  | < 120 mid  | else fast
   --------------------------------------------------------------------- */
CREATE TABLE IF NOT EXISTS song_state (
  song_id        TEXT        PRIMARY KEY REFERENCES songs(song_id) ON DELETE CASCADE,
  genre_id       TEXT        NOT NULL,
  content_type   TEXT        NOT NULL CHECK (content_type IN ('music', 'islamic')),
  energy_bucket  TEXT        NOT NULL CHECK (energy_bucket IN ('low', 'mid', 'high')),
  tempo_bucket   TEXT        NOT NULL CHECK (tempo_bucket IN ('slow', 'mid', 'fast')),
  state_key      TEXT        NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_song_state_state_key ON song_state (state_key, content_type);

CREATE OR REPLACE FUNCTION refresh_song_states() RETURNS bigint
LANGUAGE sql SET search_path = public AS $f$
  WITH up AS (
    INSERT INTO song_state (song_id, genre_id, content_type, energy_bucket, tempo_bucket, state_key, updated_at)
    SELECT s.song_id,
           COALESCE(gx.genre_id, 'gen_1'),
           s.content_type,
           b.eb, b.tb,
           COALESCE(gx.genre_id, 'gen_1') || '|' || b.eb || '|' || b.tb,
           now()
    FROM songs s
    JOIN song_features f ON f.song_id = s.song_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN f.energy < 0.40 THEN 'low' WHEN f.energy < 0.70 THEN 'mid' ELSE 'high' END AS eb,
             CASE WHEN f.tempo  < 90   THEN 'slow' WHEN f.tempo  < 120  THEN 'mid' ELSE 'fast' END AS tb
    ) b
    LEFT JOIN LATERAL (
      SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1
    ) gx ON true
    ON CONFLICT (song_id) DO UPDATE SET
      genre_id = EXCLUDED.genre_id,
      content_type = EXCLUDED.content_type,
      energy_bucket = EXCLUDED.energy_bucket,
      tempo_bucket = EXCLUDED.tempo_bucket,
      state_key = EXCLUDED.state_key,
      updated_at = now()
    RETURNING 1
  )
  SELECT count(*) FROM up;
$f$;

-- Transition counts: scope = 'global' or a user_id. time_bucket = morning | afternoon | evening | night
CREATE TABLE IF NOT EXISTS transition_counts (
  scope        TEXT        NOT NULL,
  from_state   TEXT        NOT NULL,
  to_state     TEXT        NOT NULL,
  time_bucket  TEXT        NOT NULL CHECK (time_bucket IN ('morning', 'afternoon', 'evening', 'night')),
  count        INTEGER     NOT NULL CHECK (count > 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, from_state, to_state, time_bucket)
);
CREATE INDEX IF NOT EXISTS ix_transition_counts_from ON transition_counts (from_state, scope);

/* ---------------------------------------------------------------------
   A64. Session intent log
   --------------------------------------------------------------------- */
CREATE TABLE IF NOT EXISTS user_intent_log (
  id          BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     TEXT         NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  session_id  TEXT,
  intent      TEXT         NOT NULL CHECK (intent IN ('focus', 'energise', 'wind_down', 'lift_mood', 'explore', 'comfort_replay')),
  confidence  NUMERIC(3,2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  signals     JSONB        NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_user_intent_log_user_created ON user_intent_log (user_id, created_at DESC);

/* ---------------------------------------------------------------------
   A65 / A66. Next Song Brain decisions and their real outcomes
   --------------------------------------------------------------------- */
CREATE TABLE IF NOT EXISTS next_decisions (
  decision_id       TEXT         PRIMARY KEY,
  user_id           TEXT         NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  session_id        TEXT,
  current_song_id   TEXT,
  chosen_song_id    TEXT         NOT NULL,
  chosen_state      TEXT,
  chosen_artist_id  TEXT,
  content_type      TEXT         NOT NULL DEFAULT 'music' CHECK (content_type IN ('music', 'islamic')),
  is_exploration    BOOLEAN      NOT NULL DEFAULT false,
  explore_rate      NUMERIC(3,2) NOT NULL,
  explore_mode      TEXT         NOT NULL CHECK (explore_mode IN ('fixed', 'adaptive', 'bandit', 'manual')),
  bandit_arm        NUMERIC(3,2),
  intent            TEXT         NOT NULL,
  time_bucket       TEXT         NOT NULL,
  confidence        NUMERIC(3,2) NOT NULL,
  model_version     TEXT         NOT NULL,
  reason            TEXT,
  features          JSONB        NOT NULL DEFAULT '{}'::jsonb,
  candidates_top10  JSONB        NOT NULL DEFAULT '[]'::jsonb,
  outcome           TEXT         NOT NULL DEFAULT 'pending'
                    CHECK (outcome IN ('pending', 'completed', 'quick_skip', 'skip', 'liked')),
  listened_sec      INTEGER,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  resolved_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_next_decisions_user_created ON next_decisions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_next_decisions_session ON next_decisions (user_id, session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_next_decisions_pending ON next_decisions (user_id, chosen_song_id) WHERE outcome = 'pending';

/* ---------------------------------------------------------------------
   A67. Adaptive 80/20 per user + Beta-Bernoulli bandit arms per (intent, time_bucket)
   --------------------------------------------------------------------- */
CREATE TABLE IF NOT EXISTS user_explore_rate (
  user_id          TEXT         PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  rate             NUMERIC(3,2) NOT NULL DEFAULT 0.20 CHECK (rate BETWEEN 0.10 AND 0.35),
  manual_override  NUMERIC(3,2) CHECK (manual_override IS NULL OR manual_override BETWEEN 0.10 AND 0.35),
  mode             TEXT         NOT NULL CHECK (mode IN ('fixed', 'adaptive', 'bandit')),
  last_acceptance  NUMERIC(5,4),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bandit_arms (
  intent       TEXT         NOT NULL,
  time_bucket  TEXT         NOT NULL,
  arm          NUMERIC(3,2) NOT NULL CHECK (arm IN (0.10, 0.20, 0.30)),
  alpha        NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (alpha > 0),
  beta         NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (beta > 0),
  pulls        INTEGER      NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (intent, time_bucket, arm)
);

/* ---------------------------------------------------------------------
   A68. Listening styles + song journal
   --------------------------------------------------------------------- */
CREATE TABLE IF NOT EXISTS user_styles (
  user_id      TEXT         NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  style_key    TEXT         NOT NULL CHECK (style_key IN ('night_owl', 'explorer', 'comfort_replayer', 'energizer', 'mellow_soul', 'focus_builder')),
  score        NUMERIC(4,3) NOT NULL DEFAULT 0,
  evidence     JSONB        NOT NULL DEFAULT '{}'::jsonb,
  hidden       BOOLEAN      NOT NULL DEFAULT false,
  computed_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, style_key)
);

CREATE TABLE IF NOT EXISTS song_journal (
  note_id     TEXT        PRIMARY KEY,
  user_id     TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  song_id     TEXT        NOT NULL REFERENCES songs(song_id) ON DELETE CASCADE,
  note        TEXT        NOT NULL CHECK (char_length(note) BETWEEN 1 AND 200),
  mood        TEXT        CHECK (mood IS NULL OR mood IN ('happy', 'calm', 'sad', 'energetic', 'stressed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_song_journal_user_created ON song_journal (user_id, created_at DESC);

/* ---------------------------------------------------------------------
   A68. One source of truth for 30-day music metrics (music only — devotional
   listening never shapes styles). NULL = every user (used by the materialized
   view), a user id = that user only (used live by GET /api/profile/stats).
   --------------------------------------------------------------------- */
CREATE OR REPLACE FUNCTION user_music_metrics(p_user text)
RETURNS TABLE (
  user_id            text,
  plays_30d          integer,
  minutes_30d        numeric,
  active_days        integer,
  distinct_artists   integer,
  distinct_genres    integer,
  skip_rate          numeric,
  completion_rate    numeric,
  replay_rate        numeric,
  night_share        numeric,
  avg_energy         numeric,
  avg_tempo          numeric,
  exploration_score  numeric,
  focus_sessions     integer,
  computed_at        timestamptz
)
LANGUAGE sql STABLE SET search_path = public AS $f$
  WITH plays AS (
    SELECT h.user_id, h.history_id, h.song_id, h.played_at, h.listened_sec, h.completed,
           (NOT h.completed AND h.listened_sec < 30) AS skipped,
           EXTRACT(HOUR FROM h.played_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS local_hour,
           (h.played_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::date AS local_day,
           s.artist_id, gx.genre_id, f.energy, f.tempo
    FROM listening_history h
    JOIN users u ON u.user_id = h.user_id
    JOIN songs s ON s.song_id = h.song_id
    LEFT JOIN song_features f ON f.song_id = h.song_id
    LEFT JOIN LATERAL (
      SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1
    ) gx ON true
    WHERE (p_user IS NULL OR h.user_id = p_user)
      AND h.played_at >= now() - interval '30 days'
      AND s.content_type = 'music'
  ),
  top3 AS (
    SELECT t.user_id, t.genre_id FROM (
      SELECT utp.user_id, utp.genre_id,
             row_number() OVER (PARTITION BY utp.user_id ORDER BY utp.affinity_score DESC, utp.play_count DESC, utp.genre_id) AS rn
      FROM user_taste_profile utp
      WHERE (p_user IS NULL OR utp.user_id = p_user)
    ) t WHERE t.rn <= 3
  ),
  marked AS (
    SELECT p.*,
           CASE WHEN lag(p.played_at) OVER w IS NULL
                  OR p.played_at - lag(p.played_at) OVER w > interval '20 minutes'
                THEN 1 ELSE 0 END AS new_session
    FROM plays p
    WINDOW w AS (PARTITION BY p.user_id ORDER BY p.played_at, p.history_id)
  ),
  numbered AS (
    SELECT m.*, sum(m.new_session) OVER (PARTITION BY m.user_id ORDER BY m.played_at, m.history_id) AS session_no
    FROM marked m
  ),
  sessions AS (
    SELECT n.user_id, n.session_no, sum(n.listened_sec) AS secs, avg(n.skipped::int) AS skip_rate
    FROM numbered n
    GROUP BY n.user_id, n.session_no
  )
  SELECT p.user_id,
         count(*)::int,
         round(sum(p.listened_sec) / 60.0, 1),
         count(DISTINCT p.local_day)::int,
         count(DISTINCT p.artist_id)::int,
         count(DISTINCT p.genre_id)::int,
         round(avg(p.skipped::int), 4),
         round(avg(p.completed::int), 4),
         round(1 - count(DISTINCT p.song_id)::numeric / count(*), 4),
         round(avg(CASE WHEN p.local_hour >= 22 OR p.local_hour < 4 THEN 1 ELSE 0 END), 4),
         round(avg(p.energy), 3),
         round(avg(p.tempo), 1),
         round(avg(CASE
                     WHEN NOT EXISTS (SELECT 1 FROM top3 t WHERE t.user_id = p.user_id) THEN 0
                     WHEN EXISTS (SELECT 1 FROM top3 t WHERE t.user_id = p.user_id AND t.genre_id = p.genre_id) THEN 0
                     ELSE 1 END), 4),
         (SELECT count(*) FROM sessions se
          WHERE se.user_id = p.user_id AND se.secs >= 2400 AND se.skip_rate < 0.10)::int,
         now()
  FROM plays p
  GROUP BY p.user_id;
$f$;

-- Nightly bulk profile (refreshed by scripts/nightly.mjs -> metricsJob refreshes every materialized view)
DROP MATERIALIZED VIEW IF EXISTS mv_user_music_profile;
CREATE MATERIALIZED VIEW mv_user_music_profile AS
  SELECT * FROM user_music_metrics(NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ux_mv_user_music_profile_user ON mv_user_music_profile (user_id);

-- Initial fill of song states
SELECT refresh_song_states() AS song_states_refreshed;

-- Verification check
SELECT to_regclass('public.song_state')         AS song_state,
       to_regclass('public.transition_counts')  AS transition_counts,
       to_regclass('public.user_intent_log')    AS user_intent_log,
       to_regclass('public.next_decisions')     AS next_decisions,
       to_regclass('public.user_explore_rate')  AS user_explore_rate,
       to_regclass('public.bandit_arms')        AS bandit_arms,
       to_regclass('public.user_styles')        AS user_styles,
       to_regclass('public.song_journal')       AS song_journal,
       to_regclass('public.mv_user_music_profile') AS mv_user_music_profile;
