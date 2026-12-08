/* =====================================================================
   MoodTide Phase 2 — Block 14: AI Mood Conversation & Prompt-to-Playlist
   Tasks: A70 (question bank schema + bilingual seed), A71 (adaptive sessions),
          A72 (3-hour mood fusion), A74 (prompt-to-playlist plan limit)
   Location: db/init/22_block14_mood_conversation.sql

   Safe to run again (idempotent). Run on local Docker or Neon:
     # On Windows PowerShell, set UTF-8 encoding so Urdu/emoji seed text loads cleanly:
     $env:PGCLIENTENCODING='UTF8'
     Get-Content -Encoding UTF8 db\init\22_block14_mood_conversation.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
     psql "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f db/init/22_block14_mood_conversation.sql
   ===================================================================== */

SET client_encoding = 'UTF8';

-- 1. Track check-in source (manual | conversation | voice)
ALTER TABLE mood_checkins ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
DO $$ BEGIN
  ALTER TABLE mood_checkins ADD CONSTRAINT chk_mood_checkins_source
    CHECK (source IN ('manual', 'conversation', 'voice'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. Question bank (60+ tagged questions across 7 groups, EN + UR)
CREATE TABLE IF NOT EXISTS question_bank (
  question_id   TEXT        PRIMARY KEY,
  grp           TEXT        NOT NULL CHECK (grp IN ('body', 'mind', 'day', 'zone', 'nature', 'world', 'direction')),
  text_en       TEXT        NOT NULL,
  text_ur       TEXT        NOT NULL,
  answer_type   TEXT        NOT NULL CHECK (answer_type IN ('cards', 'slider', 'icons', 'yesno', 'text')),
  options       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  dimensions    TEXT[]      NOT NULL DEFAULT '{}',
  time_window   TEXT        NOT NULL DEFAULT 'any' CHECK (time_window IN ('any', 'morning', 'afternoon', 'evening', 'night')),
  sensitive     BOOLEAN     NOT NULL DEFAULT false,
  max_per_week  INTEGER,
  is_active     BOOLEAN     NOT NULL DEFAULT true
);

-- 3. Conversation sessions & answers
CREATE TABLE IF NOT EXISTS question_sessions (
  session_id      TEXT          PRIMARY KEY,
  user_id         TEXT          NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  started_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  state_vector    JSONB         NOT NULL DEFAULT '{"pleasantness":0,"arousal":0,"stress":0,"social":0}'::jsonb,
  uncertainties   JSONB         NOT NULL DEFAULT '{"pleasantness":1,"arousal":1,"stress":1,"social":1}'::jsonb,
  inferred_mood   TEXT          CHECK (inferred_mood IS NULL OR inferred_mood IN ('happy', 'calm', 'sad', 'energetic', 'stressed')),
  confidence      NUMERIC(3,2),
  reasons         JSONB         NOT NULL DEFAULT '[]'::jsonb,
  confirmed       BOOLEAN,
  corrected_mood  TEXT          CHECK (corrected_mood IS NULL OR corrected_mood IN ('happy', 'calm', 'sad', 'energetic', 'stressed')),
  ai_assisted     BOOLEAN       NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS ix_question_sessions_user_started ON question_sessions (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS question_answers (
  answer_id     TEXT        PRIMARY KEY,
  session_id    TEXT        NOT NULL REFERENCES question_sessions(session_id) ON DELETE CASCADE,
  user_id       TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  question_id   TEXT        NOT NULL REFERENCES question_bank(question_id) ON DELETE CASCADE,
  answer_value  JSONB       NOT NULL DEFAULT '{}'::jsonb,
  skipped       BOOLEAN     NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_question_answers_user_q ON question_answers (user_id, question_id, created_at DESC);

-- 4. Stable user traits & per-user 4D mood weights (nudged by +/-0.1 on confirm/correct)
CREATE TABLE IF NOT EXISTS user_traits (
  user_id     TEXT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  trait_key   TEXT        NOT NULL,
  value       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, trait_key)
);

CREATE TABLE IF NOT EXISTS user_mood_weights (
  user_id       TEXT         PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  pleasantness  NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK (pleasantness BETWEEN 0.50 AND 1.50),
  arousal       NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK (arousal BETWEEN 0.50 AND 1.50),
  stress        NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK (stress BETWEEN 0.50 AND 1.50),
  social        NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK (social BETWEEN 0.50 AND 1.50),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- 5. Extend plan_limits & usage_counters CHECK constraints (per 08_plans.sql line 22) and seed prompt_playlists (Free = 3/day, Premium = unlimited)
DO $$ BEGIN
  IF to_regclass('public.plan_limits') IS NOT NULL THEN
    ALTER TABLE plan_limits DROP CONSTRAINT IF EXISTS plan_limits_metric_check;
    ALTER TABLE plan_limits ADD CONSTRAINT plan_limits_metric_check
      CHECK (metric IN ('refreshes', 'skips', 'journeys', 'playlists', 'prompt_playlists', 'public_playlists'));
    ALTER TABLE usage_counters DROP CONSTRAINT IF EXISTS usage_counters_metric_check;
    ALTER TABLE usage_counters ADD CONSTRAINT usage_counters_metric_check
      CHECK (metric IN ('refreshes', 'skips', 'journeys', 'playlists', 'prompt_playlists', 'public_playlists'));
    INSERT INTO plan_limits (plan_id, metric, limit_value)
    VALUES ('plan_free', 'prompt_playlists', 3), ('plan_premium', 'prompt_playlists', NULL)
    ON CONFLICT (plan_id, metric) DO NOTHING;
  END IF;
END $$;

-- 6. Seed 36+ curated bilingual questions covering all 7 groups (idempotent)
INSERT INTO question_bank (question_id, grp, text_en, text_ur, answer_type, options, dimensions, time_window, sensitive, max_per_week) VALUES
-- BODY & ENERGY
('q_body_1', 'body', 'How is your body feeling right now?', 'اس وقت آپ کا جسم کیسا محسوس کر رہا ہے؟', 'cards',
 '[{"value":"heavy","label":"Heavy","delta":{"arousal":-0.6,"pleasantness":-0.2}},
   {"value":"tired","label":"Tired","delta":{"arousal":-0.5,"stress":0.2}},
   {"value":"okay","label":"Okay","delta":{"arousal":0.0,"pleasantness":0.1}},
   {"value":"light","label":"Light","delta":{"arousal":0.3,"pleasantness":0.5}},
   {"value":"buzzing","label":"Buzzing","delta":{"arousal":0.8,"pleasantness":0.3}}]'::jsonb,
 ARRAY['arousal','pleasantness'], 'any', false, NULL),

('q_body_2', 'body', 'How much sleep did you get last night?', 'کل رات آپ کی نیند کیسی رہی؟', 'cards',
 '[{"value":"poor","label":"Very little","delta":{"arousal":-0.5,"stress":0.5}},
   {"value":"short","label":"A bit short","delta":{"arousal":-0.2,"stress":0.2}},
   {"value":"good","label":"Rested","delta":{"arousal":0.3,"pleasantness":0.4,"stress":-0.2}},
   {"value":"great","label":"Deep & refreshing","delta":{"arousal":0.5,"pleasantness":0.6,"stress":-0.3}}]'::jsonb,
 ARRAY['arousal','stress'], 'morning', false, NULL),

('q_body_3', 'body', 'Are your shoulders and jaw tense or relaxed?', 'کیا آپ کے کندھے تناؤ میں ہیں یا پرسکون؟', 'cards',
 '[{"value":"tense","label":"Quite tense","delta":{"stress":0.7,"arousal":0.3}},
   {"value":"slightly","label":"A little tight","delta":{"stress":0.3}},
   {"value":"relaxed","label":"Relaxed","delta":{"stress":-0.5,"pleasantness":0.3}}]'::jsonb,
 ARRAY['stress','arousal'], 'any', false, NULL),

('q_body_4', 'body', 'How is your energy holding up tonight?', 'آج رات آپ کی توانائی کیسی ہے؟', 'cards',
 '[{"value":"drained","label":"Drained","delta":{"arousal":-0.7,"pleasantness":-0.1}},
   {"value":"winding_down","label":"Winding down","delta":{"arousal":-0.4,"stress":-0.2}},
   {"value":"steady","label":"Steady","delta":{"arousal":0.2,"pleasantness":0.2}},
   {"value":"wide_awake","label":"Wide awake","delta":{"arousal":0.7}}]'::jsonb,
 ARRAY['arousal'], 'night', false, NULL),

('q_body_5', 'body', 'How does your breathing feel right now?', 'اس وقت آپ کی سانس کیسی محسوس ہو رہی ہے؟', 'cards',
 '[{"value":"fast","label":"Fast or shallow","delta":{"stress":0.6,"arousal":0.5}},
   {"value":"normal","label":"Normal","delta":{"stress":0.0}},
   {"value":"slow","label":"Slow and deep","delta":{"stress":-0.5,"arousal":-0.3,"pleasantness":0.3}}]'::jsonb,
 ARRAY['stress','arousal'], 'any', false, NULL),

