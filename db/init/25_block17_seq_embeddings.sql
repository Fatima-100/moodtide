/* =====================================================================
   MoodTide Phase 2 — Block 17: Session-Based Item2Vec Song Embeddings (A90)
   Location: db/init/25_block17_seq_embeddings.sql

   Stores 16-dimensional Item2Vec embeddings trained on listening sessions
   by eval/train_item2vec.py. Skips cleanly with a NOTICE when pgvector
   is not installed (same pattern as 15_embeddings.sql).
   ===================================================================== */
DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    RAISE NOTICE 'pgvector is not installed: song_embeddings_seq is skipped';
    RETURN;
  END IF;

  CREATE EXTENSION IF NOT EXISTS vector;

  CREATE TABLE IF NOT EXISTS song_embeddings_seq (
    song_id      TEXT         PRIMARY KEY REFERENCES songs(song_id) ON DELETE CASCADE,
    embedding    vector(16)   NOT NULL,
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
  );

  CREATE INDEX IF NOT EXISTS idx_song_embeddings_seq_hnsw
    ON song_embeddings_seq USING hnsw (embedding vector_cosine_ops);
END
$mig$;
