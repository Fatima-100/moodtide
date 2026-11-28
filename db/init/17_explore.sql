/* =====================================================================
   MoodTide exploration tuning   (task A41)
   Location: db/init/17_explore.sql   (runs after 16_beta.sql)

   users.explore_rate        : the share of a suggestion batch that is exploration (songs outside the user's top genres).
                               Starts at 0.20. Drops by 0.02 for every 20 plays, never below 0.10 (src/explore.js).
                               Rises by 0.05 after a week of low variety, never above 0.30.
   users.explore_boosted_at  : when the last low-variety raise happened, so it can happen at most once a week.
   suggestion_batches.explore_rate_used : the rate a batch was built with (NULL for batches built before A41 and for A40 "next picks").
   exploration_log (view)    : one row per exploration item ever suggested, and whether it was played (listened to 30 s or
                               to the end) and whether it was liked (rated 4 or 5 stars). No new write path: it reads
                               suggestions, listening_history and ratings.

   Safe to run again. Existing users get the rate their play count would have given them.
   Existing database, in PowerShell from the repo root:
       docker cp db/init/17_explore.sql moodtide-db:/tmp/17_explore.sql
       docker exec moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1 -f /tmp/17_explore.sql
   ===================================================================== */

ALTER TABLE users ADD COLUMN IF NOT EXISTS explore_rate numeric(3,2) NOT NULL DEFAULT 0.20;
ALTER TABLE users ADD COLUMN IF NOT EXISTS explore_boosted_at timestamptz;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_explore_rate_range CHECK (explore_rate BETWEEN 0.10 AND 0.30);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE suggestion_batches ADD COLUMN IF NOT EXISTS explore_rate_used numeric(3,2);

-- users that already have plays: the rate their play count gives them (a boosted user keeps the stored value)
UPDATE users u
SET explore_rate = GREATEST(0.10, 0.20 - 0.02 * (c.n / 20))
FROM (SELECT user_id, count(*) AS n FROM listening_history WHERE completed OR listened_sec >= 30 GROUP BY user_id) c
WHERE c.user_id = u.user_id AND u.explore_boosted_at IS NULL;

CREATE OR REPLACE VIEW exploration_log AS
SELECT sg.suggestion_id, b.user_id, sg.batch_id, sg.song_id, b.created_at AS shown_at, b.explore_rate_used, sg.outcome,
       EXISTS (SELECT 1 FROM listening_history h
               WHERE h.suggestion_id = sg.suggestion_id AND (h.completed OR h.listened_sec >= 30)) AS played,
       EXISTS (SELECT 1 FROM ratings r
               WHERE r.suggestion_id = sg.suggestion_id AND r.stars >= 4) AS liked
FROM suggestions sg
JOIN suggestion_batches b ON b.batch_id = sg.batch_id
WHERE sg.is_exploration;

-- Check: expected  users_without_rate 0 | rate_range 0.10 .. 0.30
SELECT (SELECT count(*) FROM users WHERE explore_rate IS NULL) AS users_without_rate,
       (SELECT min(explore_rate) FROM users) AS lowest_rate, (SELECT max(explore_rate) FROM users) AS highest_rate,
       (SELECT count(*) FROM exploration_log) AS exploration_items;