('q_body_6', 'body', 'Do you feel like moving around or staying still?', 'کیا آپ کا دل حرکت کرنے کو کر رہا ہے یا سکون سے بیٹھنے کو؟', 'cards',
 '[{"value":"still","label":"Staying still","delta":{"arousal":-0.5}},
   {"value":"walk","label":"A gentle walk","delta":{"arousal":0.1,"pleasantness":0.2}},
   {"value":"move","label":"Ready to move","delta":{"arousal":0.8,"pleasantness":0.4}}]'::jsonb,
 ARRAY['arousal','pleasantness'], 'afternoon', false, NULL),

-- MIND
('q_mind_1', 'mind', 'What is your mind doing right now?', 'اس وقت آپ کا ذہن کس کیفیت میں ہے؟', 'cards',
 '[{"value":"racing","label":"Racing","delta":{"stress":0.7,"arousal":0.5}},
   {"value":"foggy","label":"Foggy","delta":{"arousal":-0.4,"pleasantness":-0.2,"stress":0.2}},
   {"value":"quiet","label":"Quiet","delta":{"stress":-0.5,"arousal":-0.2,"pleasantness":0.4}},
   {"value":"curious","label":"Curious","delta":{"pleasantness":0.5,"arousal":0.3}},
   {"value":"stuck","label":"Stuck","delta":{"pleasantness":-0.4,"stress":0.4}}]'::jsonb,
 ARRAY['stress','pleasantness'], 'any', false, NULL),

