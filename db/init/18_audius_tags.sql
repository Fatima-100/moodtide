/* =====================================================================
   MoodTide A13: allow 'audius' as a tag source in song_tags
   Location: db/init/18_audius_tags.sql   (safe to run more than once)
   ===================================================================== */

ALTER TABLE song_tags DROP CONSTRAINT IF EXISTS song_tags_source_check;
ALTER TABLE song_tags ADD CONSTRAINT song_tags_source_check
  CHECK (source IN ('lastfm_track', 'lastfm_artist', 'jamendo', 'audius'));
