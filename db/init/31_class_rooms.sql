-- CR04, CR05 & CR17: Class Mood Room tables, CHECK constraints, group blend SQL view, and plan limits.
-- Idempotent: safe to run multiple times without error.

BEGIN;

CREATE TABLE IF NOT EXISTS class_rooms (
  room_id      VARCHAR(40)  PRIMARY KEY,
  host_user_id VARCHAR(40)  NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  code         CHAR(6)      NOT NULL UNIQUE,
  status       VARCHAR(16)  NOT NULL DEFAULT 'open'
                            CHECK (status IN ('open', 'locked', 'ended')),
  max_guests   INT          NOT NULL DEFAULT 60
                            CHECK (max_guests BETWEEN 3 AND 120),
  expires_at   TIMESTAMPTZ  NOT NULL,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  ended_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_class_rooms_code   ON class_rooms (code);
CREATE INDEX IF NOT EXISTS idx_class_rooms_expiry ON class_rooms (expires_at);

CREATE TABLE IF NOT EXISTS class_room_votes (
  room_id    VARCHAR(40)  NOT NULL REFERENCES class_rooms(room_id) ON DELETE CASCADE,
  guest_id   VARCHAR(40)  NOT NULL,
  guest_name VARCHAR(48)  NOT NULL,
  mood_label VARCHAR(16)  NOT NULL
                          CHECK (mood_label IN ('happy', 'calm', 'sad', 'energetic', 'stressed')),
  energy     INT          NOT NULL DEFAULT 50
                          CHECK (energy BETWEEN 0 AND 100),
  emoji      VARCHAR(8)   CHECK (emoji IS NULL OR emoji IN ('🌊', '✨', '☀️', '🌧️', '⚡', '🎧')),
  voted_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, guest_id)
);

CREATE INDEX IF NOT EXISTS idx_class_room_votes_room_time
  ON class_room_votes (room_id, voted_at DESC);

CREATE TABLE IF NOT EXISTS class_room_removed_guests (
  room_id    VARCHAR(40) NOT NULL REFERENCES class_rooms(room_id) ON DELETE CASCADE,
  guest_id   VARCHAR(40) NOT NULL,
  removed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, guest_id)
);

-- CR05: Group blend view — maps each vote to 4D mood centroids, averages with capped per-vote weight,
-- picks the nearest mood label, and computes a 0..100 class satisfaction score.
CREATE OR REPLACE VIEW v_class_room_blend AS
WITH vote_vecs AS (
  SELECT
    v.room_id,
    v.guest_id,
    v.mood_label,
    v.energy,
    CASE v.mood_label
      WHEN 'happy'     THEN  0.75
      WHEN 'calm'      THEN  0.35
      WHEN 'sad'       THEN -0.75
      WHEN 'energetic' THEN  0.55
      WHEN 'stressed'  THEN -0.55
    END AS pleasantness,
    CASE v.mood_label
      WHEN 'happy'     THEN  0.45
      WHEN 'calm'      THEN -0.60
      WHEN 'sad'       THEN -0.45
      WHEN 'energetic' THEN  0.85
      WHEN 'stressed'  THEN  0.55
    END AS arousal,
    CASE v.mood_label
      WHEN 'happy'     THEN -0.40
      WHEN 'calm'      THEN -0.70
      WHEN 'sad'       THEN  0.35
      WHEN 'energetic' THEN -0.10
      WHEN 'stressed'  THEN  0.85
    END AS stress,
    CASE v.mood_label
      WHEN 'happy'     THEN  0.50
      WHEN 'calm'      THEN -0.25
      WHEN 'sad'       THEN -0.45
      WHEN 'energetic' THEN  0.60
      WHEN 'stressed'  THEN -0.35
    END AS social
  FROM class_room_votes v
),
agg AS (
  SELECT
    room_id,
    COUNT(*)::int AS vote_count,
    -- Cap single-vote pull by dividing by GREATEST(COUNT(*), 3)
    SUM(pleasantness) / GREATEST(COUNT(*), 3)::float8 AS avg_pleasantness,
    SUM(arousal)      / GREATEST(COUNT(*), 3)::float8 AS avg_arousal,
    SUM(stress)       / GREATEST(COUNT(*), 3)::float8 AS avg_stress,
    SUM(social)       / GREATEST(COUNT(*), 3)::float8 AS avg_social,
    ROUND(AVG(energy))::int AS avg_energy
  FROM vote_vecs
  GROUP BY room_id
),
distances AS (
  SELECT
    vv.room_id,
    AVG(
      SQRT(
        (POWER(vv.pleasantness - a.avg_pleasantness, 2) +
         POWER(vv.arousal      - a.avg_arousal,      2) +
         POWER(vv.stress       - a.avg_stress,       2) +
         POWER(vv.social       - a.avg_social,       2)) / 4.0
      )
    ) AS avg_dist
  FROM vote_vecs vv
  JOIN agg a ON a.room_id = vv.room_id
  GROUP BY vv.room_id
),
centroids (mood_label, p, a, st, so) AS (
  VALUES
    ('happy',      0.75,  0.45, -0.40,  0.50),
    ('calm',       0.35, -0.60, -0.70, -0.25),
    ('sad',       -0.75, -0.45,  0.35, -0.45),
    ('energetic',  0.55,  0.85, -0.10,  0.60),
    ('stressed',  -0.55,  0.55,  0.85, -0.35)
)
SELECT
  a.room_id,
  a.vote_count,
  (a.vote_count < 3) AS waiting_for_more,
  ROUND(a.avg_pleasantness::numeric, 3)::float8 AS pleasantness,
  ROUND(a.avg_arousal::numeric, 3)::float8      AS arousal,
  ROUND(a.avg_stress::numeric, 3)::float8       AS stress,
  ROUND(a.avg_social::numeric, 3)::float8       AS social,
  a.avg_energy,
  (
    SELECT c.mood_label
    FROM centroids c
    ORDER BY
      POWER(a.avg_pleasantness - c.p,  2) +
      POWER(a.avg_arousal      - c.a,  2) +
      POWER(a.avg_stress       - c.st, 2) +
      POWER(a.avg_social       - c.so, 2) ASC
    LIMIT 1
  ) AS blended_mood,
  GREATEST(0, LEAST(100, ROUND((1.0 - COALESCE(d.avg_dist, 0) / 1.5) * 100)))::int AS class_satisfaction
FROM agg a
LEFT JOIN distances d ON d.room_id = a.room_id;

-- CR17: Widen metric CHECK on BOTH plan_limits and usage_counters (per 08_plans.sql),
-- then seed Free (1/day) and Premium (unlimited) plan limits for Class Mood Rooms.
ALTER TABLE plan_limits DROP CONSTRAINT IF EXISTS plan_limits_metric_check;
ALTER TABLE plan_limits ADD CONSTRAINT plan_limits_metric_check
  CHECK (metric IN ('refreshes', 'skips', 'journeys', 'playlists', 'prompt_playlists', 'public_playlists', 'class_rooms_per_day'));

ALTER TABLE usage_counters DROP CONSTRAINT IF EXISTS usage_counters_metric_check;
ALTER TABLE usage_counters ADD CONSTRAINT usage_counters_metric_check
  CHECK (metric IN ('refreshes', 'skips', 'journeys', 'playlists', 'prompt_playlists', 'public_playlists', 'class_rooms_per_day'));

INSERT INTO plan_limits (plan_id, metric, limit_value)
VALUES
  ('plan_free',    'class_rooms_per_day', 1),
  ('plan_premium', 'class_rooms_per_day', NULL)
ON CONFLICT (plan_id, metric) DO NOTHING;

COMMIT;