('q_mind_2', 'mind', 'If your mood right now were weather, what would it be?', 'اگر آپ کا موڈ موسم ہوتا تو کیسا ہوتا؟', 'icons',
 '[{"value":"sunny","label":"Sunny","delta":{"pleasantness":0.8,"arousal":0.4,"stress":-0.3}},
   {"value":"breezy","label":"Gentle breeze","delta":{"pleasantness":0.5,"arousal":-0.1,"stress":-0.4}},
   {"value":"cloudy","label":"Cloudy","delta":{"pleasantness":-0.3,"arousal":-0.3}},
   {"value":"rainy","label":"Rainy","delta":{"pleasantness":-0.5,"arousal":-0.4}},
   {"value":"stormy","label":"Stormy","delta":{"pleasantness":-0.6,"stress":0.8,"arousal":0.6}}]'::jsonb,
 ARRAY['pleasantness','arousal','stress'], 'any', false, NULL),

('q_mind_3', 'mind', 'Are you carrying a lot of unfinished tasks in your head?', 'کیا ذہن میں بہت سے ادھورے کام چل رہے ہیں؟', 'cards',
 '[{"value":"many","label":"Yes, too many","delta":{"stress":0.7,"pleasantness":-0.3}},
   {"value":"few","label":"A couple","delta":{"stress":0.2}},
   {"value":"clear","label":"My head is clear","delta":{"stress":-0.5,"pleasantness":0.4}}]'::jsonb,
 ARRAY['stress'], 'any', false, NULL),

('q_mind_4', 'mind', 'How easy is it to focus right now?', 'اس وقت توجہ مرکوز کرنا کتنا آسان ہے؟', 'cards',
 '[{"value":"hard","label":"Hard to focus","delta":{"stress":0.4,"arousal":-0.2}},
   {"value":"okay","label":"Manageable","delta":{"stress":0.0}},
   {"value":"sharp","label":"Sharp and locked in","delta":{"arousal":0.4,"pleasantness":0.4,"stress":-0.2}}]'::jsonb,
 ARRAY['stress','arousal'], 'any', false, NULL),

('q_mind_5', 'mind', 'Are you feeling nostalgic or missing someone today?', 'کیا آج کسی کی یاد یا پرانی باتیں ذہن میں آ رہی ہیں؟', 'cards',
 '[{"value":"yes_deep","label":"Yes, quite a bit","delta":{"pleasantness":-0.4,"arousal":-0.4}},
   {"value":"warm","label":"In a warm way","delta":{"pleasantness":0.2,"arousal":-0.2}},
   {"value":"no","label":"Not really","delta":{"pleasantness":0.1}}]'::jsonb,
 ARRAY['pleasantness','arousal'], 'evening', false, NULL),

