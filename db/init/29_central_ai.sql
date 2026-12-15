/* =====================================================================
   MoodTide Central AI — Live pgvector User Taste Vectors & Cohort Intelligence
   Location: db/init/29_central_ai.sql      Safe to run again (idempotent).

   Reuses the 12-dimensional pgvector space from 15_embeddings.sql so every
   user's live taste vector can query song_embeddings directly via HNSW cosine
   distance (<=>). All user-owned tables cascade on user deletion and are
   automatically included in personal data exports (privacy-data.js).
   ===================================================================== */
BEGIN;

CREATE TABLE IF NOT EXISTS ai_cohort_patterns (
  mood            text         NOT NULL,
  time_window     text         NOT NULL,
  top_genres      text[]       NOT NULL DEFAULT '{}',
  avg_energy      real         NOT NULL DEFAULT 0.5,
  avg_tempo       real         NOT NULL DEFAULT 105,
  completion_rate real         NOT NULL DEFAULT 0.5,
  sample_plays    integer      NOT NULL DEFAULT 0,
  updated_at      timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (mood, time_window)
);

CREATE TABLE IF NOT EXISTS ai_user_briefs (
  user_id         text         PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  brief           jsonb        NOT NULL,
  model_version   text         NOT NULL DEFAULT 'central_ai_v1',
  created_at      timestamptz  NOT NULL DEFAULT now(),
  expires_at      timestamptz  NOT NULL DEFAULT now() + interval '6 hours'
);

DO $mig$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    CREATE TABLE IF NOT EXISTS user_taste_vectors (
      user_id     text         PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
      embedding   vector(12)   NOT NULL,
      samples     integer      NOT NULL DEFAULT 1,
      updated_at  timestamptz  NOT NULL DEFAULT now()
    );
  ELSE
    RAISE NOTICE 'pgvector not installed: user_taste_vectors skipped';
  END IF;
END
$mig$;

COMMIT;
