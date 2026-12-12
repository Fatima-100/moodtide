BEGIN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS client_event_id text,
 ADD COLUMN IF NOT EXISTS decision_id text REFERENCES next_decisions(decision_id) ON DELETE CASCADE,
 ADD COLUMN IF NOT EXISTS model_version text;
CREATE UNIQUE INDEX IF NOT EXISTS events_retry ON events(user_id,client_event_id);
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_event_type_check;
ALTER TABLE events ADD CONSTRAINT events_event_type_check CHECK (event_type IN
 ('impression','play_start','play_end','skip','replay','like','add_to_playlist','share','checkin','not_my_mood','taste_more','taste_less','dwell','tap','scroll_past','search','view','playback_error'));
ALTER TABLE next_decisions ADD COLUMN IF NOT EXISTS goal text,
 ADD COLUMN IF NOT EXISTS play_recorded boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS replay_candidates jsonb,
 ADD COLUMN IF NOT EXISTS playback_failed boolean NOT NULL DEFAULT false;
ALTER TABLE wellbeing_consent ADD COLUMN IF NOT EXISTS consent_version integer NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS external_processing boolean NOT NULL DEFAULT false;
ALTER TABLE wellbeing_checks ADD COLUMN IF NOT EXISTS form_version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS support_usage (
 user_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 minute_start timestamptz NOT NULL, requests integer NOT NULL,
 day_start date NOT NULL, reserved_tokens integer NOT NULL);
COMMIT;