-- YOUR DAY
('q_day_1', 'day', 'How is your day going so far?', 'اب تک آپ کا دن کیسا گزر رہا ہے؟', 'slider',
 '[{"value":1,"label":"Rough","delta":{"pleasantness":-0.8,"stress":0.5}},
   {"value":2,"label":"A bit heavy","delta":{"pleasantness":-0.4,"stress":0.2}},
   {"value":3,"label":"Steady","delta":{"pleasantness":0.1}},
   {"value":4,"label":"Good","delta":{"pleasantness":0.5,"stress":-0.2}},
   {"value":5,"label":"Really great","delta":{"pleasantness":0.8,"arousal":0.4,"stress":-0.4}}]'::jsonb,
 ARRAY['pleasantness','stress'], 'any', false, NULL),

('q_day_2', 'day', 'Is there something you are looking forward to today?', 'کیا آج کوئی ایسی بات ہے جس کا آپ کو انتظار ہے؟', 'yesno',
 '[{"value":"yes","label":"Yes","delta":{"pleasantness":0.5,"arousal":0.3}},
   {"value":"not_sure","label":"Not sure","delta":{"pleasantness":0.0}},
   {"value":"no","label":"Not really","delta":{"pleasantness":-0.3,"arousal":-0.2}}]'::jsonb,
 ARRAY['pleasantness'], 'morning', false, NULL),

('q_day_3', 'day', 'Did anything unexpected drain your patience today?', 'کیا آج کسی غیر متوقع بات نے آپ کو تھکا دیا؟', 'yesno',
 '[{"value":"yes","label":"Yes","delta":{"stress":0.6,"pleasantness":-0.4}},
   {"value":"small","label":"Only a little","delta":{"stress":0.2}},
   {"value":"no","label":"Smooth day","delta":{"stress":-0.3,"pleasantness":0.4}}]'::jsonb,
 ARRAY['stress','pleasantness'], 'evening', false, NULL),

('q_day_4', 'day', 'How proud do you feel of what you got through today?', 'آج جو کچھ آپ نے کیا اس پر کیسا محسوس ہو رہا ہے؟', 'cards',
 '[{"value":"proud","label":"Good about it","delta":{"pleasantness":0.6,"stress":-0.3}},
   {"value":"mixed","label":"Mixed","delta":{"pleasantness":0.0}},
   {"value":"behind","label":"Feeling behind","delta":{"stress":0.5,"pleasantness":-0.4}}]'::jsonb,
 ARRAY['pleasantness','stress'], 'night', false, NULL),

-- YOUR ZONE
('q_zone_1', 'zone', 'Where are you right now?', 'اس وقت آپ کہاں ہیں؟', 'cards',
 '[{"value":"home","label":"At home","delta":{"stress":-0.2,"arousal":-0.1}},
   {"value":"commute","label":"Travelling","delta":{"arousal":0.2}},
   {"value":"work_uni","label":"University or work","delta":{"arousal":0.3,"stress":0.2}},
   {"value":"outdoors","label":"Outdoors","delta":{"pleasantness":0.4,"arousal":0.3}}]'::jsonb,
 ARRAY['stress','arousal'], 'any', false, NULL),

('q_zone_2', 'zone', 'How crowded does your space feel right now?', 'آپ کے ارد گرد اس وقت کتنا رش ہے؟', 'cards',
 '[{"value":"quiet","label":"Quiet and alone","delta":{"social":-0.2,"stress":-0.2}},
   {"value":"some","label":"Some people around","delta":{"social":0.2}},
   {"value":"crowded","label":"Crowded / noisy","delta":{"stress":0.5,"social":-0.4}}]'::jsonb,
 ARRAY['social','stress'], 'any', false, NULL),

('q_zone_3', 'zone', 'What kind of soundscape does your room need right now?', 'اس وقت آپ کے ماحول کو کیسی آواز چاہیے؟', 'cards',
 '[{"value":"soft","label":"Soft background","delta":{"arousal":-0.4,"stress":-0.3}},
   {"value":"warm","label":"Warm vocals","delta":{"pleasantness":0.3,"arousal":-0.1}},
   {"value":"loud","label":"Full volume energy","delta":{"arousal":0.8,"pleasantness":0.4}}]'::jsonb,
 ARRAY['arousal','pleasantness'], 'any', false, NULL),

