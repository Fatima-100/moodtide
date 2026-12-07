-- Phase 3 Task A101: Add songs.language (and ensure songs.region) and backfill from genre, tags, artist, script, and region.

ALTER TABLE songs ADD COLUMN IF NOT EXISTS region TEXT DEFAULT 'international';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS language TEXT;

CREATE INDEX IF NOT EXISTS idx_songs_language ON songs (language);
CREATE INDEX IF NOT EXISTS idx_songs_region_language ON songs (region, language);

-- 1) Explicit genre-based language mapping (highest confidence)
UPDATE songs s
SET language = CASE
  WHEN EXISTS (
    SELECT 1 FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
    WHERE sg.song_id = s.song_id AND lower(g.name) IN ('punjabi pop', 'punjabi folk', 'punjabi', 'bhangra')
  ) THEN 'punjabi'
  WHEN EXISTS (
    SELECT 1 FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
    WHERE sg.song_id = s.song_id AND lower(g.name) IN (
      'urdu pop', 'ghazal', 'qawwali', 'sufi kalam', 'kalam', 'coke studio style',
      'naat', 'hamd', 'manqabat', 'qasida'
    )
  ) THEN 'urdu'
  WHEN EXISTS (
    SELECT 1 FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
    WHERE sg.song_id = s.song_id AND lower(g.name) IN ('bollywood', 'hindi', 'hindi pop')
  ) THEN 'hindi'
  WHEN EXISTS (
    SELECT 1 FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
    WHERE sg.song_id = s.song_id AND lower(g.name) IN ('k-pop', 'korean')
  ) THEN 'korean'
  WHEN EXISTS (
    SELECT 1 FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
    WHERE sg.song_id = s.song_id AND lower(g.name) IN ('j-pop', 'japanese', 'anime')
  ) THEN 'japanese'
  WHEN EXISTS (
    SELECT 1 FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
    WHERE sg.song_id = s.song_id AND lower(g.name) IN ('nasheed', 'arabic')
  ) THEN CASE WHEN s.region = 'pakistani' THEN 'urdu' ELSE 'arabic' END
  ELSE s.language
END
WHERE s.language IS NULL;

-- 2) Tag-based language mapping (if song_tags exists)
DO $$
BEGIN
  IF to_regclass('public.song_tags') IS NOT NULL THEN
    UPDATE songs s
    SET language = CASE
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('punjabi', 'bhangra')) THEN 'punjabi'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('urdu', 'pakistani', 'qawwali', 'ghazal', 'sufi', 'coke studio')) THEN 'urdu'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('hindi', 'bollywood', 'indian')) THEN 'hindi'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('arabic', 'nasheed')) THEN 'arabic'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('korean', 'k-pop', 'kpop')) THEN 'korean'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('japanese', 'j-pop', 'jpop', 'anime')) THEN 'japanese'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('instrumental', 'ambient', 'lo-fi', 'lofi', 'piano', 'classical')) THEN 'instrumental'
      WHEN EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.song_id AND lower(t.tag) IN ('english', 'pop', 'rock', 'indie', 'hip-hop', 'r&b')) THEN 'english'
      ELSE s.language
    END
    WHERE s.language IS NULL;
  END IF;
END $$;

-- 3) Artist & title Unicode script / name heuristics
UPDATE songs s
SET language = CASE
  WHEN s.title ~ '[\uAC00-\uD7AF]' THEN 'korean'
  WHEN s.title ~ '[\u3040-\u30FF]' THEN 'japanese'
  WHEN s.title ~ '[\u0900-\u097F]' THEN 'hindi'
  WHEN s.title ~ '[\u0600-\u06FF]' THEN CASE WHEN s.region = 'pakistani' THEN 'urdu' ELSE 'arabic' END
  ELSE s.language
END
WHERE s.language IS NULL;

-- 4) Region fallback so >95% of songs have a language
UPDATE songs
SET language = CASE
  WHEN region = 'pakistani' THEN 'urdu'
  WHEN region = 'punjabi' THEN 'punjabi'
  WHEN region = 'indian' THEN 'hindi'
  WHEN region = 'korean' THEN 'korean'
  WHEN region = 'japanese' THEN 'japanese'
  WHEN region = 'arabic' THEN 'arabic'
  ELSE 'english'
END
WHERE language IS NULL;
