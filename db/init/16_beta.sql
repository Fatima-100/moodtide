/* =====================================================================
   MoodTide beta operations   (task A39)
   Location: db/init/16_beta.sql   (runs after 15_embeddings.sql)

   1. invites      invite codes for the closed beta
   2. users.invite_id   which invite a user signed up with
   3. beta_bugs    log of bugs reported by testers
   4. views        beta_users, beta_user_days, beta_dau, beta_retention, beta_weekly
                   (the numbers behind scripts/weekly-report.mjs)

   Safe to run again (IF NOT EXISTS / CREATE OR REPLACE). On an existing database, in PowerShell
   from the project root:
       Get-Content db\init\16_beta.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1

   WHO COUNTS AS A TESTER (view beta_users): users with the 'user' role whose email does not end in
   @example.com (the tests use that domain). Give your own test accounts the admin role or an
   @example.com address and they are left out of every number.

   WHAT COUNTS AS ACTIVE: a user is active on a day when they played a song (listening_history) or sent
   any event except 'impression' (a page showing a list is not use). Days are calendar days in the
   user's own time zone (users.tz), not UTC.
   ===================================================================== */

CREATE TABLE IF NOT EXISTS invites (
  invite_id   TEXT        PRIMARY KEY,
  code        TEXT        NOT NULL UNIQUE,
  note        TEXT,                                        -- who it is for, in your words
  max_uses    INTEGER     NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
  used_count  INTEGER     NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  expires_at  TIMESTAMPTZ,                                 -- NULL = never expires
  is_active   BOOLEAN     NOT NULL DEFAULT true,
  created_by  TEXT        REFERENCES users(user_id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT invites_used_within_max CHECK (used_count <= max_uses)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_id TEXT REFERENCES invites(invite_id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS beta_bugs (
  bug_id       TEXT        PRIMARY KEY,
  title        TEXT        NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  details      TEXT,
  page         TEXT,                                       -- screen or feature, e.g. 'player'
  reporter     TEXT,                                       -- the tester, in your words (name, WhatsApp...)
  severity     TEXT        NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'blocker')),
  status       TEXT        NOT NULL DEFAULT 'open'   CHECK (status IN ('open', 'investigating', 'fixed', 'wontfix', 'duplicate')),
  fixed_in     TEXT,                                       -- PR number or commit
  created_by   TEXT        REFERENCES users(user_id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_beta_bugs_status ON beta_bugs (status, severity);

-- ---------- views ----------
CREATE OR REPLACE VIEW beta_users AS
SELECT u.user_id,
       u.created_at,
       u.experiment_group,
       u.invite_id,
       COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi')                                              AS tz,
       (u.created_at AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::date           AS signup_day,
       (now()        AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::date           AS today_local
FROM users u
JOIN roles r ON r.role_id = u.role_id
WHERE r.role_name = 'user'
  AND lower(u.email) NOT LIKE '%@example.com';

-- one row per tester and local day on which they were active
CREATE OR REPLACE VIEW beta_user_days AS
WITH played AS (
  SELECT b.user_id,
         (lh.played_at AT TIME ZONE b.tz)::date AS day,
         count(*)::int                          AS plays,
         (count(*) FILTER (WHERE lh.completed))::int AS completed_plays
  FROM listening_history lh
  JOIN beta_users b ON b.user_id = lh.user_id
  GROUP BY b.user_id, (lh.played_at AT TIME ZONE b.tz)::date
), logged AS (
  SELECT b.user_id,
         (ev.created_at AT TIME ZONE b.tz)::date AS day,
         (count(*) FILTER (WHERE ev.event_type = 'play_start'))::int AS play_starts,
         (count(*) FILTER (WHERE ev.event_type = 'skip'))::int       AS skips
  FROM events ev
  JOIN beta_users b ON b.user_id = ev.user_id
  WHERE ev.event_type <> 'impression'
  GROUP BY b.user_id, (ev.created_at AT TIME ZONE b.tz)::date
)
SELECT COALESCE(p.user_id, l.user_id)        AS user_id,
       COALESCE(p.day, l.day)                AS day,
       COALESCE(p.plays, 0)                  AS plays,
       COALESCE(p.completed_plays, 0)        AS completed_plays,
       COALESCE(l.play_starts, 0)            AS play_starts,
       COALESCE(l.skips, 0)                  AS skips
FROM played p
FULL JOIN logged l ON l.user_id = p.user_id AND l.day = p.day;

CREATE OR REPLACE VIEW beta_dau AS
SELECT day, count(*)::int AS active_users, sum(plays)::int AS plays
FROM beta_user_days
GROUP BY day;

-- Day-1 / day-7 retention by signup day. "Returned" = active on exactly that local day after signup.
-- A user is only counted once that day is over in their own time zone ("measurable").
CREATE OR REPLACE VIEW beta_retention AS
SELECT b.signup_day,
       count(*)::int AS signups,
       (count(*) FILTER (WHERE b.today_local > b.signup_day + 1))::int AS d1_measurable,
       (count(*) FILTER (WHERE b.today_local > b.signup_day + 1 AND EXISTS (
           SELECT 1 FROM beta_user_days d WHERE d.user_id = b.user_id AND d.day = b.signup_day + 1)))::int AS d1_returned,
       (count(*) FILTER (WHERE b.today_local > b.signup_day + 7))::int AS d7_measurable,
       (count(*) FILTER (WHERE b.today_local > b.signup_day + 7 AND EXISTS (
           SELECT 1 FROM beta_user_days d WHERE d.user_id = b.user_id AND d.day = b.signup_day + 7)))::int AS d7_returned
FROM beta_users b
GROUP BY b.signup_day;

-- Per week (Monday start): new testers, active testers, plays, completion and skip rate.
-- skip rate = skip events / play_start events; it is NULL while no play_start events exist.
CREATE OR REPLACE VIEW beta_weekly AS
WITH wk AS (
  SELECT date_trunc('week', day)::date AS week_start,
         count(DISTINCT user_id)::int  AS active_users,
         sum(plays)::int               AS plays,
         sum(completed_plays)::int     AS completed_plays,
         sum(play_starts)::int         AS play_starts,
         sum(skips)::int               AS skips
  FROM beta_user_days
  GROUP BY date_trunc('week', day)::date
), nu AS (
  SELECT date_trunc('week', signup_day)::date AS week_start, count(*)::int AS new_users
  FROM beta_users
  GROUP BY date_trunc('week', signup_day)::date
)
SELECT COALESCE(wk.week_start, nu.week_start) AS week_start,
       COALESCE(nu.new_users, 0)              AS new_users,
       COALESCE(wk.active_users, 0)           AS active_users,
       COALESCE(wk.plays, 0)                  AS plays,
       COALESCE(wk.completed_plays, 0)        AS completed_plays,
       COALESCE(wk.play_starts, 0)            AS play_starts,
       COALESCE(wk.skips, 0)                  AS skips
FROM wk
FULL JOIN nu ON nu.week_start = wk.week_start;

-- Check: expected  invites | beta_bugs | 5 views
SELECT to_regclass('public.invites') AS invites,
       to_regclass('public.beta_bugs') AS beta_bugs,
       (SELECT count(*) FROM pg_views WHERE schemaname = 'public'
          AND viewname IN ('beta_users', 'beta_user_days', 'beta_dau', 'beta_retention', 'beta_weekly')) AS views;
