/* =====================================================================
   MoodTide track embeddings   (task A37)
   Location: db/init/15_embeddings.sql      Safe to run again.

   One 12-number vector per song with audio features, searched by cosine distance (pgvector).
   The layout is explained in docs/embeddings.md. Triggers keep the vectors up to date.
   On a PostgreSQL without pgvector this file only prints a notice, and the API keeps using
   the plain SQL ranking of task A23.
   ===================================================================== */
DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    RAISE NOTICE 'pgvector is not installed: song embeddings are skipped';
    RETURN;
  END IF;

  CREATE EXTENSION IF NOT EXISTS vector;

  CREATE TABLE IF NOT EXISTS song_embeddings (
    song_id      text         PRIMARY KEY REFERENCES songs(song_id) ON DELETE CASCADE,
    content_type text         NOT NULL,
    embedding    vector(12)   NOT NULL,
    updated_at   timestamptz  NOT NULL DEFAULT now()
  );

  -- one index per section, so a search never spends its candidates on the other section
  CREATE INDEX IF NOT EXISTS idx_embeddings_music ON song_embeddings
    USING hnsw (embedding vector_cosine_ops) WHERE content_type = 'music';
  CREATE INDEX IF NOT EXISTS idx_embeddings_islamic ON song_embeddings
    USING hnsw (embedding vector_cosine_ops) WHERE content_type = 'islamic';

  -- search_path is fixed because pg_dump files load data with an empty search_path
  CREATE OR REPLACE FUNCTION refresh_song_embedding(p_song text) RETURNS void
  LANGUAGE plpgsql SET search_path = public AS $f$
  BEGIN
    INSERT INTO song_embeddings (song_id, content_type, embedding, updated_at)
    SELECT s.song_id, s.content_type,
           (ARRAY[
              f.energy * 2 - 1,
              f.happiness * 2 - 1,
              (f.tempo - 40) / 180.0 * 2 - 1,
              f.danceability * 2 - 1,
              f.acousticness * 2 - 1,
              CASE WHEN top.mood = 'happy'     THEN 0.5 ELSE 0 END,
              CASE WHEN top.mood = 'calm'      THEN 0.5 ELSE 0 END,
              CASE WHEN top.mood = 'sad'       THEN 0.5 ELSE 0 END,
              CASE WHEN top.mood = 'energetic' THEN 0.5 ELSE 0 END,
              CASE WHEN top.mood = 'stressed'  THEN 0.5 ELSE 0 END,
              CASE WHEN s.content_type = 'islamic' THEN 0.25 ELSE -0.25 END,
              CASE WHEN s.region IN ('pakistani', 'punjabi', 'indian') THEN 0.25 ELSE -0.25 END
            ]::real[])::vector(12),
           now()
    FROM songs s
    JOIN song_features f ON f.song_id = s.song_id
    LEFT JOIN LATERAL (
      SELECT m.mood
      FROM song_tags t JOIN tag_mood_map m ON m.tag = t.tag
      WHERE t.song_id = s.song_id AND t.weight > 0
      GROUP BY m.mood
      HAVING sum(t.weight * m.weight) > 0
      ORDER BY sum(t.weight * m.weight) DESC, m.mood
      LIMIT 1) top ON true
    WHERE s.song_id = p_song
    ON CONFLICT (song_id) DO UPDATE
      SET content_type = EXCLUDED.content_type, embedding = EXCLUDED.embedding, updated_at = now();

    IF NOT FOUND THEN
      DELETE FROM song_embeddings WHERE song_id = p_song;
    END IF;
  END $f$;

  CREATE OR REPLACE FUNCTION refresh_all_song_embeddings() RETURNS bigint
  LANGUAGE plpgsql SET search_path = public AS $f$
  DECLARE n bigint;
  BEGIN
    SELECT count(refresh_song_embedding(song_id)) INTO n FROM song_features;
    RETURN n;
  END $f$;

  CREATE OR REPLACE FUNCTION song_embedding_trigger() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $f$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      PERFORM refresh_song_embedding(OLD.song_id);
    ELSE
      PERFORM refresh_song_embedding(NEW.song_id);
    END IF;
    RETURN NULL;
  END $f$;

  DROP TRIGGER IF EXISTS trg_embedding_features ON song_features;
  CREATE TRIGGER trg_embedding_features AFTER INSERT OR UPDATE OR DELETE ON song_features
    FOR EACH ROW EXECUTE FUNCTION song_embedding_trigger();
  DROP TRIGGER IF EXISTS trg_embedding_tags ON song_tags;
  CREATE TRIGGER trg_embedding_tags AFTER INSERT OR UPDATE OR DELETE ON song_tags
    FOR EACH ROW EXECUTE FUNCTION song_embedding_trigger();
  DROP TRIGGER IF EXISTS trg_embedding_songs ON songs;
  CREATE TRIGGER trg_embedding_songs AFTER UPDATE OF content_type, region ON songs
    FOR EACH ROW EXECUTE FUNCTION song_embedding_trigger();

  PERFORM refresh_all_song_embeddings();
END
$mig$;