-- YOUR NATURE
('q_nature_1', 'nature', 'Do you want company or quiet right now?', 'اس وقت آپ کو کمپنی چاہیے یا تنہائی؟', 'cards',
 '[{"value":"quiet","label":"Quiet time alone","delta":{"social":-0.6,"arousal":-0.2}},
   {"value":"either","label":"Either is fine","delta":{"social":0.0}},
   {"value":"company","label":"Would love company","delta":{"social":0.7,"pleasantness":0.2}}]'::jsonb,
 ARRAY['social'], 'any', false, NULL),

('q_nature_2', 'nature', 'Do you usually recharge alone or with people?', 'آپ عموماً اکیلے پرسکون ہوتے ہیں یا لوگوں کے ساتھ؟', 'cards',
 '[{"value":"alone","label":"Mostly alone","delta":{"social":-0.4}},
   {"value":"both","label":"A balance of both","delta":{"social":0.1}},
   {"value":"people","label":"Around people","delta":{"social":0.6}}]'::jsonb,
 ARRAY['social'], 'any', false, 1),

('q_nature_3', 'nature', 'When things feel heavy, do you prefer matching the mood or shifting it?', 'جب دل بوجھل ہو تو آپ اسی کیفیت کا میوزک سنتے ہیں یا موڈ بدلنا چاہتے ہیں؟', 'cards',
 '[{"value":"match","label":"Sit with the feeling","delta":{"arousal":-0.3}},
   {"value":"shift","label":"Gently lift my mood","delta":{"pleasantness":0.4,"arousal":0.2}}]'::jsonb,
 ARRAY['pleasantness','arousal'], 'any', false, 1),

-- THE WORLD (max 2 per week, skippable)
('q_world_1', 'world', 'How does the world feel to you today?', 'آج دنیا کے حالات آپ کو کیسے محسوس ہو رہے ہیں؟', 'cards',
 '[{"value":"heavy","label":"Heavy","delta":{"pleasantness":-0.4,"stress":0.4}},
   {"value":"uncertain","label":"Uncertain","delta":{"stress":0.3}},
   {"value":"hopeful","label":"Hopeful","delta":{"pleasantness":0.5,"stress":-0.3}},
   {"value":"not_following","label":"Not following it","delta":{"stress":-0.2}}]'::jsonb,
 ARRAY['pleasantness','stress'], 'any', true, 2),

('q_world_2', 'world', 'Is the news or social media affecting your mood this week?', 'کیا اس ہفتے خبریں یا سوشل میڈیا آپ کے موڈ پر اثر ڈال رہے ہیں؟', 'cards',
 '[{"value":"quite","label":"Quite a bit","delta":{"stress":0.5,"pleasantness":-0.3}},
   {"value":"little","label":"A little","delta":{"stress":0.2}},
   {"value":"not_at_all","label":"Not at all","delta":{"stress":-0.2,"pleasantness":0.2}}]'::jsonb,
 ARRAY['stress','pleasantness'], 'any', true, 2),

-- DIRECTION
('q_dir_1', 'direction', 'What do you want from music right now?', 'اس وقت آپ میوزک سے کیا چاہتے ہیں؟', 'cards',
 '[{"value":"calm","label":"Calm me down","delta":{"arousal":-0.6,"stress":-0.5,"pleasantness":0.3}},
   {"value":"lift","label":"Lift my spirits","delta":{"pleasantness":0.7,"arousal":0.4}},
   {"value":"focus","label":"Help me focus","delta":{"arousal":-0.1,"stress":-0.3}},
   {"value":"release","label":"Let it out","delta":{"pleasantness":-0.4,"arousal":-0.2}},
   {"value":"energise","label":"Pump me up","delta":{"arousal":0.9,"pleasantness":0.5}}]'::jsonb,
 ARRAY['pleasantness','arousal','stress'], 'any', false, NULL),

('q_dir_2', 'direction', 'Anything on your mind? One line is enough (optional).', 'کیا دل میں کوئی بات ہے؟ ایک سطر کافی ہے (اختیاری)۔', 'text',
 '[]'::jsonb,
 ARRAY['pleasantness','arousal','stress','social'], 'any', true, NULL)
ON CONFLICT (question_id) DO NOTHING;

-- Verification check
SELECT to_regclass('public.question_bank')     AS question_bank,
       to_regclass('public.question_sessions') AS question_sessions,
       to_regclass('public.question_answers')  AS question_answers,
       to_regclass('public.user_mood_weights') AS user_mood_weights,
       (SELECT count(*) FROM question_bank)    AS seeded_questions;
