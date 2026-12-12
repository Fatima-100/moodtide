INSERT INTO songs (song_id, artist_id, album_id, title, duration_sec, release_year, popularity, source, content_type, region, length_class)
SELECT
  'ci_p3_' || lpad(i::text, 3, '0'),
  CASE
    WHEN i <= 60 THEN 'dev_ar_1'
    WHEN i <= 140 THEN 'dev_ar_2'
    WHEN i <= 180 THEN 'dev_ar_3'
    ELSE 'dev_ar_5'
  END,
  NULL,
  'CI Sample Track ' || i,
  180 + (i % 60),
  2020 + (i % 4),
  50 + (i % 40),
  'demo',
  'music',
  CASE
    WHEN i <= 60 THEN 'punjabi'
    WHEN i <= 140 THEN 'pakistani'
    WHEN i <= 180 THEN 'indian'
    ELSE 'international'
  END,
  'standard'
FROM generate_series(1, 220) AS s(i)
ON CONFLICT DO NOTHING;

INSERT INTO song_genres (song_id, genre_id)
SELECT
  'ci_p3_' || lpad(i::text, 3, '0'),
  CASE
    WHEN i <= 60 THEN 'gen_punjabi_folk'
    WHEN i <= 140 THEN 'gen_ghazal'
    WHEN i <= 180 THEN 'gen_3'
    ELSE 'gen_2'
  END
FROM generate_series(1, 220) AS s(i)
ON CONFLICT DO NOTHING;

INSERT INTO song_features (song_id, energy, happiness, tempo, danceability, acousticness, feature_source)
SELECT
  'ci_p3_' || lpad(i::text, 3, '0'),
  0.35 + ((i % 5) * 0.1),
  0.40 + ((i % 4) * 0.1),
  85 + (i % 40),
  0.50,
  0.45,
  'demo'
FROM generate_series(1, 220) AS s(i)
ON CONFLICT DO NOTHING;
